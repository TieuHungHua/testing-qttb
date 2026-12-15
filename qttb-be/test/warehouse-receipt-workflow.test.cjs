const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const id = 'receipt-1';
const updatedAt = '2026-12-16T02:00:00Z';

function fixture(...replies) {
    const queries = [];
    const actions = [];
    const routes = new Map();
    const tx = { commit: async () => actions.push('commit'), rollback: async () => actions.push('rollback') };
    const connection = {
        async transaction() { actions.push('begin'); return tx; },
        async query(sql, options) {
            queries.push({ sql, options });
            assert.ok(replies.length, 'Truy vấn ngoài dự kiến');
            const next = replies.shift();
            if (next instanceof Error) throw next;
            return next;
        },
    };
    const register = (path, _permission, handler) => routes.set(path, handler);
    const app = {
        permissions: { check: () => undefined },
        wrap: (handler) => handler,
        get: register, post: register, put: register,
        model: { warehouseReceipts: { connection }, departments: { get: async () => ({ id: 'qlts' }) } },
    };
    const { assertReceiptBarcodesAvailable } = load('modules/md_warehouse/warehouse_receipt/controller/receipt_workflow.ts', {
        '@config/app': { app },
        '@config/lib/errors': errors,
        sequelize: { QueryTypes: { SELECT: 'SELECT' } },
        crypto: require('node:crypto'),
        '@modules/md_budget/budget_transaction/service': {},
    });
    return {
        queries, actions, tx,
        check: () => assertReceiptBarcodesAvailable(id, tx),
        inspect: (overrides = {}) => routes.get('/api/warehouse-receipt/:id/start-inspection')({
            params: { id }, body: { updatedAt }, session: { user: { roles: ['employee'], departmentId: 'qlts' } }, ...overrides,
        }, { send: (data) => actions.push(data) }),
    };
}

test('bỏ qua giữ chỗ khi phiếu không có mã vạch nhập tay', async () => {
    const f = fixture([]);
    await f.check();
    assert.equal(f.queries.length, 1);
});

test('giới hạn mã vạch tối đa 255 ký tự', async () => {
    const f = fixture([{ code: 'X'.repeat(256) }]);
    await assert.rejects(f.check(), /255 ký tự/);
    assert.equal(f.queries.length, 1);
});

test('chấp nhận mã vạch dài đúng 255 ký tự khi chưa được sử dụng', async () => {
    const code = 'X'.repeat(255);
    const f = fixture([{ code }], [], [], []);
    await f.check();
    assert.equal(f.queries[1].options.replacements.code, code.toLowerCase());
});

test('từ chối mã vạch trùng không phân biệt chữ hoa chữ thường', async () => {
    const f = fixture([{ code: 'TS-01' }, { code: 'ts-01' }]);
    await assert.rejects(f.check(), /trùng trong cùng phiếu/);
    assert.equal(f.queries.length, 1);
});

test('giữ chỗ mã vạch theo thứ tự cố định trong cùng giao dịch', async () => {
    const f = fixture([{ code: 'ZZ-01' }, { code: 'AA-01' }], [], [], [], []);
    await f.check();
    assert.deepEqual(f.queries.slice(1, 3).map(({ options }) => options.replacements.code), ['aa-01', 'zz-01']);
    assert.ok(f.queries.every(({ options }) => options.transaction === f.tx));
});

test('từ chối mã vạch đã thuộc một tài sản', async () => {
    const f = fixture([{ code: 'TS-01' }], [], [{ barcode: 'TS-01' }]);
    await assert.rejects(f.check(), (error) => error.status === 409 && error.message.includes('tài sản khác'));
});

test('báo mã phiếu nhập khác đang giữ mã vạch', async () => {
    const f = fixture([{ code: 'TS-01' }], [], [], [{ code: 'TS-01', receiptCode: 'PNK-2026-002' }]);
    await assert.rejects(f.check(), (error) => error.status === 409 && error.message.includes('PNK-2026-002'));
    assert.deepEqual(f.queries.at(-1).options.replacements, { id, codes: ['ts-01'] });
});

for (const status of ['DRAFT', 'RETURNED']) {
    test(`chuyển phiếu ${status} sang kiểm định và xác nhận giao dịch`, async () => {
        const f = fixture([{ status, updatedAt }], [{ count: 2 }], [], [], []);
        await f.inspect();
        assert.deepEqual(f.actions, ['begin', 'commit', { item: { id, status: 'INSPECTING' } }]);
        assert.match(f.queries.at(-2).sql, /quantity_declared=quantity_received/);
    });
}

for (const [reason, receipts] of [
    ['phiếu không tồn tại', []],
    ['phiếu đang chờ duyệt', [{ status: 'PENDING', updatedAt }]],
    ['phiếu đã xác nhận', [{ status: 'CONFIRMED', updatedAt }]],
]) {
    test(`không mở kiểm định khi ${reason}`, async () => {
        const f = fixture(receipts);
        await assert.rejects(f.inspect(), errors.ValidationError);
        assert.deepEqual(f.actions, ['begin', 'rollback']);
        assert.equal(f.queries.length, 1);
    });
}

test('không mở kiểm định cho tài khoản ngoài phòng quản lý tài sản', async () => {
    const f = fixture();
    await assert.rejects(f.inspect({ session: { user: { roles: ['employee'], departmentId: 'other' } } }), errors.ForbiddenError);
    assert.deepEqual(f.actions, []);
});

test('yêu cầu tải lại khi phiếu đã thay đổi từ lúc mở trang', async () => {
    const f = fixture([{ status: 'DRAFT', updatedAt }]);
    await assert.rejects(f.inspect({ body: { updatedAt: '2026-12-16T01:00:00Z' } }), /Phiếu đã thay đổi/);
    assert.deepEqual(f.actions, ['begin', 'rollback']);
});

test('không mở kiểm định khi phiếu chưa có tài sản', async () => {
    const f = fixture([{ status: 'DRAFT', updatedAt }], [{ count: 0 }]);
    await assert.rejects(f.inspect(), /ít nhất một tài sản/);
    assert.deepEqual(f.actions, ['begin', 'rollback']);
});
