const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const { biddingScope, assertBiddingOperations, withBiddingOperations } = load('config/lib/bidding-access.ts', {
    './errors': errors,
    './account-access': load('config/lib/account-access.ts'),
    './staff-policy': load('config/lib/staff-policy.ts'),
    sequelize: { QueryTypes: { SELECT: 'SELECT' } },
});
const operator = {
    active: true, roleId: 'role', roleKey: 'employee', roleActive: true,
    departmentId: 'dept', departmentIdValue: 'dept', code: 'P-QT-CSVC', departmentActive: true, deletedAt: null,
};

function fixture(...responses) {
    const queries = [];
    const tx = {};
    return {
        tx, queries,
        connection: {
            async query(sql, options) {
                queries.push({ sql, options });
                assert.ok(responses.length, 'Truy vấn ngoài dự kiến');
                return responses.shift();
            },
            transaction: (work) => work(tx),
        },
    };
}

test('lấy quyền thao tác của nhân viên QLTS từ dữ liệu hiện tại', async () => {
    const { connection, queries } = fixture([operator]);
    assert.deepEqual(await biddingScope(connection, 'actor'), {
        actorId: 'actor', roleKey: 'employee', departmentId: 'dept', operator: true, finance: false, board: false,
    });
    assert.deepEqual(queries[0].options.replacements, { actorId: 'actor' });
});

for (const [reason, row] of [
    ['tài khoản ngừng hoạt động', { ...operator, active: false }],
    ['vai trò bị tắt', { ...operator, roleActive: false }],
    ['tài khoản nhà cung cấp', { ...operator, roleKey: 'partner_employee' }],
]) {
    test(`từ chối truy cập nghiệp vụ khi ${reason}`, async () => {
        const { connection } = fixture([row]);
        await assert.rejects(biddingScope(connection, 'actor'), errors.ForbiddenError);
    });
}

test('trưởng phòng tài chính có quyền rà soát và không được lập hồ sơ đấu thầu', async () => {
    const finance = { ...operator, roleKey: 'dept_director', code: 'P-TC' };
    const { connection } = fixture([finance], [finance]);
    assert.equal((await biddingScope(connection, 'actor')).finance, true);
    await assert.rejects(assertBiddingOperations(connection, 'actor'), errors.ForbiddenError);
});

test('kiểm tra lại quyền trong giao dịch sau khi xử lý nghiệp vụ', async () => {
    const { connection, queries, tx } = fixture(
        [operator], [operator], [{ roleKey: 'employee', isActive: true }],
        [{ id: 'dept', code: 'P-QT-CSVC', isActive: true, deletedAt: null }],
    );
    assert.equal(await withBiddingOperations(connection, 'actor', async (transaction) => {
        assert.equal(transaction, tx);
        assert.equal(queries.length, 1);
        return 'saved';
    }), 'saved');
    assert.ok(queries.slice(1).every(({ sql, options }) => sql.endsWith('FOR SHARE') && options.transaction === tx));
});

test('làm thất bại giao dịch nếu quyền bị thu hồi trong khi xử lý', async () => {
    const { connection } = fixture([operator], [{ ...operator, active: false }], [{ roleKey: 'employee', isActive: true }], []);
    await assert.rejects(withBiddingOperations(connection, 'actor', async () => 'saved'), errors.ForbiddenError);
});
