const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const load = require('./helpers/load-ts.cjs');

const errors = load('config/lib/errors.ts');

// In-memory Redis that honours SET NX and the compare-and-delete / compare-and-expire scripts.
function fakeRedis() {
    const store = new Map();
    return {
        store, isReady: true,
        async set(key, value, { NX }) { if (NX && store.has(key)) return null; store.set(key, value); return 'OK'; },
        async eval(script, { keys: [key], arguments: [token] }) {
            if (store.get(key) !== token) return 0;
            if (script.includes("'del'")) store.delete(key);
            return 1;
        },
    };
}
function setup(redis = fakeRedis()) {
    const app = { env: {}, database: { redis } };
    const lock = load('config/lib/redis-lock.ts', { 'node:crypto': crypto, '@config/app': { app }, '@config/lib/errors': errors });
    return { lock, redis, app };
}
const fast = { waitTimeoutMs: 50, retryDelayMs: 10 };

test('a free key is locked with a unique token', async () => {
    const { lock, redis } = setup();
    const held = await lock.acquireRedisLock('order:1', fast);
    assert.equal(redis.store.get('order:1'), held.token);
    await held.release();
    assert.equal(redis.store.has('order:1'), false);
});

test('a second caller waits and then gets 423 while the key is held', async () => {
    const { lock } = setup();
    await lock.acquireRedisLock('order:1', fast);
    await assert.rejects(lock.acquireRedisLock('order:1', fast), (error) => {
        assert.ok(error instanceof errors.ValidationError);
        assert.equal(error.status, 423);
        return true;
    });
});

test('a caller gets the lock once the holder releases it during the wait', async () => {
    const { lock } = setup();
    const first = await lock.acquireRedisLock('order:1', fast);
    setTimeout(() => first.release(), 15);
    const second = await lock.acquireRedisLock('order:1', { waitTimeoutMs: 500, retryDelayMs: 10 });
    assert.notEqual(second.token, first.token);
});

test('an old holder cannot release or extend a lock it no longer owns', async () => {
    const { lock, redis } = setup();
    const old = await lock.acquireRedisLock('order:1', fast);
    redis.store.set('order:1', 'new-owner');
    await old.release();
    assert.equal(redis.store.get('order:1'), 'new-owner');
    assert.equal(await old.extend(), false);
});

test('withRedisLock releases the key even when the work fails', async () => {
    const { lock, redis } = setup();
    assert.equal(await lock.withRedisLock('k', async () => 'ok', fast), 'ok');
    await assert.rejects(lock.withRedisLock('k', async () => { throw new Error('business'); }, fast), /business/);
    assert.equal(redis.store.has('k'), false);
});

test('when Redis is not ready, writes are refused with 503', async () => {
    const { lock } = setup({ isReady: false });
    await assert.rejects(lock.acquireRedisLock('k', fast), (error) => error.status === 503);
});

test('a failed release never hides the business result', async () => {
    const { lock } = setup();
    const original = console.error;
    console.error = () => {};
    try {
        await lock.releaseRedisLockSafely({ key: 'k', release: async () => { throw new Error('redis down'); } });
        await lock.releaseRedisLockSafely(null);
    } finally { console.error = original; }
});
