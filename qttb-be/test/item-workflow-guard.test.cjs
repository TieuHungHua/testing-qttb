const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');
const { Op } = require('sequelize');
function load(file, imports) {
    const exports = {};
    const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } });
    new Function('exports', 'require', outputText)(exports, (name) => { assert.ok(name in imports, `Unexpected import ${name}`); return imports[name]; });
    return exports;
}
function fixture(openFlow) {
    const routes = new Map(); const writes = [];
    class ValidationError extends Error {} class NotFoundError extends Error {}
    const errors = { ValidationError, NotFoundError };
    const orderModel = (flow) => ({ getAll: async (where) => openFlow === flow && where.status[Op.in].includes('DRAFT') ? [{ id: 'order' }] : [] });
    const app = {
        permissions: { add() {}, check: () => null }, wrap: (fn) => fn,
        get() {}, post: (url, _, handler) => routes.set(`POST ${url}`, handler), put: (url, _, handler) => routes.set(`PUT ${url}`, handler), delete: (url, _, handler) => routes.set(`DELETE ${url}`, handler),
        model: {
            items: { get: async (where) => where.id ? { id: 'asset', roomId: 'room', warehouseId: null, status: 'IN_USE' } : null,
                update: async (_where, value) => { writes.push(value); return [value]; }, delete: async () => { writes.push('delete'); } },
            assetAllocationLines: { getAll: async () => [{ orderId: 'order' }] }, assetRecallLines: { getAll: async () => [{ orderId: 'order' }] },
            itemRequests: { getAll: async () => [{ requestGroupId: 'order' }] },
            assetAllocationOrders: orderModel('allocation'), assetRecallOrders: orderModel('recall'), transferRequestGroups: orderModel('transfer'),
        },
    };
    const lockTypes = { allocation: 'ALLOCATION', recall: 'RECALL', transfer: 'ITEM_TRANSFER' };
    const assetLock = {
        activeAssetLocks: async (ids) => new Map(openFlow ? ids.map((id) => [id, { refType: lockTypes[openFlow], refCode: 'ORDER-1' }]) : []),
        assetLockLabel: (type) => type,
    };
    const guard = load('modules/md_asset/item/workflow-guard.ts', { '@config/lib/asset-lock': assetLock, '@config/lib/errors': errors });
    load('modules/md_asset/item/controller/item.ts', { '@config/app': { app }, '@config/lib/errors': errors, sequelize: { Op, QueryTypes: {} },
        '../../asset_location_scope': { getAssetLocationAccess: async () => ({ canRead: true }), NO_DEPARTMENT_ID: 'none' },
        './item_access': { assertItemReadable: async () => {} }, '../workflow-guard': guard, '../scoped-counts': { ITEM_LOCATION_ACCESS_SQL: 'TRUE' },
        '../../asset_movement/transaction': { movementWrap: (handler) => handler },
        '../../asset_movement/components': { installedComponentIds: async () => [], installedParents: async () => new Map(), listInstalledComponents: async () => new Map() },
    });
    const call = (key, body) => routes.get(key)({ params: { id: 'asset' }, body, session: { user: { id: 'admin', roles: ['admin'] } } }, { send() {} });
    return { call, writes, ValidationError, guard };
}
test('legacy direct transfer cannot move an asset even for Admin', async () => {
    const f = fixture(); await assert.rejects(f.call('POST /api/item/:id/transfer', { toRoomId: 'another-room' }), f.ValidationError); assert.equal(f.writes.length, 0);
});
test('profile update rejects location and movement-state shortcuts before writing', async () => {
    for (const body of [{ roomId: 'another-room' }, { roomId: null }, { warehouseId: 'warehouse' }, { status: 'IN_STOCK' }]) {
        const f = fixture(); await assert.rejects(f.call('PUT /api/item/:id', body), f.ValidationError); assert.equal(f.writes.length, 0);
    }
});
test('administrative metadata editing remains available without moving assets', async () => {
    const f = fixture(); await f.call('PUT /api/item/:id', { barcode: 'NEW', detail: 'Updated', position: 'Shelf', roomId: 'room', warehouseId: null, status: 'IN_USE' });
    assert.equal(f.writes.length, 1); assert.equal(f.writes[0].barcode, 'NEW'); assert.ok(!('roomId' in f.writes[0])); assert.ok(!('status' in f.writes[0]));
});
for (const flow of ['allocation', 'recall', 'transfer']) test(`cannot delete an asset while ${flow} is open`, async () => {
    const f = fixture(flow); await assert.rejects(f.call('DELETE /api/item/:id', {}), f.ValidationError); assert.equal(f.writes.length, 0);
});
test('profile deletion remains available when no movement workflow is open', async () => {
    const f = fixture(); await f.call('DELETE /api/item/:id', {}); assert.deepEqual(f.writes, ['delete']);
});

