const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { AsyncLocalStorage } = require('node:async_hooks');
const ts = require('typescript');
const { Op, QueryTypes } = require('sequelize');
const base = '../modules/md_asset/asset_pipeline/';
function load(file, imports = {}) {
    const exports = {};
    const code = ts.transpileModule(readFileSync(join(__dirname, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } }).outputText;
    vm.runInNewContext(code, { exports, require: (name) => { assert.ok(name in imports, `Unexpected import: ${name}`); return imports[name]; } });
    return exports;
}
const catalog = load(base + 'catalog.ts');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const DEPT = '33333333-3333-4333-8333-333333333333';
const ID = '44444444-4444-4444-8444-444444444444';
function fixture(key = 'allocation') {
    const config = catalog.defaultConfig(key); config.enabled = true;
    const bindings = new Map(); const writes = [];
    const transactions = [];
    const transactionContext = new AsyncLocalStorage();
    let ready = true;
    const users = [{ id: A, departmentId: DEPT, active: true }, { id: B, departmentId: 'other', active: true }];
    const modelRow = { id: ID, departmentId: DEPT, status: 'PENDING_RECEIVER_HEAD', requestedBy: 'owner' };
    const model = { get: async () => modelRow };
    const app = { model: {
        items: { connection: { transaction: async (work) => {
            const tx = { status: 'open' }; transactions.push(tx);
            try { const result = await work(tx); tx.status = 'committed'; return result; }
            catch (error) { tx.status = 'rolled-back'; throw error; }
        }, query: async (sql, options = {}) => {
            if (sql.includes('to_regclass')) return [{ ready }];
            if (sql.startsWith('SELECT version')) return sql.includes('bindings') ? (bindings.has(options.replacements.id) ? [bindings.get(options.replacements.id)] : []) : [{ version: 2, config }];
            writes.push({ sql, options }); return [];
        } } },
        users: { get: async (where) => users.find((u) => u.id === where.id && u.active), getAll: async (where) => users.filter((u) => u.active && where.id[Op.in].includes(u.id) && (!where.departmentId || u.departmentId === where.departmentId)) },
        assetAllocationOrders: model, assetRecallOrders: model, transferRequestGroups: model, assetTransferRequests: model,
    } };
    class ForbiddenError extends Error {} class ValidationError extends Error {} class NotFoundError extends Error {}
    const service = load(base + 'service.ts', {
        '@config/app': { app }, '@config/lib/errors': { ForbiddenError, ValidationError, NotFoundError },
        '@config/databases/transaction-context': { transactionContext },
        sequelize: { Op, QueryTypes }, './catalog': catalog,
    });
    bindings.set(ID, { version: 1, config: structuredClone(config) });
    const req = (id = A, nodeId = 'receiver-head-approve') => ({ method: 'POST', route: { path: `/api/${catalog.PIPELINES[key].resource}/:id/${nodeId}` }, params: { id: ID }, body: {}, session: { user: { id, departmentId: DEPT, roles: ['employee'] } } });
    return { config, bindings, writes, users, service, req, modelRow, transactions, ForbiddenError, ValidationError, setReady: (value) => { ready = value; } };
}

