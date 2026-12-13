const { test } = require('node:test');
const assert = require('node:assert/strict');
const sequelize = require('sequelize');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const locks = load('config/lib/contract-execution-locks.ts', { sequelize, './errors': errors });
const A = 'AAAAAAAA-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';

test('lock ids must be UUIDs and are deduplicated, lower-cased and sorted', () => {
    assert.deepEqual(locks.executionIds([B, A, A.toLowerCase()]), [A.toLowerCase(), B]);
    assert.deepEqual(locks.executionIds([]), []);
    for (const id of ['1', 'not-a-uuid', `${A}x`, "'; DROP TABLE orders; --"]) {
        assert.throws(() => locks.executionIds([id]), errors.ValidationError, id);
    }
});

test('rows are locked table by table in one fixed order to avoid deadlocks', async () => {
    const queries = [];
    const db = { query: async (sql, options) => { queries.push({ sql, options }); return []; } };
    const tx = { id: 'tx' };
    await locks.lockExecutionRows(db, tx, { payments: [B], orders: [B, A], contracts: [A], warehouses: [] });
    assert.deepEqual(queries.map((q) => q.sql.match(/public\."(\w+)"/)[1]), ['contracts', 'orders', 'payments']);
    assert.deepEqual(queries[1].options.bind, [[A.toLowerCase(), B]]);
    for (const q of queries) {
        assert.match(q.sql, /ORDER BY "id" ASC FOR UPDATE$/);
        assert.equal(q.options.transaction, tx);
    }
});

test('profile tables lock by their own key column', async () => {
    const queries = [];
    const db = { query: async (sql) => { queries.push(sql); return []; } };
    await locks.lockExecutionRows(db, {}, { contract_execution_profiles: [A], contract_execution_order_profiles: [B] });
    assert.match(queries[0], /"contract_id"=ANY/);
    assert.match(queries[1], /"order_id"=ANY/);
});

test('a bad id stops locking before any SQL runs', async () => {
    let calls = 0;
    const db = { query: async () => { calls++; return []; } };
    await assert.rejects(locks.lockExecutionRows(db, {}, { biddings: ['bad'] }), errors.ValidationError);
    assert.equal(calls, 0);
});

const dbError = (code) => Object.assign(new Error(code), { parent: { code } });
function transactionDb(failures) {
    const seen = [];
    return { seen, transaction: async (options, action) => {
        seen.push(options.isolationLevel);
        const next = failures.shift();
        if (next) throw next;
        return action('tx');
    } };
}

test('deadlock and serialization failures are retried up to three attempts', async () => {
    const db = transactionDb([dbError('40P01'), dbError('40001')]);
    assert.equal(await locks.executionTransaction(db, async (tx) => `done:${tx}`), 'done:tx');
    assert.equal(db.seen.length, 3);
    assert.ok(db.seen.every((level) => level === sequelize.Transaction.ISOLATION_LEVELS.READ_COMMITTED));
});

test('retries stop after the third failure', async () => {
    const db = transactionDb([dbError('40P01'), dbError('40P01'), dbError('40P01'), dbError('40P01')]);
    await assert.rejects(locks.executionTransaction(db, async () => 'never'), /40P01/);
    assert.equal(db.seen.length, 3);
});

test('business errors are never retried', async () => {
    const db = transactionDb([new errors.ValidationError('Hết hạn mức'), dbError('23505')]);
    await assert.rejects(locks.executionTransaction(db, async () => 'never'), errors.ValidationError);
    assert.equal(db.seen.length, 1);
});
