const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const roles = load('config/lib/account-access.ts');
const access = load('config/lib/supplier-access.ts', { './errors': errors });

const supplier = (overrides = {}) => ({ session: { user: {
    accountType: 'supplier', companyId: 'company', supplierId: 'supplier', roles: ['partner_director'], ...overrides,
} } });

test('staff and supplier role lists never overlap', () => {
    for (const role of roles.STAFF_ROLES) assert.equal(roles.isSupplierRole(role), false, role);
    for (const role of roles.SUPPLIER_ROLES) assert.equal(roles.isStaffRole(role), false, role);
    for (const role of [null, undefined, '', 'supplier', 'ADMIN']) {
        assert.equal(roles.isStaffRole(role), false, String(role));
        assert.equal(roles.isSupplierRole(role), false, String(role));
    }
});

test('a valid supplier session returns only its own company and role', () => {
    assert.deepEqual(access.requireSupplierSession(supplier()), { supplierId: 'supplier', companyId: 'company', roleKey: 'partner_director' });
    assert.equal(access.requireSupplierSession(supplier({ roles: ['partner_employee'] })).roleKey, 'partner_employee');
});

test('no session means not signed in', () => {
    assert.throws(() => access.requireSupplierSession({}), errors.UnauthorizedError);
    assert.throws(() => access.requireSupplierSession({ session: {} }), errors.UnauthorizedError);
});

test('staff accounts, including Admin, cannot call supplier APIs', () => {
    assert.throws(() => access.requireSupplierSession(supplier({ accountType: 'staff', roles: ['admin'] })), errors.ForbiddenError);
});

test('a supplier without a company or supplier id is refused', () => {
    assert.throws(() => access.requireSupplierSession(supplier({ companyId: null })), errors.NotFoundError);
    assert.throws(() => access.requireSupplierSession(supplier({ supplierId: undefined })), errors.NotFoundError);
});

test('a supplier must hold exactly one partner role', () => {
    for (const value of [[], ['admin'], ['partner_director', 'partner_employee'], ['employee', 'partner_director'], 'partner_director']) {
        assert.throws(() => access.requireSupplierSession(supplier({ roles: value })), errors.ForbiddenError, JSON.stringify(value));
    }
});

test('only a complete partner_director session is a company director', () => {
    assert.equal(access.isSupplierDirector(supplier()), true);
    assert.equal(access.isSupplierDirector(supplier({ roles: ['partner_employee'] })), false);
    assert.equal(access.isSupplierDirector(supplier({ accountType: 'staff' })), false);
    assert.equal(access.isSupplierDirector(supplier({ companyId: '' })), false);
    assert.equal(access.isSupplierDirector({}), false);
});
