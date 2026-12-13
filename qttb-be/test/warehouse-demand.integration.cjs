/* Integration check against configured DB. All fixture changes are rolled back. */
require('dotenv').config({ path: ['.env', '.env.local'], quiet: true });
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ts = require('typescript');
const sequelizeModule = require('sequelize');
const { Sequelize, QueryTypes } = sequelizeModule;

function load(file, imports) {
    const exports = {};
    const code = ts.transpile(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    });
    new Function('require', 'exports', code)(name => {
        if (name in imports) return imports[name];
        return require(name);
    }, exports);
    return exports;
}

(async () => {
    const db = new Sequelize(process.env.PG_DATABASE, process.env.PG_USER, process.env.PG_PASSWORD, {
        host: process.env.PG_HOST, port: Number(process.env.PG_PORT) || 5432, dialect: 'postgres', logging: false,
    });
    const transaction = await db.transaction();
    try {
        const query = (sql, replacements = {}) => db.query(sql, { replacements, transaction, type: QueryTypes.SELECT });
        const [budget] = await query("SELECT id FROM department_budgets WHERE status = 'approved' LIMIT 1");
        const [product] = await query('SELECT id FROM products LIMIT 1');
        const [warehouse] = await query('SELECT id FROM warehouses LIMIT 1');
        const [room] = await query('SELECT id FROM rooms LIMIT 1');
        const [user] = await query('SELECT id FROM users WHERE active = true LIMIT 1');
        assert.ok(budget && product && warehouse && room && user, 'Need existing approved budget, product, warehouse, room and user');
        const lineId = randomUUID();
        await query(`INSERT INTO department_budget_lines (id,department_budget_id,item_name,unit,quantity)
            VALUES (:id,:budgetId,'Integration demand','unit',2)`, { id: lineId, budgetId: budget.id });
        const receiptIds = [];
        const itemIds = [];
        for (const receiptType of ['RETAIL', 'DONATION']) {
            const receiptId = randomUUID();
            receiptIds.push(receiptId);
            await query(`INSERT INTO warehouse_receipts (id,receipt_code,receipt_type,warehouse_id,receipt_date,status,donation_source)
                VALUES (:id,:code,:receiptType,:warehouseId,CURRENT_DATE,'CONFIRMED','Integration fixture')`,
            { id: receiptId, code: `TEST-${receiptId}`, receiptType, warehouseId: warehouse.id });
            for (let i = 0; i < 2; i++) {
                const id = randomUUID();
                itemIds.push(id);
                await query(`INSERT INTO items (id,product_id,barcode,warehouse_id,receipt_id,status)
                    VALUES (:id,:productId,:barcode,:warehouseId,:receiptId,'IN_STOCK')`,
                { id, productId: product.id, barcode: `TEST-${id}`, warehouseId: warehouse.id, receiptId });
            }
        }
        const routes = {};
        const app = {
            database: { main: { sequelize: {
                query: (sql, options) => db.query(sql, { ...options, transaction }),
                transaction: work => work(transaction),
            } } },
            permissions: { check: () => null }, wrap: fn => fn,
            get: (url, _, fn) => { routes[`GET ${url}`] = fn; },
            post: (url, _, fn) => { routes[`POST ${url}`] = fn; },
            model: { rooms: { get: async ({ id }) => (await query('SELECT id FROM rooms WHERE id = :id', { id }))[0] } },
        };
        const errors = load('config/lib/errors.ts', {});
        const service = load('config/lib/budget-fulfillment.ts', { '@config/app': { app }, './errors': errors });
        load('modules/md_warehouse/demand_fulfillment/controller/demand_fulfillment.ts', {
            '@config/app': { app }, '@config/lib/errors': errors,
            '@config/lib/budget-fulfillment': service,
            '../../../md_asset/asset_pipeline/service': { authorizePipeline: async () => ({ delegated: false, version: null }), bindPipeline: async () => undefined },
            '../../../md_asset/asset_pipeline/catalog': { PIPELINES: { transfer: { nodes: [{ id: 'create' }] } } },
            '@config/databases/transaction-context': { transactionContext: { run: (_transaction, work) => work() } },
        });
        const session = { user: { id: user.id, roles: ['section_head'] } };
        const create = (ids, roles = ['section_head']) => {
            let result;
            return routes['POST /api/warehouse-demand/:id/transfer']({ session: { user: { ...session.user, roles } }, params: { id: lineId }, body: { itemIds: ids, toRoomId: room.id } },
                { send: data => { result = data; } }).then(() => result);
        };
        const list = async () => {
            let data;
            await routes['GET /api/warehouse-demand']({ session }, { send: result => { data = result; } });
            return data;
        };
        await assert.rejects(() => create([itemIds[0]], ['employee']), e => e.status === 403);
        await assert.rejects(() => create(itemIds.slice(0, 3)), e => e.status === 400);
        const first = await create([itemIds[0]]);
        let data = await list();
        assert.equal(data.demands.find(d => d.id === lineId).reserved, 1);
        assert.ok(!data.stock.some(s => s.id === itemIds[0]));
        assert.ok(data.stock.some(s => s.id === itemIds[2]), 'Donation is available');
        await assert.rejects(() => create([itemIds[0]]), e => e.status === 400);
        await query("UPDATE transfer_request_groups SET status = 'CANCELLED' WHERE id = :id", { id: first.id });
        data = await list();
        assert.equal(data.demands.find(d => d.id === lineId).reserved, 0);
        assert.ok(data.stock.some(s => s.id === itemIds[0]), 'Cancellation releases stock');
        const second = await create([itemIds[0], itemIds[2]]);
        await query("UPDATE item_requests SET line_status = 'TRANSFERRED' WHERE request_group_id = :id", { id: second.id });
        await query("UPDATE transfer_request_groups SET status = 'COMPLETED' WHERE id = :id", { id: second.id });
        data = await list();
        const demand = data.demands.find(d => d.id === lineId);
        assert.equal(demand.delivered, 2);
        assert.equal(demand.reserved, 0);
        await assert.rejects(() => create([itemIds[1]]), e => e.status === 400);
        assert.equal(await service.isDemandTransfer(second.id), true);
        await assert.rejects(() => service.assertDemandItemsEditable(second.id), e => e.status === 400);
        console.log('PASS: role checks, remaining quantity, stock reservation, duplicate asset rejection, cancellation release, retail/donation, delivery accounting, linked transfer protection');
    } finally {
        await transaction.rollback();
        await db.close();
    }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
