const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');

function load(file, imports = {}) {
    const exports = {};
    const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } });
    new Function('exports', 'require', outputText)(exports, (name) => imports[name]);
    return exports;
}
const errors = load('config/lib/errors.ts');
const money = load('config/lib/contract-execution-money.ts', { './errors': errors });

test('vnd accepts only non-negative integer VND', () => {
    assert.equal(money.vnd('0'), '0');
    assert.equal(money.vnd(1500000), '1500000');
    assert.equal(money.vnd('999999999999999999'), '999999999999999999');
    for (const value of ['-1', '1.5', '01', '', ' 1', '1e3', '1000000000000000000', 1.5, -1, NaN, null, undefined, true, {}]) {
        assert.throws(() => money.vnd(value), errors.ValidationError, String(value));
    }
});

test('vnd never trusts an unsafe JS number', () => {
    assert.throws(() => money.vnd(2 ** 60), errors.ValidationError);
});

test('vndSum adds exactly without float error', () => {
    assert.equal(money.vndSum(['100000000000000001', '2']), '100000000000000003');
    assert.equal(money.vndSum([]), '0');
    assert.throws(() => money.vndSum(['999999999999999999', '1']), errors.ValidationError);
});

test('storedVnd reads legacy numeric(18,2) integers but rejects real fractions', () => {
    assert.equal(money.storedVnd('1000.00'), '1000');
    assert.equal(money.storedVnd('1000'), '1000');
    assert.throws(() => money.storedVnd('1000.50'), errors.ValidationError);
});

test('line total rounds half-up only once, on the whole line', () => {
    assert.equal(money.vndProduct('10000', 3), '30000');
    assert.equal(money.vndProduct('1000.5', 1), '1001');
    assert.equal(money.vndProduct('1000.4999', 1), '1000');
    assert.equal(money.vndProduct('0.3333', 3), '1');
    assert.equal(money.vndProduct('1100.0001', 10000), '11000001');
});

test('line quantity must be an integer between 1 and 1000000', () => {
    for (const quantity of [0, -1, 1.5, 1000001, NaN]) {
        assert.throws(() => money.vndProduct('1000', quantity), errors.ValidationError, String(quantity));
    }
});

test('unit price allows at most four decimals and trims trailing zeros', () => {
    assert.equal(money.unitPrice('1000.5000'), '1000.5');
    assert.equal(money.unitPrice('1000.0000'), '1000');
    for (const value of ['1000.12345', '-1', 'abc', 1000]) assert.throws(() => money.unitPrice(value), errors.ValidationError, String(value));
});

test('roundVndFraction rounds half-up and rejects bad fractions', () => {
    assert.equal(money.roundVndFraction(5n, 2n), '3');
    assert.equal(money.roundVndFraction(4n, 3n), '1');
    assert.throws(() => money.roundVndFraction(-1n, 2n), errors.ValidationError);
    assert.throws(() => money.roundVndFraction(1n, 0n), errors.ValidationError);
});

test('allocation always sums back to the exact total', () => {
    const rows = money.allocateVnd('100', [{ id: 'a', weight: '1' }, { id: 'b', weight: '1' }, { id: 'c', weight: '1' }]);
    assert.deepEqual(rows, [{ id: 'a', amount: '34' }, { id: 'b', amount: '33' }, { id: 'c', amount: '33' }]);
    const big = money.allocateVnd('1000000007', [{ id: 'x', weight: '3' }, { id: 'y', weight: '5' }, { id: 'z', weight: '11' }]);
    assert.equal(big.reduce((sum, row) => sum + BigInt(row.amount), 0n), 1000000007n);
});

test('allocation gives the leftover to the largest remainder first', () => {
    const rows = money.allocateVnd('10', [{ id: 'a', weight: '1' }, { id: 'b', weight: '2' }]);
    assert.deepEqual(rows, [{ id: 'a', amount: '3' }, { id: 'b', amount: '7' }]);
});

test('allocation rejects empty, duplicate or zero weights', () => {
    assert.throws(() => money.allocateVnd('10', []), errors.ValidationError);
    assert.throws(() => money.allocateVnd('10', [{ id: 'a', weight: '1' }, { id: 'a', weight: '1' }]), errors.ValidationError);
    assert.throws(() => money.allocateVnd('10', [{ id: 'a', weight: '0' }]), errors.ValidationError);
});

test('equal remainders use the same allocation regardless of input order', () => {
    const weights = [{ id: 'b', weight: '1' }, { id: 'a', weight: '1' }];
    const amounts = (rows) => Object.fromEntries(money.allocateVnd('1', rows).map(({ id, amount }) => [id, amount]));
    assert.deepEqual(amounts(weights), { a: '1', b: '0' });
    assert.deepEqual(amounts([...weights].reverse()), { a: '1', b: '0' });
});

test('zero-total allocation preserves every detail line with a zero amount', () => {
    assert.deepEqual(money.allocateVnd('0', [{ id: 'a', weight: '1' }, { id: 'b', weight: '2' }]), [
        { id: 'a', amount: '0' }, { id: 'b', amount: '0' },
    ]);
});
