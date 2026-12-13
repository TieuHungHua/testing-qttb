import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { allocationItemIds } from '../config/lib/allocation-item-ids';

test('giữ nguyên số lượng tài sản hợp lệ', () => {
    assert.deepEqual(allocationItemIds([' asset-1 ', 'asset-2']), ['asset-1', 'asset-2']);
});

test('từ chối tài sản trùng, kể cả sau khi bỏ khoảng trắng', () => {
    assert.equal(allocationItemIds(['asset-1', ' asset-1 ']), null);
});

test('từ chối danh sách rỗng hoặc chứa phần tử không hợp lệ', () => {
    for (const input of [undefined, [], [''], ['asset-1', null], 'asset-1']) {
        assert.equal(allocationItemIds(input), null);
    }
});
