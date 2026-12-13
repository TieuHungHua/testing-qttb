import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { departmentAllocationRemaining } from '../config/lib/department-allocation-quota';

test('trừ số đã nhận, đang giao và đang giữ khỏi hạn mức phòng', () => {
    assert.equal(departmentAllocationRemaining({ buyQty: 8, allocated: 2, sent: 1, pending: 3 }), 2);
});

test('slot được trả lại khi đợt nháp bị hủy', () => {
    assert.equal(departmentAllocationRemaining({ buyQty: '8', allocated: '2', sent: '1', pending: '0' }), 5);
});

test('không trả về số âm nếu dữ liệu đã vượt hạn mức', () => {
    assert.equal(departmentAllocationRemaining({ buyQty: 4, allocated: 4, sent: 1, pending: 0 }), 0);
});
