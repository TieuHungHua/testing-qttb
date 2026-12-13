const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

// Exercise the merged API guards while PostgreSQL retains its own authorization checks.
function setup(actorRole = 'board_of_directors', targetRole = 'employee') {
    const ids = {
        admin: '11111111-1111-4111-8111-111111111111',
        employee: '22222222-2222-4222-8222-222222222222',
        section_head: '33333333-3333-4333-8333-333333333333',
        inactive: '44444444-4444-4444-8444-444444444444',
        missing: '55555555-5555-4555-8555-555555555555',
    };
    const roles = Object.entries(ids).filter(([key]) => key !== 'missing').map(([key, id]) => ({
        id, roleKey: key === 'inactive' ? 'employee' : key, isActive: key !== 'inactive',
    }));
    const handlers = new Map();
    const writes = [];
    const app = {
        permissions: { add() {}, check() { return () => {}; } },
        model: {
            roles: { get: async where => roles.find(role => Object.entries(where).every(([key, value]) => role[key] === value)) },
            users: {
                get: async () => ({ id: ids.missing, roleId: ids[targetRole] }),
                adminManage: async filter => { writes.push(JSON.parse(filter)); return { list: [{ result: { item: { id: ids.missing } } }] }; },
            },
        },
        wrap: handler => handler,
    };
    for (const method of ['get', 'post', 'put', 'delete']) app[method] = (path, _permission, handler) => handlers.set(method + ' ' + path, handler);
    class ForbiddenError extends Error {}
    class ValidationError extends Error {}
    const mocks = {
        '@config/app': { app },
        '@config/lib/errors': { ForbiddenError, ValidationError, InternalServerError: Error },
        '@config/lib/request-data': { objectBody: value => ({ ...value }), optionalText: value => value, passwordText: value => value },
        '@config/lib/postgres-error': { rethrowPostgresError: error => { throw error; } },
        bcryptjs: { default: { hash: async () => 'hashed-password' } },
    };
    const source = readFileSync(join(__dirname, '../modules/_default/user/controller/user.ts'), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } });
    vm.runInNewContext(outputText, { exports: {}, require: name => { assert.ok(name in mocks, 'Unexpected dependency: ' + name); return mocks[name]; } });
    const call = async (method, body = {}) => {
        const req = { session: { user: { id: ids.admin, accountType: 'staff', roles: [actorRole] } }, params: { id: ids.missing }, body };
        return handlers.get(method + ' /api/user' + (method === 'post' ? '' : '/:id'))(req, { send() {} });
    };
    return { ids, writes, call, ForbiddenError, ValidationError };
}

test('director cannot grant Admin even through a direct API request', async () => {
    const fixture = setup();
    await assert.rejects(fixture.call('put', { roleId: fixture.ids.admin }), fixture.ForbiddenError);
    assert.equal(fixture.writes.length, 0);
});

test('director and developer cannot modify or delete an existing Admin', async () => {
    for (const role of ['board_of_directors', 'dev']) {
        const fixture = setup(role, 'admin');
        await assert.rejects(fixture.call('put', { firstName: 'Changed' }), fixture.ForbiddenError);
        await assert.rejects(fixture.call('delete'), fixture.ForbiddenError);
        assert.equal(fixture.writes.length, 0);
    }
});

test('Admin assignment and department-head changes delegate to database authorization', async () => {
    for (const [actor, role] of [['admin', 'admin'], ['board_of_directors', 'section_head']]) {
        const fixture = setup(actor);
        await fixture.call('put', { roleId: fixture.ids[role] });
        assert.equal(fixture.writes[0].data.roleId, fixture.ids[role]);
        assert.equal(fixture.writes[0].action, 'update');
    }
});

test('inactive, missing and invalid role IDs are rejected before database mutation', async () => {
    const fixture = setup('admin');
    for (const roleId of [fixture.ids.inactive, fixture.ids.missing, 'invalid', null]) {
        await assert.rejects(fixture.call('put', { roleId }), fixture.ValidationError);
    }
    assert.equal(fixture.writes.length, 0);
});

test('new accounts start as Employee and passwords are hashed before database mutation', async () => {
    const fixture = setup('admin');
    await fixture.call('post', { username: 'new', email: 'new@example.com', password: 'secret123', roleId: fixture.ids.admin });
    assert.equal(fixture.writes[0].data.roleId, fixture.ids.employee);
    assert.equal(fixture.writes[0].data.passwordHash, 'hashed-password');
    assert.equal('password' in fixture.writes[0].data, false);
});