test('all mutating business actions map to the correct pipeline node', () => {
    const actions = {
        request: { 'propose': 'review', 'reject': 'review', 'respond': 'transfer', 'close': 'close' },
        transfer: { submit: 'create', approve: 'approve', reject: 'approve', 'line-decision': 'approve', 'qlts-approve': 'qlts', 'start-execution': 'execute', 'confirm-send': 'send', 'confirm-receive': 'receive' },
        allocation: { submit: 'create', 'receiver-head-approve': 'receiver', 'receiver-head-reject': 'receiver', assess: 'assess', 'qlvt-head-approve': 'approve', 'qlvt-head-reject': 'approve', export: 'export', receive: 'receive', 'confirm-return': 'return', complete: 'complete' },
        recall: { submit: 'create', 'qlvt-head-approve': 'approve', 'qlvt-head-reject': 'approve', 'holder-assess': 'assess', 'holder-head-accept': 'accept', 'holder-head-reject': 'accept', recheck: 'recheck', 'confirm-receipt': 'receipt' },
    };
    for (const [key, mapping] of Object.entries(actions)) {
        for (const [action, expected] of Object.entries(mapping)) assert.equal(catalog.nodeForAction(key, 'POST', `/api/${catalog.PIPELINES[key].resource}/:id/${action}`).id, expected);
        assert.equal(catalog.nodeForAction(key, 'POST', `/api/${catalog.PIPELINES[key].resource}`).id, 'create');
    }
    assert.equal(catalog.nodeForAction('allocation', 'POST', '/api/asset-allocation/:id/lines/:lineId/assess').id, 'assess');
    assert.equal(catalog.nodeForAction('transfer', 'POST', '/api/transfer-request-group/:id/lines/:lineId/evaluate').id, 'receive');
    assert.equal(catalog.nodeForAction('request', 'DELETE', '/api/asset-transfer-request/:id/purchase-needs/:needId').id, 'purchase');
});
test('configuration rejects empty assignees, unknown nodes and invalid IDs', () => {
    const config = catalog.defaultConfig('transfer'); config.assignments.send = { mode: 'users', userIds: [] };
    assert.throws(() => catalog.validateConfig('transfer', config));
    config.assignments.send.userIds = ['not-an-id']; assert.throws(() => catalog.validateConfig('transfer', config));
    config.assignments.send.userIds = [A]; config.assignments.executeCode = { mode: 'legacy', userIds: [] };
    assert.throws(() => catalog.validateConfig('transfer', config));
});
test('an existing document uses its frozen version instead of the newest configuration', async () => {
    const f = fixture(); f.config.assignments.receiver = { mode: 'users', userIds: [B] };
    f.bindings.get(ID).config.assignments.receiver = { mode: 'users', userIds: [A] };
    assert.equal((await f.service.authorizePipeline(f.req(), 'allocation', catalog.PIPELINES.allocation.nodes[1], ID)).delegated, true);
    await assert.rejects(f.service.authorizePipeline(f.req(B), 'allocation', catalog.PIPELINES.allocation.nodes[1], ID), f.ForbiddenError);
});
test('Admin cannot execute an explicitly assigned node without assignment', async () => {
    const f = fixture(); f.bindings.get(ID).config.assignments.receiver = { mode: 'users', userIds: [B] };
    const req = f.req(); req.session.user.roles = ['admin'];
    await assert.rejects(f.service.authorizePipeline(req, 'allocation', catalog.PIPELINES.allocation.nodes[1], ID), f.ForbiddenError);
});
test('department-bound nodes reject a selected person from another department', async () => {
    const f = fixture(); f.bindings.get(ID).config.assignments.receiver = { mode: 'users', userIds: [B] };
    await assert.rejects(f.service.authorizePipeline(f.req(B), 'allocation', catalog.PIPELINES.allocation.nodes[1], ID), f.ForbiddenError);
});
test('inactive users lose the assigned action even with an existing session', async () => {
    const f = fixture(); f.bindings.get(ID).config.assignments.receiver = { mode: 'users', userIds: [A] }; f.users[0].active = false;
    await assert.rejects(f.service.authorizePipeline(f.req(), 'allocation', catalog.PIPELINES.allocation.nodes[1], ID), f.ForbiddenError);
});
test('unbound legacy documents never silently adopt active assignments', async () => {
    const f = fixture(); f.config.assignments.receiver = { mode: 'users', userIds: [B] }; f.bindings.clear();
    assert.equal((await f.service.authorizePipeline(f.req(), 'allocation', catalog.PIPELINES.allocation.nodes[1], ID)).delegated, false);
});
test('inherit mode does not grant any bypass of original role checks', async () => {
    const f = fixture();
    const req = f.req(); req.body.pipelineDelegate = true;
    await f.service.pipelineHandler('allocation', async (request, res) => { assert.equal(f.service.pipelineDelegate(request), false); res.send({ item: { id: ID } }); })(req, { send() {} });
    assert.equal(f.service.pipelineDelegate(req), false);
});
test('a delegated action keeps the real session and cleans its context after failure', async () => {
    const f = fixture(); f.bindings.get(ID).config.assignments.receiver = { mode: 'users', userIds: [A] };
    const req = f.req();
    await assert.rejects(f.service.pipelineHandler('allocation', async (request) => {
        assert.equal(f.service.pipelineDelegate(request), true); assert.equal(request.session.user.roles[0], 'employee');
        throw new f.ValidationError('Business validation failed');
    })(req, { send() {} }), f.ValidationError);
    assert.equal(f.service.pipelineDelegate(req), false);
    assert.equal(f.writes.length, 0);
});
test('a denied node never calls its business handler', async () => {
    const f = fixture(); f.bindings.get(ID).config.assignments.receiver = { mode: 'users', userIds: [B] };
    let called = false;
    await assert.rejects(f.service.pipelineHandler('allocation', async () => { called = true; })(f.req(), { send() {} }), f.ForbiddenError);
    assert.equal(called, false);
});
test('missing migration preserves legacy execution without poisoning stock transactions', async () => {
    const f = fixture(); f.setReady(false);
    assert.equal((await f.service.pipelineVersion('allocation', ID)).config.enabled, false);
    await f.service.bindPipeline('allocation', ID); assert.equal(f.writes.length, 0);
});
test('new documents bind the exact version authorized before creation', async () => {
    const f = fixture(); const req = f.req(); req.route.path = '/api/asset-allocation'; req.params = {};
    let sent;
    await f.service.pipelineHandler('allocation', async (_req, res) => { res.send({ item: { id: ID } }); })(req, { send: (body) => { sent = body; } });
    assert.equal(sent.item.id, ID);
    const binding = f.writes.find((entry) => entry.sql.includes('INSERT INTO asset_pipeline_bindings'));
    assert.equal(binding.options.replacements.version, 2);
});

