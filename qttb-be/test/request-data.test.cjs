const { test } = require('node:test');
const assert = require('node:assert/strict');
const sequelize = require('sequelize');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const data = load('config/lib/request-data.ts', { sequelize, './errors': errors });

test('the body must be a plain object', () => {
    assert.deepEqual(data.objectBody(undefined), {});
    assert.deepEqual(data.objectBody({ a: 1 }), { a: 1 });
    for (const value of [null, [], 'text', 1, true]) assert.throws(() => data.objectBody(value), errors.ValidationError, String(value));
});

test('optional text trims, treats blanks as missing and refuses non-strings', () => {
    assert.equal(data.optionalText('  Phòng A  ', 'name'), 'Phòng A');
    for (const value of [undefined, null, '', '   ']) assert.equal(data.optionalText(value, 'name'), undefined, String(value));
    for (const value of [1, {}, [], true]) assert.throws(() => data.optionalText(value, 'name'), errors.ValidationError, String(value));
});

test('text length counts characters, so Vietnamese and emoji are fair', () => {
    assert.equal(data.optionalText('Việt', 'name', 4), 'Việt');
    assert.equal(data.optionalText('😀😀', 'name', 2), '😀😀');
    assert.throws(() => data.optionalText('abcde', 'name', 4), errors.ValidationError);
});

test('required text refuses missing and blank values', () => {
    assert.equal(data.requiredText(' x ', 'code'), 'x');
    for (const value of [undefined, null, '', '  ']) assert.throws(() => data.requiredText(value, 'code'), /code không được để trống/);
});

test('numbers must be finite and use the fallback when empty', () => {
    assert.equal(data.numberValue('12.5', 'qty'), 12.5);
    assert.equal(data.numberValue(3, 'qty'), 3);
    assert.equal(data.numberValue(undefined, 'qty', 7), 7);
    assert.equal(data.numberValue('', 'qty'), 0);
    for (const value of ['abc', 'Infinity', NaN, Infinity, {}, [], true]) assert.throws(() => data.numberValue(value, 'qty'), errors.ValidationError, String(value));
});

test('clearing a text field writes SQL NULL', () => {
    assert.equal(data.nullableTextUpdate('note', 'note'), 'note');
    assert.equal(data.nullableTextUpdate('', 'note').val, 'NULL');
});

test('passwords keep spaces and enforce minimum length and byte limit', () => {
    assert.equal(data.passwordText('  pass  ', 'password', 8), '  pass  ');
    assert.throws(() => data.passwordText('short', 'password', 8), errors.ValidationError);
    assert.throws(() => data.passwordText(12345678, 'password'), errors.ValidationError);
    assert.equal(data.passwordText('a'.repeat(72), 'password', 1, 72).length, 72);
    assert.throws(() => data.passwordText('ệ'.repeat(25), 'password', 1, 72), errors.ValidationError, '25 chars but 75 bytes');
});
