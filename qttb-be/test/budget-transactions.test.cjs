const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Op } = require('sequelize');
const load = require('./helpers/load-ts.cjs');

const defaults = { direction: 'OUT', sourceType: 'ASSET_PURCHASE', category: 'Mua sắm', amount: 1000, occurredAt: '2026-12-16' };

function fixture({ rows = [], year = null, plan = null } = {}) {
    const calls = [];
    const method = (name, result) => async (...args) => {
        calls.push({ name, args });
        return typeof result === 'function' ? result(...args) : result;
    };
    const app = {
        model: {
            fiscalYears: { get: method('year', year) },
            procurementPlans: { get: method('plan', plan) },
            budgetTransactions: {
                connection: { query: method('lock', []) },
                getAll: method('list', rows),
                create: method('create', (row) => row),
                update: method('update', []),
            },
        },
    };
    return { calls, service: load('modules/md_budget/budget_transaction/service.ts', { '@config/app': { app }, sequelize: { Op } }) };
}

for (const [label, amount] of [['bằng 0', 0], ['âm', -100], ['vô hạn', Infinity]]) {
    test(`bỏ qua khoản ghi sổ có số tiền ${label} trước khi truy cập cơ sở dữ liệu`, async () => {
        const { calls, service } = fixture();
        assert.equal(await service.postBudgetTransaction({ ...defaults, amount }), null);
        assert.deepEqual(calls, []);
    });
}

for (const [direction, code] of [['IN', 'PT-2026-000001'], ['OUT', 'PC-2026-000001']]) {
    test(`sinh mã ${code} và ghi bút toán trạng thái POSTED`, async () => {
        const { service } = fixture();
        const row = await service.postBudgetTransaction({ ...defaults, direction });
        assert.deepEqual([row.code, row.status, row.nature, row.amount], [code, 'POSTED', 'ACTUAL', 1000]);
    });
}

test('sinh số tiếp theo từ mã lớn nhất, bỏ qua mã không có hậu tố số', async () => {
    const { service } = fixture({ rows: [{ code: 'PC-2026-000009' }, { code: 'PC-2026-old' }, { code: 'PC-2026-000003' }] });
    assert.equal((await service.postBudgetTransaction(defaults)).code, 'PC-2026-000010');
});

test('khóa dãy số trước khi đọc mã cũ và ghi trong cùng giao dịch', async () => {
    const { calls, service } = fixture();
    const tx = {};
    await service.postBudgetTransaction(defaults, tx);
    assert.deepEqual(calls.map(({ name }) => name), ['lock', 'list', 'create']);
    assert.equal(calls[0].args[1].transaction, tx);
    assert.equal(calls[1].args[3].transaction, tx);
    assert.equal(calls[2].args[1].transaction, tx);
});

test('giữ loại cam kết và các tham chiếu trên bút toán', async () => {
    const { service } = fixture();
    const row = await service.postBudgetTransaction({
        ...defaults, nature: 'COMMITMENT', referenceId: 'request', budgetLineId: 'budget-line', documentName: 'scan.pdf',
    });
    assert.deepEqual([row.nature, row.referenceId, row.budgetLineId, row.documentName], ['COMMITMENT', 'request', 'budget-line', 'scan.pdf']);
});

test('không cập nhật khi chứng từ không còn bút toán hiệu lực', async () => {
    const { calls, service } = fixture();
    assert.equal(await service.reverseBudgetTransaction('request', 'ASSET_PURCHASE', 'Thu hồi'), 0);
    assert.deepEqual(calls.map(({ name }) => name), ['list']);
});

test('đảo riêng dòng cam kết và ghi lý do đảo', async () => {
    const { calls, service } = fixture({ rows: [{ id: 'entry' }] });
    assert.equal(await service.reverseBudgetTransaction('request', 'ASSET_PURCHASE', 'Thu hồi', undefined, 'COMMITMENT'), 1);
    assert.deepEqual(calls[0].args[0], { referenceId: 'request', sourceType: 'ASSET_PURCHASE', status: 'POSTED', nature: 'COMMITMENT' });
    assert.deepEqual(calls[1].args[0], { id: { [Op.in]: ['entry'] } });
    assert.equal(calls[1].args[1].reversalReason, 'Thu hồi');
    assert.equal(calls[1].args[1].status, 'REVERSED');
});

test('đảo bút toán cũ trước khi ghi nhận lại cùng chứng từ', async () => {
    const { calls, service } = fixture({ rows: [{ id: 'entry', code: 'PC-2026-000002' }] });
    await service.postBudgetTransaction({ ...defaults, replaceReference: true, referenceId: 'request', nature: 'COMMITMENT' });
    assert.deepEqual(calls.map(({ name }) => name), ['list', 'update', 'lock', 'list', 'create']);
    assert.equal(calls[0].args[0].nature, 'COMMITMENT');
});

test('trả về ID năm tài chính đang hoạt động', async () => {
    const { calls, service } = fixture({ year: { id: 'fiscal-year' } });
    assert.equal(await service.activeFiscalYearId(), 'fiscal-year');
    assert.deepEqual(calls[0].args[0], { isActive: true });
});

test('bỏ qua việc đọc kế hoạch khi không có ID tham chiếu', async () => {
    const { calls, service } = fixture();
    assert.deepEqual(await service.planBudgetContext(), { fiscalYearId: null, departmentId: null, budgetLineId: null });
    assert.deepEqual(calls, []);
});

test('lấy năm, đơn vị, dòng ngân sách và mã từ kế hoạch mua sắm', async () => {
    const { service } = fixture({ plan: { fiscalYearId: 'fy', departmentId: 'dept', budgetLineId: 'line', code: 'KH-001' } });
    assert.deepEqual(await service.planBudgetContext('plan'), {
        fiscalYearId: 'fy', departmentId: 'dept', budgetLineId: 'line', planCode: 'KH-001',
    });
});
