const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const { parseFundingAllocations } = load('modules/md_budget/budget_transaction/funding.ts', {
    '@config/app': { app: {} },
    '@config/lib/errors': errors,
    sequelize: { QueryTypes: { SELECT: 'SELECT' } },
    './dashboard': {},
});

const firstDeposit = '8abd0000-0000-4000-8000-000000000001';
const secondDeposit = '8abd0000-0000-4000-8000-000000000002';

test('chuẩn hóa mã nguồn vốn và giữ nguyên số tiền đã nhập', () => {
    const allocations = [
        { depositId: firstDeposit.toUpperCase(), amount: 125000.25, note: 'Bỏ qua dữ liệu ngoài hợp đồng API' },
        { depositId: secondDeposit, amount: 50000 },
    ];
    assert.deepEqual(parseFundingAllocations(allocations), [
        { depositId: firstDeposit, amount: 125000.25 },
        { depositId: secondDeposit, amount: 50000 },
    ]);
});

test('chấp nhận danh sách rỗng để gỡ phân bổ nguồn vốn', () => {
    assert.deepEqual(parseFundingAllocations([]), []);
});

test('từ chối cùng một nguồn vốn dù mã UUID khác chữ hoa và chữ thường', () => {
    assert.throws(() => parseFundingAllocations([
        { depositId: firstDeposit, amount: 100 },
        { depositId: firstDeposit.toUpperCase(), amount: 200 },
    ]), errors.ValidationError);
});

test('từ chối số tiền không hợp lệ hoặc có quá hai chữ số thập phân', () => {
    for (const amount of [0, -1, 125.001, '125', NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
        assert.throws(() => parseFundingAllocations([{ depositId: firstDeposit, amount }]), errors.ValidationError);
    }
});

test('từ chối nguồn vốn thiếu mã hoặc có mã sai định dạng', () => {
    for (const depositId of [undefined, '', 'PT-2026-000001', 123]) {
        assert.throws(() => parseFundingAllocations([{ depositId, amount: 100 }]), errors.ValidationError);
    }
});

test('chấp nhận tối đa 50 nguồn vốn và từ chối dữ liệu sai kiểu', () => {
    const allocations = Array.from({ length: 51 }, (_, index) => ({
        depositId: `8abd0000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        amount: 1,
    }));
    assert.equal(parseFundingAllocations(allocations.slice(0, 50)).length, 50);
    for (const input of [allocations, null, { depositId: firstDeposit, amount: 1 }]) {
        assert.throws(() => parseFundingAllocations(input), errors.ValidationError);
    }
});
