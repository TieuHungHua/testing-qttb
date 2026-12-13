const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');
const { AsyncLocalStorage } = require('node:async_hooks');

function load(file, imports = {}) {
    const exports = {};
    const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 } });
    new Function('exports', 'require', outputText)(exports, (name) => { assert.ok(name in imports, `Unexpected import ${name}`); return imports[name]; });
    return exports;
}
const errors = load('config/lib/errors.ts');

function fixture(rows) {
    const queries = [];
    const context = new AsyncLocalStorage();
    const app = { model: { items: { connection: { query: async (sql, options) => {
        queries.push({ sql, options });
        return rows.filter((row) => options.replacements.ids.includes(row.itemId));
    } } } } };
    const lock = load('config/lib/asset-lock.ts', {
        '@config/app': { app }, '@config/databases/transaction-context': { transactionContext: context },
        '@config/lib/errors': errors, sequelize: { QueryTypes: { SELECT: 'SELECT' } },
    });
    return { lock, queries, context };
}
const row = (itemId, refType, refId, refCode = null) => ({ itemId, barcode: `TS-${itemId}`, refType, refId, refCode, reason: 'test', lockedAt: '2026-12-01T00:00:00Z' });

test('every workflow lock type has a readable label and unknown types fall back', () => {
    const { lock } = fixture([]);
    for (const type of lock.ASSET_LOCK_TYPES) assert.notEqual(lock.assetLockLabel(type), 'quy trình khác', type);
    assert.equal(lock.assetLockLabel('SOMETHING_NEW'), 'quy trình khác');
});

test('an empty or blank id list never queries the database', async () => {
    const f = fixture([]);
    assert.equal((await f.lock.activeAssetLocks([])).size, 0);
    assert.equal((await f.lock.activeAssetLocks(['', null])).size, 0);
    await f.lock.assertAssetsUnlocked([]);
    assert.equal(f.queries.length, 0);
});

test('only unreleased locks are read and duplicate ids are sent once', async () => {
    const f = fixture([row('a', 'RECALL', 'recall-1')]);
    const locks = await f.lock.activeAssetLocks(['a', 'a', 'b']);
    assert.deepEqual(f.queries[0].options.replacements.ids, ['a', 'b']);
    assert.match(f.queries[0].sql, /released_at IS NULL/);
    assert.equal(locks.get('a').refType, 'RECALL');
    assert.equal(locks.has('b'), false);
});

test('an asset held by another workflow cannot enter a new one', async () => {
    const f = fixture([row('a', 'REPAIR', 'repair-1', 'SC-001')]);
    await assert.rejects(f.lock.assertAssetsUnlocked(['a']), (error) => {
        assert.ok(error instanceof errors.ValidationError);
        assert.match(error.message, /TS-a đang nằm trong phiếu sửa chữa SC-001/);
        return true;
    });
});

test('the document being edited does not block its own assets', async () => {
    const f = fixture([row('a', 'ITEM_TRANSFER', 'transfer-1')]);
    await f.lock.assertAssetsUnlocked(['a'], { exceptRefId: 'transfer-1' });
    await assert.rejects(f.lock.assertAssetsUnlocked(['a'], { exceptRefId: 'transfer-2' }), errors.ValidationError);
});

test('ignored lock types are skipped but other types still block', async () => {
    const f = fixture([row('a', 'EVALUATION', 'eval-1'), row('b', 'RECALL', 'recall-1')]);
    const locked = await f.lock.lockedItemIds(['a', 'b'], { ignoreTypes: ['EVALUATION'] });
    assert.deepEqual([...locked], ['b']);
});

test('the error lists at most five assets and counts the rest', async () => {
    const ids = ['1', '2', '3', '4', '5', '6', '7'];
    const f = fixture(ids.map((id) => row(id, 'ALLOCATION', 'alloc')));
    await assert.rejects(f.lock.assertAssetsUnlocked(ids), (error) => {
        assert.equal(error.message.split(';').length, 5);
        assert.match(error.message, /và 2 tài sản khác/);
        return true;
    });
});

test('lock reads join the current transaction when none is passed', async () => {
    const f = fixture([]);
    const tx = { id: 'tx' };
    await f.context.run(tx, () => f.lock.activeAssetLocks(['a']));
    assert.equal(f.queries[0].options.transaction, tx);
    const explicit = { id: 'explicit' };
    await f.context.run(tx, () => f.lock.activeAssetLocks(['a'], explicit));
    assert.equal(f.queries[1].options.transaction, explicit);
});
