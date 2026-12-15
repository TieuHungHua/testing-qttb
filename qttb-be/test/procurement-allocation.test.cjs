const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/load-ts.cjs');

const { allocationItemIds } = load('config/lib/allocation-item-ids.ts');
const { departmentAllocationRemaining } = load('config/lib/department-allocation-quota.ts');

test('giữ thứ tự chọn tài sản và chuẩn hóa khoảng trắng ở hai đầu', () => {
    assert.deepEqual(allocationItemIds([' TS-002 ', 'TS-001']), ['TS-002', 'TS-001']);
});

test('từ chối danh sách có mã tài sản trùng sau khi chuẩn hóa', () => {
    assert.equal(allocationItemIds(['TS-001', ' TS-001 ']), null);
});

for (const [name, value] of [
    ['gửi một mã thay vì danh sách', 'TS-001'],
    ['danh sách không có tài sản', []],
    ['có mã chỉ chứa khoảng trắng', ['TS-001', '  ']],
    ['có mã dạng số', ['TS-001', 42]],
]) {
    test(`từ chối yêu cầu cấp phát khi ${name}`, () => assert.equal(allocationItemIds(value), null));
}

test('trừ tài sản đã nhận, đang giao và đang giữ khỏi số lượng mua', () => {
    assert.equal(departmentAllocationRemaining({ buyQty: 12, allocated: 2, sent: 3, pending: 4 }), 3);
});

test('trả lại hạn mức cho đơn vị khi bỏ một tài sản đang giữ', () => {
    const quota = { buyQty: '8', allocated: '2', sent: '1', pending: '1' };
    const before = departmentAllocationRemaining(quota);
    const after = departmentAllocationRemaining({ ...quota, pending: '0' });
    assert.equal(after - before, 1);
});

test('chặn cấp thêm khi số lượng đang xử lý đã vượt hạn mức', () => {
    assert.equal(departmentAllocationRemaining({ buyQty: 3, allocated: 2, sent: 1, pending: 1 }), 0);
});
