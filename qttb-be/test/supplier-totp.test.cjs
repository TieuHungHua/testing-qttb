const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');
const totp = load('config/lib/supplier-totp.ts', { crypto, './errors': errors });

// RFC 6238 Appendix B uses the ASCII secret "12345678901234567890".
const RFC_SECRET = totp.encodeBase32(Buffer.from('12345678901234567890'));
const KEY = 'a'.repeat(64);

test('base32 round-trips and matches the RFC secret', () => {
    assert.equal(RFC_SECRET, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    const bytes = crypto.randomBytes(20);
    assert.deepEqual(totp.decodeBase32(totp.encodeBase32(bytes)), bytes);
    assert.deepEqual(totp.decodeBase32(RFC_SECRET.toLowerCase() + '===='), Buffer.from('12345678901234567890'));
    assert.throws(() => totp.decodeBase32('ABC1'), errors.ValidationError);
});

test('codes match the RFC 6238 SHA-1 test vectors', () => {
    assert.equal(totp.totp(RFC_SECRET, 59 * 1000, 8), '94287082');
    assert.equal(totp.totp(RFC_SECRET, 1111111109 * 1000, 8), '07081804');
    assert.equal(totp.totp(RFC_SECRET, 1234567890 * 1000, 8), '89005924');
    assert.equal(totp.totp(RFC_SECRET, 2000000000 * 1000, 8), '69279037');
    assert.equal(totp.totp(RFC_SECRET, 59 * 1000), '287082');
});

test('a code is accepted in the current, previous or next 30 s window only', () => {
    const at = 1234567890 * 1000;
    const step = Math.floor(at / 30000);
    assert.equal(totp.matchTotp(RFC_SECRET, totp.totp(RFC_SECRET, at), 0, at), step);
    assert.equal(totp.matchTotp(RFC_SECRET, totp.totp(RFC_SECRET, at - 30000), 0, at), step - 1);
    assert.equal(totp.matchTotp(RFC_SECRET, totp.totp(RFC_SECRET, at + 30000), 0, at), step + 1);
    assert.equal(totp.matchTotp(RFC_SECRET, totp.totp(RFC_SECRET, at - 60000), 0, at), null);
});

test('a used code cannot be replayed', () => {
    const at = 1234567890 * 1000;
    const code = totp.totp(RFC_SECRET, at);
    const used = totp.matchTotp(RFC_SECRET, code, 0, at);
    assert.equal(totp.matchTotp(RFC_SECRET, code, used, at), null);
});

test('codes that are not six digits are refused', () => {
    for (const code of ['', '12345', '1234567', 'abcdef', '12 345']) assert.equal(totp.matchTotp(RFC_SECRET, code, 0, 59000), null, code);
});

test('the stored secret is encrypted and bound to its owner', () => {
    const secret = totp.newTotpSecret();
    const sealed = totp.encryptSecret(secret, KEY, 'supplier-1');
    assert.match(sealed, /^v1\./);
    assert.ok(!sealed.includes(secret));
    assert.equal(totp.decryptSecret(sealed, KEY, 'supplier-1'), secret);
    assert.notEqual(totp.encryptSecret(secret, KEY, 'supplier-1'), sealed, 'each seal uses a fresh IV');
    assert.throws(() => totp.decryptSecret(sealed, KEY, 'supplier-2'));
    assert.throws(() => totp.decryptSecret(sealed, 'b'.repeat(64), 'supplier-1'));
});

test('tampered data, bad format or a missing key fails', () => {
    const sealed = totp.encryptSecret('secret', KEY, 'owner');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('changed').toString('base64url');
    assert.throws(() => totp.decryptSecret(parts.join('.'), KEY, 'owner'));
    assert.throws(() => totp.decryptSecret('v2.a.b.c', KEY, 'owner'), errors.InternalServerError);
    assert.throws(() => totp.encryptSecret('secret', 'short', 'owner'), errors.InternalServerError);
});

test('token hashes are stable SHA-256 hex and new secrets are 160 bits', () => {
    assert.equal(totp.tokenHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(totp.decodeBase32(totp.newTotpSecret()).length, 20);
});
