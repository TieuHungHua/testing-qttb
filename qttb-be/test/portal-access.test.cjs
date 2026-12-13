const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const bcrypt = require('bcryptjs');
function load(file, imports = {}) {
    const exports = {};
    const code = ts.transpile(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    });
    new Function('require', 'exports', code)(name => name in imports ? imports[name] : require(name), exports);
    return exports;
}
const errors = load('config/lib/errors.ts');
const policy = load('config/lib/account-access.ts');
const frontendFile = '../hcmussh-qttb-fe/src/helper/account-access.ts';
const frontend = fs.existsSync(path.join(__dirname, '..', frontendFile)) ? load(frontendFile) : null;
const password = 'Test-only-portal-password';
const hash = bcrypt.hashSync(password, 4);
let role = 'employee', roleActive = true, active = true, supplierStatus = 'approved', companyActive = true, blacklisted = false, supplierExists = true;
const routes = {}, middleware = [];
const app = {
    env: { GLOBAL_SECRET: 'test-secret-for-portal-boundary-only' }, isDebug: true,
    database: { redis: {} }, io: { use() {} }, use(handler) { middleware.push(handler); },
    permissions: {
        permissions: [{ name: 'staff:login' }, { name: 'supplier:login' }], add() {},
        check(permission) { return req => { if (!req.session.user?.permissions.includes(permission)) throw new errors.ForbiddenError(); }; },
    },
    permissionsHook: {
        async run() {}, pushUserPermission(user, ...permissions) { user.permissions.push(...permissions); },
    },
    model: {
        users: { async get() { return { id: 'user-id', email: 'staff@example.test', password: hash, active, roleId: 'role-id' }; } },
        roles: { async get() { return { id: 'role-id', roleKey: role, isActive: roleActive }; } },
        suppliers: { async get() { return supplierExists ? { id: 'supplier-id', companyId: 'company-id', email: 'supplier@example.test', password: hash, status: supplierStatus, roleId: 'role-id' } : null; }, async update() {} },
        companies: { async get() { return { id: 'company-id', isActive: companyActive, isBlacklisted: blacklisted }; } },
    },
    wrap: handler => handler,
    post(url, ...handlers) { routes[`POST ${url}`] = handlers; },
    get(url, ...handlers) { routes[`GET ${url}`] = handlers; },
    put(url, ...handlers) { routes[`PUT ${url}`] = handlers; },
    delete(url, ...handlers) { routes[`DELETE ${url}`] = handlers; },
};
const { Session } = load('config/lib/session.ts', {
    '@config/app': { app }, './errors': errors, './account-access': policy,
    './staff-policy': load('config/lib/staff-policy.ts'),
    './auth-refresh': load('config/lib/auth-refresh.ts', { './errors': errors }), './auth-http': load('config/lib/auth-http.ts', { './errors': errors }),
    './logger': { Logger: { error() {} } }, './postgres-error': load('config/lib/postgres-error.ts', { './errors': errors }),
    'express-session': () => (req, res, next) => next(), 'connect-redis': { RedisStore: class {} },
});
app.model.users.sessionRead = async () => {
    if (!active || !roleActive) throw new errors.ForbiddenError();
    return { list: [{ item: { id: 'user-id', email: 'staff@example.test', roleId: 'role-id', roleKey: role, isFinanceDirector: false } }] };
};
app.model.suppliers.sessionRead = async () => {
    if (!supplierExists || supplierStatus !== 'approved' || !roleActive || !companyActive || blacklisted) throw new errors.ForbiddenError();
    return { list: [{ item: { id: 'supplier-id', email: 'supplier@example.test', companyId: 'company-id', roleKey: role,
        fullName: '', supplierName: '', supplierCode: '' } }] };
};
app.session = new Session();
load('modules/_default/auth/controller/auth.ts', {
    '@config/lib/auth-refresh-http': require('./helpers/auth-refresh-mocks.cjs')(app), '@config/lib/auth-http': { checkAuthOrigin() {} },
    '@config/app': { app }, '@config/lib/errors': errors, '@config/lib/account-access': policy,
    '@config/lib/request-data': load('config/lib/request-data.ts', { './errors': errors }),
    '@config/lib/postgres-error': load('config/lib/postgres-error.ts', { './errors': errors }),
    '@config/lib/supplier-access': load('config/lib/supplier-access.ts', { './errors': errors }),
});
// This suite isolates session policy; credential SQL is exercised with PostgreSQL in auth-functions.
app.model.users.authCredentials = async filter => {
    const { adminOnly } = JSON.parse(filter);
    return { list: adminOnly && (role !== 'admin' || !active || !roleActive) ? [] : [{ item: await app.model.users.get() }] };
};
app.model.users.authConfirmLogin = async filter => {
    const { adminOnly } = JSON.parse(filter);
    if (adminOnly && (role !== 'admin' || !active || !roleActive)) throw new errors.UnauthorizedError();
    return { list: [{ item: await app.model.users.get() }] };
};
app.model.suppliers.authCredentials = async () => {
    const account = await app.model.suppliers.get();
    return { list: account ? [{ item: account }] : [] };
};
app.model.suppliers.authConfirmLogin = async () => ({ list: [{ item: await app.model.suppliers.get() }] });
function req() { return { body: { email: 'test@example.test', password }, session: { save(callback) { callback?.(); } } }; }
async function call(method, url, request = req()) {
    let result;
    for (const handler of routes[`${method} ${url}`]) await handler(request, { send(body) { result = body; } });
    return result;
}
test('staff and supplier portal boundaries', async t => {
    for (const key of [...policy.STAFF_ROLES, ...policy.SUPPLIER_ROLES, 'supplier', 'unknown', null]) {
        await t.test(`role ${key}`, async () => {
            role = key;
            const staff = policy.STAFF_ROLES.includes(key), supplier = policy.SUPPLIER_ROLES.includes(key);
            assert.equal(policy.isStaffRole(key), staff);
            assert.equal(policy.isSupplierRole(key), supplier);
            for (const portal of ['staff', 'supplier']) {
                const user = { accountType: portal, roles: [key], permissions: [`${portal}:login`] };
                if (frontend) {
                    assert.equal(frontend.canAccessPortal(user, portal), portal === 'staff' ? staff : supplier);
                    assert.equal(frontend.canAccessPortal(user, portal === 'staff' ? 'supplier' : 'staff'), false);
                }
            }
            if (staff) {
                const result = await call('POST', '/api/auth/login');
                assert.ok(result.accessToken);
                assert.equal(result.user.accountType, 'staff');
                assert.ok(result.user.permissions.includes('staff:login'));
                assert.equal(result.user.permissions.includes('supplier:login'), key === 'admin');
                assert.equal(result.user.permissions.includes('company:write'), ['board_of_directors', 'ceo', 'dept_director', 'section_head'].includes(key));
                assert.equal(result.user.permissions.includes('bidding:write'), false, 'bidding write comes from the QLTS department, never from the role alone');
                if (!['admin', 'dev'].includes(key)) assert.ok(!result.user.permissions.includes('developer:login'), 'debug mode must not elevate ordinary roles');
                const request = req(); request.session.user = result.user;
                if (key === 'admin') {
                    assert.equal((await call('GET', '/api/auth/supplier/me', request)).user.accountType, 'staff');
                    if (frontend) {
                        assert.equal(frontend.canAccessPortal(result.user, 'staff'), true);
                        assert.equal(frontend.canAccessPortal(result.user, 'supplier'), true);
                    }
                } else await assert.rejects(call('GET', '/api/auth/supplier/me', request), errors.ForbiddenError);
            } else await assert.rejects(call('POST', '/api/auth/login'), errors.ForbiddenError);
            if (supplier) {
                const result = await call('POST', '/api/auth/supplier/login');
                assert.deepEqual(result.user.roles, [key]);
                assert.deepEqual(result.user.permissions, ['supplier:login']);
                const request = req(); request.session.user = result.user;
                await assert.rejects(call('GET', '/api/auth/me', request), errors.ForbiddenError);
            } else await assert.rejects(call('POST', '/api/auth/supplier/login'), errors.ForbiddenError);
        });
    }
    await t.test('inactive roles and accounts cannot sign in', async () => {
        role = 'employee'; roleActive = false;
        await assert.rejects(call('POST', '/api/auth/login'), errors.ForbiddenError);
        role = 'partner_employee';
        await assert.rejects(call('POST', '/api/auth/supplier/login'), errors.ForbiddenError);
        roleActive = true; active = false; role = 'employee';
        await assert.rejects(call('POST', '/api/auth/login'), errors.ForbiddenError);
        active = true;
    });
    await t.test('supplier approval and company validity are required', async () => {
        role = 'partner_director';
        for (const status of ['pending', 'rejected']) {
            supplierStatus = status;
            await assert.rejects(call('POST', '/api/auth/supplier/login'), errors.ForbiddenError);
        }
        supplierStatus = 'approved'; companyActive = false;
        await assert.rejects(call('POST', '/api/auth/supplier/login'), errors.ForbiddenError);
        companyActive = true; blacklisted = true;
        await assert.rejects(call('POST', '/api/auth/supplier/login'), errors.ForbiddenError);
        blacklisted = false;
    });
    await t.test('optional frontend parity rejects forged local permissions and mixed roles', { skip: !frontend }, () => {
        assert.equal(frontend.canAccessPortal({ accountType: 'staff', roles: ['partner_employee'], permissions: ['staff:login'] }, 'staff'), false);
        assert.equal(frontend.canAccessPortal({ accountType: 'staff', roles: ['employee', 'partner_director'], permissions: ['staff:login'] }, 'staff'), false);
        assert.equal(frontend.canAccessPortal({ accountType: 'staff', roles: ['employee'], permissions: [] }, 'staff'), false);
        assert.equal(frontend.canAccessPortal({ accountType: 'supplier', roles: ['partner_director'], permissions: ['supplier:login', 'staff:login'] }, 'supplier'), false);
    });
    await t.test('stale sessions are revalidated and revoked roles fail closed', async () => {
        app.session.useSession();
        const hydrate = middleware[1];
        const request = req();
        request.JWTpayload = { email: 'test@example.test', accountType: 'staff' };
        request.session.user = { roles: ['admin'], permissions: ['staff:login'] };
        role = 'partner_employee';
        let error;
        await hydrate(request, {}, value => { error = value; });
        assert.ok(error instanceof errors.ForbiddenError);
        assert.equal(request.session.user, undefined);
        request.JWTpayload.accountType = 'supplier'; role = 'employee';
        await hydrate(request, {}, value => { error = value; });
        assert.ok(error instanceof errors.ForbiddenError);
        assert.equal(request.session.user, undefined);
    });
    await t.test('only admin can sign in through supplier tab with a staff account', async () => {
        supplierExists = false; role = 'admin';
        const result = await call('POST', '/api/auth/supplier/login');
        assert.equal(result.user.accountType, 'staff');
        assert.deepEqual(result.user.roles, ['admin']);
        if (frontend) assert.equal(frontend.canAccessPortal(result.user, 'supplier'), true);
        const wrongPassword = req(); wrongPassword.body.password = 'wrong';
        await assert.rejects(call('POST', '/api/auth/supplier/login', wrongPassword), errors.UnauthorizedError);
        for (const key of ['employee', 'dev']) {
            role = key;
            await assert.rejects(call('POST', '/api/auth/supplier/login'), errors.UnauthorizedError);
        }
        supplierExists = true;
    });
});
