const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');

const policy = {};
new Function('exports', ts.transpileModule(readFileSync(join(__dirname, '../config/lib/staff-policy.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText)(policy);

const QLTS = { code: 'P-QT-CSVC', isActive: true, deletedAt: null };
const FINANCE = { code: 'P-TC', isActive: true, deletedAt: null };
const OTHER = { code: 'P-CNTT', isActive: true, deletedAt: null };

test('only the active asset operations department is recognised', () => {
    assert.equal(policy.isAssetOperationsDepartment(QLTS), true);
    assert.equal(policy.isAssetOperationsDepartment({ ...QLTS, isActive: false }), false);
    assert.equal(policy.isAssetOperationsDepartment({ ...QLTS, deletedAt: new Date() }), false);
    assert.equal(policy.isAssetOperationsDepartment(OTHER), false);
    assert.equal(policy.isAssetOperationsDepartment(null), false);
});

test('QLTS staff prepare bids but cannot review or award them', () => {
    for (const role of ['employee', 'section_head', 'dept_director']) {
        const permissions = policy.biddingSessionPermissions(role, QLTS);
        assert.ok(permissions.includes('bidding:write'), role);
        assert.ok(permissions.includes('biddingNotice:write'), role);
        assert.ok(!permissions.includes('bidding:award'), role);
    }
    assert.ok(!policy.biddingSessionPermissions('employee', QLTS).includes('bidding:review'));
});

test('finance leaders review but cannot prepare or award', () => {
    for (const role of ['section_head', 'dept_director']) {
        assert.deepEqual(policy.biddingSessionPermissions(role, FINANCE), ['bidding:review'], role);
    }
    assert.deepEqual(policy.biddingSessionPermissions('employee', FINANCE), []);
});

test('the board approves the award and never prepares, even when placed in QLTS', () => {
    assert.deepEqual(policy.biddingSessionPermissions('board_of_directors', OTHER), ['bidding:review', 'bidding:award']);
    const inQlts = policy.biddingSessionPermissions('board_of_directors', QLTS);
    assert.ok(!inQlts.includes('bidding:write'));
    assert.ok(inQlts.includes('bidding:award'));
    assert.ok(!policy.biddingSessionPermissions('ceo', QLTS).includes('bidding:write'));
});

test('a role name alone never grants bidding rights', () => {
    for (const role of ['admin', 'dev', 'dept_director', 'section_head', 'employee', null]) {
        assert.deepEqual(policy.biddingSessionPermissions(role, OTHER), [], String(role));
        assert.deepEqual(policy.biddingSessionPermissions(role, null), [], String(role));
    }
});

test('an inactive or deleted department grants nothing', () => {
    assert.deepEqual(policy.biddingSessionPermissions('employee', { ...QLTS, isActive: false }), []);
    assert.deepEqual(policy.biddingSessionPermissions('dept_director', { ...FINANCE, deletedAt: '2026-01-01' }), []);
});

test('general business grants never include bidding permissions', () => {
    for (const [role, permissions] of Object.entries(policy.STAFF_BUSINESS_PERMISSIONS)) {
        assert.ok(!permissions.some(policy.isBiddingPermission), role);
    }
    assert.equal(policy.isBiddingPermission('biddingNotice:write'), true);
    assert.equal(policy.isBiddingPermission('company:write'), false);
});
