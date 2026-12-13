const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');
const { Op } = require('sequelize');

function load(file, imports = {}) {
    const exports = {};
    const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } });
    new Function('exports', 'require', outputText)(exports, (name) => imports[name]);
    return exports;
}
const errors = load('config/lib/errors.ts');
const rules = load('config/lib/bidding-rules.ts', { './errors': errors, sequelize: { Op } });

const START = '2026-12-01T08:00:00+07:00';
const END = '2026-12-10T17:00:00+07:00';
const notice = { status: 'PUBLISHED', startAt: START, endAt: END };

test('notice times need a full ISO date with a time zone', () => {
    const { startAt, endAt } = rules.parseNoticeWindow(START, '2026-12-10T10:00:00Z');
    assert.equal(startAt.toISOString(), '2026-12-01T01:00:00.000Z');
    assert.equal(endAt.toISOString(), '2026-12-10T10:00:00.000Z');
    for (const value of ['2026-12-10', '2026-12-10T17:00:00', '2026-02-30T10:00:00Z', '2026-12-10T24:00:00Z', 'tomorrow', 123]) {
        assert.throws(() => rules.parseNoticeWindow(null, value), errors.ValidationError, String(value));
    }
});

test('the deadline cannot come before the start', () => {
    assert.throws(() => rules.parseNoticeWindow(END, START), errors.ValidationError);
    assert.doesNotThrow(() => rules.parseNoticeWindow(START, START));
});

test('a published notice is open from start to deadline, both inclusive', () => {
    assert.equal(rules.isNoticeOpen(notice, new Date(START)), true);
    assert.equal(rules.isNoticeOpen(notice, new Date(END)), true);
    assert.equal(rules.isNoticeOpen(notice, new Date('2026-12-05T00:00:00Z')), true);
    assert.equal(rules.isNoticeOpen(notice, new Date(new Date(START).getTime() - 1)), false);
    assert.equal(rules.isNoticeOpen(notice, new Date(new Date(END).getTime() + 1)), false);
});

test('a notice fails closed when not published or the deadline is missing or bad', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    for (const status of ['DRAFT', 'CLOSED', 'CANCELLED', undefined]) assert.equal(rules.isNoticeOpen({ ...notice, status }, now), false, String(status));
    assert.equal(rules.isNoticeOpen({ ...notice, endAt: null }, now), false);
    assert.equal(rules.isNoticeOpen({ ...notice, endAt: '2026-12-10' }, now), false);
    assert.equal(rules.isNoticeOpen(notice, new Date('bad')), false);
    assert.equal(rules.isNoticeOpen({ ...notice, startAt: null }, now), true);
});

test('the SQL filter matches the same open window', () => {
    const now = new Date('2026-12-05T00:00:00Z');
    const where = rules.openNoticeWhere(now);
    assert.equal(where.status, 'PUBLISHED');
    assert.equal(where.endAt[Op.gte], now);
    assert.deepEqual(where[Op.or], [{ startAt: null }, { startAt: { [Op.lte]: now } }]);
});

test('bid and award amounts must be positive and keep exact cents', () => {
    assert.equal(rules.bidAmount('1500000'), 1500000);
    assert.equal(rules.bidAmount('1000.505'), 1000.51);
    assert.equal(rules.awardAmount(250000.25), 250000.25);
    for (const value of [0, '0', '0.004', -1, '-1', '', 'abc', true, null, {}, Infinity, '1e5', '99999999999999999']) {
        assert.throws(() => rules.bidAmount(value), errors.ValidationError, String(value));
    }
    assert.throws(() => rules.awardAmount(0), /Giá trúng thầu/);
});