test('central allocation checks receiver assignees against the receiving department', async () => {
    const f = fixture();
    f.config.assignments.receiver = { mode: 'users', userIds: [B] };
    const req = f.req(); req.route.path = '/api/asset-allocation'; req.params = {};
    req.body = { departmentId: 'other' };
    let executed = false;
    await f.service.pipelineHandler('allocation', async (_req, res) => {
        executed = true; res.send({ item: { id: ID } });
    })(req, { send() {} });
    assert.equal(executed, true);

    req.body.departmentId = DEPT;
    await assert.rejects(f.service.pipelineHandler('allocation', async () => {
        assert.fail('A receiver from another department must not satisfy preflight');
    })(req, { send() {} }), f.ValidationError);
});

for (const [nodeId, action] of [['execute', 'start-execution'], ['send', 'confirm-send']]) {
    test(`internal transfer ${nodeId} rejects a delegated user from another department`, async () => {
        const f = fixture('transfer');
        f.bindings.get(ID).config.assignments[nodeId] = { mode: 'users', userIds: [B] };
        await assert.rejects(f.service.authorizePipeline(f.req(B, action), 'transfer', catalog.PIPELINES.transfer.nodes.find((node) => node.id === nodeId), ID), f.ForbiddenError);
    });
}

test('changing proposed operators uses the current reviewer node instead of the creator assignment', async () => {
    const f = fixture('transfer'); f.modelRow.status = 'PENDING';
    const config = f.bindings.get(ID).config;
    config.assignments.create = { mode: 'users', userIds: [B] };
    config.assignments.approve = { mode: 'users', userIds: [A] };
    await f.service.pipelineHandler('transfer', async (req, res) => {
        assert.equal(f.service.pipelineDelegate(req), true); res.send({});
    })(f.req(A, 'operator'), { send() {} });
    await assert.rejects(f.service.pipelineHandler('transfer', async () => assert.fail('Creator assignment must not bypass the reviewer assignment'))(f.req(B, 'operator'), { send() {} }), f.ForbiddenError);
});
test('transactional routes commit their snapshot and audit before sending a response', async () => {
    const f = fixture('request'); const req = f.req(); req.route.path = '/api/asset-transfer-request'; req.params = {};
    let sent = false;
    await f.service.pipelineTransactionalHandler('request', async (_req, res) => res.send({ item: { id: ID } }))(req, { send() {
        assert.equal(f.transactions[0].status, 'committed'); sent = true;
    } }, () => {});
    assert.equal(sent, true);
    assert.ok(f.writes.every((entry) => entry.options.transaction === f.transactions[0]));
});
test('business failure rolls back a transactional route without sending success', async () => {
    const f = fixture('transfer'); let sent = false;
    const req = f.req(A, 'start-execution');
    await assert.rejects(f.service.pipelineTransactionalHandler('transfer', async () => { throw new f.ValidationError('Not ready'); })(req, { send() { sent = true; } }, () => {}), f.ValidationError);
    assert.equal(f.transactions[0].status, 'rolled-back'); assert.equal(sent, false);
});
