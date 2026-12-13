const { test } = require('node:test');
const assert = require('node:assert/strict');
const sequelize = require('sequelize');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const { rethrowPostgresError } = load('config/lib/postgres-error.ts', { sequelize, './errors': errors });
const dbError = (code, message = 'Lỗi nghiệp vụ') => new sequelize.DatabaseError(Object.assign(new Error(message), { code }));

test('business SQLSTATE codes from DB functions become API errors with the same message', () => {
    const cases = [
        ['P0400', errors.ValidationError, 400], ['P0401', errors.UnauthorizedError, 401],
        ['P0403', errors.ForbiddenError, 403], ['P0404', errors.NotFoundError, 404], ['P0409', errors.ValidationError, 409],
    ];
    for (const [code, type, status] of cases) {
        assert.throws(() => rethrowPostgresError(dbError(code, `msg ${code}`)), (error) => {
            assert.ok(error instanceof type, code);
            assert.equal(error.status, status, code);
            assert.equal(error.message, `msg ${code}`);
            return true;
        });
    }
});

test('unexpected database errors are passed through unchanged', () => {
    for (const code of ['23505', '40P01', 'P0500']) {
        const original = dbError(code);
        assert.throws(() => rethrowPostgresError(original), (error) => error === original, code);
    }
});

test('non-database errors are passed through unchanged', () => {
    const plain = Object.assign(new Error('x'), { code: 'P0403' });
    assert.throws(() => rethrowPostgresError(plain), (error) => error === plain);
});
