const { test } = require('node:test');
const assert = require('node:assert/strict');
const sequelize = require('sequelize');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const requestData = load('config/lib/request-data.ts', { sequelize, './errors': errors });
const executionLocks = load('config/lib/contract-execution-locks.ts', { sequelize, './errors': errors });
const receipt = load('config/lib/manual-receipt-access.ts', {
    sequelize, './errors': errors, './request-data': requestData, './contract-execution-locks': executionLocks,
});
const ORDER = '11111111-2222-4333-8444-555555555555';

function db(rows) {
    const calls = [];
    return { calls, query: async (sql, options) => { calls.push({ sql, options }); return rows; } };
}

test('a normal purchase order may create a manual warehouse receipt', async () => {
    for (const mode of [null, 'DIRECT']) {
        const d = db([{ mode }]);
        await receipt.assertManualReceiptOrder(d, ORDER, 'tx');
        assert.deepEqual(d.calls[0].options.bind, [ORDER]);
        assert.equal(d.calls[0].options.transaction, 'tx');
    }
});

test('a contract PO must go through delivery, acceptance and stock release', async () => {
    await assert.rejects(receipt.assertManualReceiptOrder(db([{ mode: 'LEDGER' }]), ORDER), (error) => {
        assert.ok(error instanceof errors.ValidationError);
        assert.equal(error.status, 409);
        assert.deepEqual(error.data, { orderId: ORDER, nextUrl: `/user/warehouse/po/${ORDER}` });
        return true;
    });
});

test('a historical contract is read-only', async () => {
    await assert.rejects(receipt.assertManualReceiptOrder(db([{ mode: 'LEGACY_MODE' }]), ORDER), /chỉ cho phép tra cứu/);
});

test('a missing order is reported as not found', async () => {
    await assert.rejects(receipt.assertManualReceiptOrder(db([]), ORDER), errors.NotFoundError);
});

test('a missing or non-UUID order id never reaches the database', async () => {
    for (const input of [undefined, '', 'PO-001', 123]) {
        const d = db([{ mode: null }]);
        await assert.rejects(receipt.assertManualReceiptOrder(d, input), errors.ValidationError, String(input));
        assert.equal(d.calls.length, 0);
    }
});
