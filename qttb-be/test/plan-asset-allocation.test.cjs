const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

class ValidationError extends Error {}

function loadGuard({ assets = [], agreed = [], legacy = [], matching = [] } = {}) {
    const source = fs.readFileSync(
        path.join(__dirname, '../config/lib/plan-asset-allocation.ts'), 'utf8',
    );
    const compiled = ts.transpile(source, {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
    });
    const exports = {};
    const connection = {
        query: async (sql) => {
            if (sql.includes('AS "handedOver"')) return assets;
            if (sql.includes('FROM public.plan_dept_lines line')) return agreed;
            if (sql.includes('FROM public.purchase_request_forms request')) return legacy;
            if (sql.includes('AND asset.status =')) return matching;
            throw new Error('Unexpected query in plan asset guard');
        },
    };
    new Function('require', 'exports', compiled)((name) => {
        if (name === '@config/app') return { app: { model: { orders: { connection } } } };
        if (name === '@config/lib/errors') return { ValidationError };
        if (name === 'sequelize') return { QueryTypes: { SELECT: 'SELECT' } };
        throw new Error('Unexpected import: ' + name);
    }, exports);
    return exports;
}

const asset = (handedOver = false) => ({
    itemId: 'asset-1',
    barcode: 'TS-001',
    productId: 'product-1',
    planId: 'plan-1',
    receiptStatus: 'CONFIRMED',
    handedOver,
});
const demand = (qltsRequested, otherDepartmentRequested) => ({
    planId: 'plan-1',
    productId: 'product-1',
    qltsRequested,
    otherDepartmentRequested,
});

test('tài sản mua cho phòng A/B phải bàn giao theo PRF trước khi chuyển chung', async () => {
    const guard = loadGuard({ assets: [asset()], agreed: [demand(false, true)] });
    await assert.rejects(
        guard.assertGeneralMovementAllowed(['asset-1']),
        (error) => error instanceof ValidationError && error.message.includes('TS-001'),
    );
});

test('tài sản do riêng QLTS chốt mua được chuyển chung', async () => {
    const guard = loadGuard({ assets: [asset()], agreed: [demand(true, false)] });
    await assert.doesNotReject(guard.assertGeneralMovementAllowed(['asset-1']));
});

test('mặt hàng mua chung cho QLTS và phòng khác vẫn phải đi theo PRF', async () => {
    const guard = loadGuard({ assets: [asset()], agreed: [demand(true, true)] });
    await assert.rejects(guard.assertGeneralMovementAllowed(['asset-1']), ValidationError);
});

test('sau khi phòng xác nhận nhận qua PRF, tài sản được luân chuyển thông thường', async () => {
    const guard = loadGuard({ assets: [asset(true)] });
    await assert.doesNotReject(guard.assertGeneralMovementAllowed(['asset-1']));
});

test('không thể cấp tài sản chỉ cùng sản phẩm nhưng nhập từ kế hoạch khác', async () => {
    const guard = loadGuard({ matching: [] });
    await assert.rejects(
        guard.assertAssetsFromPurchasePlan(['asset-1'], 'plan-1'),
        ValidationError,
    );
});

test('cấp tài sản nhập từ đúng kế hoạch được chấp nhận', async () => {
    const guard = loadGuard({ matching: [{ itemId: 'asset-1' }] });
    await assert.doesNotReject(
        guard.assertAssetsFromPurchasePlan(['asset-1'], 'plan-1'),
    );
});