test('warehouse demand creates a bound draft in the same transaction for an assigned employee', async () => {
    const { AsyncLocalStorage } = require('node:async_hooks');
    const context = new AsyncLocalStorage(); const routes = new Map(); const tx = {}; const snapshot = { version: 3, config: { enabled: true } };
    let bound; let output;
    let sourceDepartment = 'department'; let targetDepartment = 'department'; let inserts = 0;
    const app = { permissions: { check: () => null }, wrap: (handler) => handler, get() {}, post: (url, _permission, handler) => routes.set(url, handler),
        model: { rooms: { get: async () => ({ id: 'room', departmentId: targetDepartment }) } },
        database: { main: { sequelize: { transaction: (work) => work(tx), query: async (sql) => {
            if (sql.includes('FOR UPDATE OF l, b')) return [{ quantity: 1, department_id: 'department', item_name: 'Asset' }];
            if (sql === 'USAGE') return [{ delivered: 0, reserved: 0 }];
            if (sql.startsWith('STOCK')) return [{ id: 'asset', product_id: 'product', warehouse_id: 'warehouse' }];
            if (sql.startsWith('SELECT department_id FROM warehouses')) return [{ department_id: sourceDepartment }];
            if (sql.startsWith('INSERT INTO')) inserts++;
            return [];
        } } } },
    };
    load('modules/md_warehouse/demand_fulfillment/controller/demand_fulfillment.ts', {
        '@config/app': { app }, '@config/lib/errors': { ForbiddenError: Error, NotFoundError: Error, ValidationError: Error },
        '@config/lib/budget-fulfillment': { AVAILABLE_STOCK_SQL: 'STOCK', DEMAND_USAGE_SQL: 'USAGE' },
        '@config/lib/plan-asset-allocation': { assertGeneralMovementAllowed: async () => {} }, sequelize: { QueryTypes: { SELECT: 'SELECT' } }, 'node:crypto': require('node:crypto'),
        '../../../md_asset/asset_pipeline/catalog': { PIPELINES: { transfer: { nodes: [{ id: 'create' }] } } },
        '../../../md_asset/asset_pipeline/service': { authorizePipeline: async () => ({ delegated: true, version: snapshot }), bindPipeline: async (key, id, version) => { assert.equal(context.getStore(), tx); bound = { key, id, version }; } },
        '@config/databases/transaction-context': { transactionContext: context },
    });
    const request = { params: { id: 'demand' }, body: { itemIds: ['asset'], toRoomId: 'room' }, session: { user: { id: 'user', departmentId: 'department', roles: ['employee'] } } };
    const response = { send: (value) => { output = value; } };
    await routes.get('/api/warehouse-demand/:id/transfer')(request, response);
    assert.equal(bound.key, 'transfer'); assert.equal(bound.id, output.id); assert.equal(bound.version, snapshot);
    const successfulInserts = inserts;
    sourceDepartment = 'central-warehouse-department';
    await assert.rejects(routes.get('/api/warehouse-demand/:id/transfer')(request, response), /phải dùng phiếu cấp phát/);
    sourceDepartment = 'department'; targetDepartment = 'another-department';
    await assert.rejects(routes.get('/api/warehouse-demand/:id/transfer')(request, response), /Phòng nhận phải thuộc phòng ban/);
    assert.equal(inserts, successfulInserts, 'Cross-department requests must fail before creating a draft or holding assets');
});
