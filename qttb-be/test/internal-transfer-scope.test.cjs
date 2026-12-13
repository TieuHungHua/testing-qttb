const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');
const { Op } = require('sequelize');
const approvalHistory = {};
new Function('exports', ts.transpileModule(readFileSync(join(__dirname, '../modules/md_asset/item_transfer/approval-history.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
}).outputText)(approvalHistory);

test('history combines actual department and QLTS decisions without modifying old audit rows', () => {
    const source = { id: 'approval', departmentId: 'local', orderNo: 1, approverUserId: 'director', status: 'PENDING' };
    const group = { id: 'g', transferType: 'INTRA_DEPARTMENT', departmentId: 'local', status: 'APPROVED', approvedBy: 'qlts', approvedAt: '2026-11-15T10:35:09Z' };
    const lines = [{ lineStatus: 'APPROVED', approvedBy: 'director', approvedAt: '2026-11-15T10:25:59Z' }];
    const users = { director: { firstName: 'Trưởng phòng CNTT' }, qlts: { firstName: 'Trưởng phòng QTCSVC' } };
    const rows = approvalHistory.transferApprovalHistory(group, [source], lines, users, { departmentId: 'qlts-dept', departmentName: 'Phòng Quản trị cơ sở vật chất', approverIds: ['qlts'] });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].status, 'APPROVED'); assert.equal(rows[0].decidedByName, 'Trưởng phòng CNTT');
    assert.equal(rows[0].decidedAt, '2026-11-15T10:25:59.000Z');
    assert.equal(rows[1].departmentName, 'Phòng Quản trị cơ sở vật chất');
    assert.equal(rows[1].status, 'APPROVED'); assert.equal(rows[1].decidedByName, 'Trưởng phòng QTCSVC');
    assert.equal(rows[1].decidedAt, group.approvedAt);
    assert.equal(source.status, 'PENDING', 'Read projection must not rewrite stored history');
});

test('history never invents a QLTS approval before its actual decision', () => {
    const group = { id: 'g', transferType: 'INTRA_DEPARTMENT', departmentId: 'local', status: 'PENDING' };
    const context = { approverIds: [] };
    let rows = approvalHistory.transferApprovalHistory(group, [], [], {}, context);
    assert.equal(rows[0].status, 'WAITING'); assert.equal(rows[0].decidedAt, null);
    group.status = 'PENDING_QLTS';
    rows = approvalHistory.transferApprovalHistory(group, [], [], {}, context);
    assert.equal(rows[0].status, 'PENDING'); assert.equal(rows[0].decidedBy, null);
    group.status = 'REJECTED';
    rows = approvalHistory.transferApprovalHistory(group, [], [], {}, context);
    assert.equal(rows[0].status, 'SKIPPED');
});

function fixture(assetDepartmentId = 'asset-management') {
    const routes = new Map();
    const writes = [];
    const evaluations = [];
    const evaluationImages = [];
    const group = { id: 'group', departmentId: 'local', transferType: 'INTRA_DEPARTMENT', status: 'DRAFT', requestedBy: 'admin', toRoomId: 'target', reason: 'Internal' };
    const locations = [
        { id: 'source', departmentId: 'local' }, { id: 'target', departmentId: 'local' },
        { id: 'foreign', departmentId: 'other' },
    ];
    const assets = [{ id: 'asset', barcode: 'ASSET-1', roomId: 'source', warehouseId: null, status: 'IN_STOCK' }];
    const lines = [{ id: 'line', itemId: 'asset', fromRoomId: 'source', lineStatus: 'APPROVED' }];
    const users = [{ id: 'local-operator', departmentId: 'local', active: true }, { id: 'asset-manager', departmentId: 'asset-management', active: true }, { id: 'director', departmentId: 'local', roleId: 'head-role', active: true }];
    class ValidationError extends Error {}
    class ForbiddenError extends Error {}
    const select = (rows, where) => rows.filter((row) => !where.id || where.id[Op.in]?.includes(row.id));
    const matches = (row, where) => Reflect.ownKeys(where).every((key) => {
        const value = where[key];
        if (key === Op.and) return value.every((entry) => matches(row, entry));
        if (key === Op.or) return value.some((entry) => matches(row, entry));
        if (value && typeof value === 'object') {
            if (Op.in in value) return value[Op.in].includes(row[key]);
            if (Op.ne in value) return row[key] !== value[Op.ne];
        }
        return row[key] === value;
    });
    const register = (method) => (url, ...handlers) => routes.set(`${method} ${url}`, handlers.at(-1));
    const app = {
        get: register('GET'), post: register('POST'), put: register('PUT'), delete: register('DELETE'),
        permissions: { add() {}, check() {} }, wrap: (handler) => handler,
        upload: { middlewareSave: () => [] }, env: {},
        model: {
            transferRequestGroups: {
                get: async () => group, enrichGroupFn: async () => group,
                getAll: async (where) => matches(group, where) ? [group] : [],
                itemsAdd: async () => { writes.push('add'); return []; },
                updateGroup: async (values) => { Object.assign(group, values); return group; },
                update: async (_where, values) => { writes.push('update-operator'); Object.assign(group, values); return group; },
                startExecution: async () => { writes.push('start'); return group; },
                linesApprove: async () => { writes.push('approve-lines'); group.status = 'PENDING_QLTS'; lines[0].lineStatus = 'APPROVED'; },
                lineDecision: async () => { writes.push('decide-lines'); group.status = 'PENDING_QLTS'; lines[0].lineStatus = 'APPROVED'; },
                qltsApprove: async () => { writes.push('qlts'); group.status = 'APPROVED'; return group; },
                confirmReceive: async () => { writes.push('complete'); group.status = 'COMPLETED'; lines[0].lineStatus = 'TRANSFERRED'; return ['line']; },
            },
            items: { connection: { query: async () => [{ department_id: assetDepartmentId }] }, getAll: async (where) => select(assets, where), update: async (where, values) => Object.assign(assets.find((asset) => asset.id === where.id), values) },
            itemRequests: { get: async (where) => where.requestGroupId === group.id ? lines.find((line) => line.id === where.id) : null, getAll: async (where, columns) => where.itemId ? [] : where.lineStatus ? lines.filter((line) => typeof where.lineStatus === 'string' ? line.lineStatus === where.lineStatus : where.lineStatus[Op.in].includes(line.lineStatus)) : where.id || (where.requestGroupId && !columns?.includes('itemId')) ? lines : [], enrichLineFn: async (id) => lines.find((line) => line.id === id) },
            itemEvaluations: { getAll: async (where, _columns, order) => evaluations.filter((row) => matches(row, where)).sort((a, b) => order?.[0]?.[1] === 'ASC' ? a.sequence - b.sequence : b.sequence - a.sequence), create: async (values) => { const row = { id: `evaluation-${evaluations.length}`, sequence: evaluations.length, ...values }; evaluations.unshift(row); return row; } },
            itemEvaluationImages: { create: async (values) => { const row = { id: `image-${evaluationImages.length}`, ...values }; evaluationImages.push(row); return row; }, getAll: async (where) => evaluationImages.filter((row) => matches(row, where)) },
            itemTransferLogs: { getAll: async () => [] },
            documents: { getAll: async () => [] },
            departments: { get: async (where) => ({ id: where.id || 'asset-management' }) },
            rooms: { get: async (where) => locations.find((row) => row.id === where.id), getAll: async (where) => select(locations, where) },
            warehouses: { getAll: async () => [] },
            users: { getAll: async (where) => select(users, where), get: async (where) => users.find((row) => row.id === where.id) },
            roles: { get: async () => ({ roleKey: 'dept_director', isActive: true }) },
            transferRequestGroupOperators: { getAll: async () => [] },
            transferRequestApprovals: { getAll: async () => [] },
        },
    };
    const common = {};
    new Function('require', 'exports', ts.transpileModule(readFileSync(join(__dirname, '../modules/md_asset/asset_movement/common.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
    }).outputText)((name) => ({ '@config/app': { app }, '@config/lib/errors': { ValidationError, ForbiddenError }, '@config/lib/storage': { Storage: { presignedUrls: async (keys) => Object.fromEntries(keys.map((key) => [key, `https://test.invalid/${key}`])) } } }[name] || require(name)), common);
    const imports = {
        '@config/app': { app }, '@config/lib/errors': { ValidationError, ForbiddenError, NotFoundError: ValidationError, InternalServerError: ValidationError },
        '@config/lib/asset-lock': { assertAssetsUnlocked: async () => {} },
        '@config/lib/storage': { Storage: { presignedUrls: async (keys) => Object.fromEntries(keys.map((key) => [key, `https://test.invalid/${key}`])) } },
        '../../asset_movement/components': {
            attachComponents: async (_groupId, rows) => rows, lockRefType: async () => null, parseComponentChecks: () => [],
            recordComponentChecks: async () => {}, assertComponentChecksReady: async () => {}, applyComponentChecks: async () => {},
        },
        '../../asset_pipeline/service': { authorizePipeline: async () => ({ delegated: false }), pipelineTransactionalHandler: (_key, handler) => handler, pipelineDelegate: () => false, assignedForNode: async () => [], participantIds: async () => [], isParticipant: async () => false, pipelineVersion: async () => ({ config: { enabled: false, assignments: { qlts: { mode: 'legacy', userIds: [] } } } }) },
        '../approval-history': approvalHistory,
        '../../asset_movement/common': common,
        '../../asset_location_scope': { getAssetLocationAccess: async (req) => ({ canReadAll: req.session.user.roles.includes('admin') || req.session.user.departmentId === 'asset-management' }) },
        '@config/lib/budget-fulfillment': { isDemandTransfer: async () => false, assertDemandItemsEditable: async () => {} },
        '@config/lib/plan-asset-allocation': { assertGeneralMovementAllowed: async () => {} },
        '@config/lib/logger': { Logger: { error() {} } },
        '@modules/md_notification/email_notification/service/email.service': { notifyByTemplate: async () => {} },
        '@modules/md_notification/email_notification/template/item-transfer': { TRANSFER_APPROVED_TEMPLATE_KEY: 'test' },
    };
    const code = ts.transpileModule(readFileSync(join(__dirname, '../modules/md_asset/item_transfer/controller/item_transfer.ts'), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 },
    }).outputText;
    new Function('require', 'exports', code)((name) => imports[name] || require(name), {});
    const call = async (action, body = {}, method = 'POST', actor = { id: 'admin', roles: ['admin'], departmentId: 'local' }, query = {}) => {
        let output;
        await routes.get(`${method} /api/transfer-request-group${action}`)({
            params: { id: 'group', lineId: 'line' }, body, query, session: { user: actor },
        }, { send(value) { output = value; } });
        return output;
    };
    return { group, assets, locations, lines, evaluations, evaluationImages, call, writes, ValidationError };
}

test('even Admin cannot create an interdepartment transfer', async () => {
    const f = fixture();
    await assert.rejects(f.call('', { transferType: 'INTER_DEPARTMENT' }), /chỉ áp dụng nội bộ/);
    assert.deepEqual(f.writes, []);
});

test('Admin can add a same-department asset to an internal draft', async () => {
    const f = fixture();
    await f.call('/:id/items', { itemIds: ['asset'] });
    assert.deepEqual(f.writes, ['add']);
});

test('an internal draft rejects foreign assets before holding them, including for Admin', async () => {
    const f = fixture(); f.assets[0].roomId = 'foreign';
    await assert.rejects(f.call('/:id/items', { itemIds: ['asset'] }), /chỉ được chọn tài sản thuộc phòng ban/);
    assert.deepEqual(f.writes, []);
});

test('an internal draft rejects a foreign destination before adding assets', async () => {
    const f = fixture(); f.group.toRoomId = 'foreign';
    await assert.rejects(f.call('/:id/items', { itemIds: ['asset'] }), /không thuộc phòng ban đích/);
    assert.deepEqual(f.writes, []);
});

test('asset management staff cannot be assigned to operate another department internal transfer', async () => {
    const f = fixture(); f.group.status = 'APPROVED';
    await assert.rejects(f.call('/:id/start-execution', { operatorUserIds: ['asset-manager'] }), /Người vận hành luân chuyển nội bộ/);
    assert.deepEqual(f.writes, []);
});

test('same-department operators can start an internal transfer', async () => {
    const f = fixture(); f.group.status = 'APPROVED';
    await f.call('/:id/start-execution', { operatorUserIds: ['local-operator'] });
    assert.deepEqual(f.writes, ['start']);
});

test('assigned employees see their pending QLTS document but unrelated employees do not', async () => {
    const f = fixture(); f.group.status = 'PENDING_QLTS'; f.group.operatorUserId = 'local-operator';
    const actor = { id: 'local-operator', departmentId: 'local', roles: ['employee'] };
    const result = await f.call('/all', {}, 'GET', actor);
    assert.equal(result.items.length, 1);
    const filtered = await f.call('/all', {}, 'GET', actor, { status: 'PENDING_QLTS', mine: 'true' });
    assert.equal(filtered.items.length, 1);
    const unrelated = await f.call('/all', {}, 'GET', { ...actor, id: 'unrelated' });
    assert.equal(unrelated.items.length, 0);
    await assert.rejects(f.call('/:id/start-execution', { operatorUserIds: ['local-operator'] }, 'POST', actor), /duyệt đầy đủ/);
});

test('an assigned employee can begin an approved handover without changing the assignment', async () => {
    const f = fixture(); f.group.status = 'APPROVED'; f.group.operatorUserId = 'local-operator';
    const actor = { id: 'local-operator', departmentId: 'local', roles: ['employee'] };
    await f.call('/:id/start-execution', { operatorUserIds: ['local-operator'] }, 'POST', actor);
    assert.deepEqual(f.writes, ['start']);
    await assert.rejects(f.call('/:id/start-execution', { operatorUserIds: ['director'] }, 'POST', actor), /không được tự đổi người/);
});

test('the assigned operator completes only after all assets are confirmed as moved', async () => {
    const f = fixture(); f.group.status = 'IN_PROGRESS'; f.group.operatorUserId = 'local-operator';
    const actor = { id: 'local-operator', departmentId: 'local', roles: ['employee'] };
    await assert.rejects(f.call('/:id/confirm-receive', { itemRequestIds: ['line'] }, 'POST', actor), /Đã chuyển cho toàn bộ/);
    f.lines[0].lineStatus = 'SENT';
    await assert.rejects(f.call('/:id/confirm-receive', { itemRequestIds: ['line'] }, 'POST', { id: 'director', departmentId: 'local', roles: ['dept_director'] }), /được phân công thực hiện/);
    await assert.rejects(f.call('/:id/confirm-receive', { itemRequestIds: ['line'] }, 'POST', actor), /đánh giá từng tài sản/);
    await f.call('/:id/lines/:lineId/evaluate', { conditionStatus: 'GOOD', usability: 'USABLE', note: 'Checked after moving' }, 'POST', actor);
    await f.call('/:id/confirm-receive', { itemRequestIds: ['line'] }, 'POST', actor);
    assert.equal(f.group.status, 'COMPLETED'); assert.equal(f.lines[0].lineStatus, 'TRANSFERRED');
});

test('per-item evaluations enforce state, scope, valid input and retain the real evaluator', async () => {
    const f = fixture(); f.group.status = 'IN_PROGRESS'; f.group.operatorUserId = 'local-operator';
    const actor = { id: 'local-operator', departmentId: 'local', roles: ['employee'] };
    await assert.rejects(f.call('/:id/lines/:lineId/evaluate', { conditionStatus: 'GOOD', usability: 'USABLE' }, 'POST', actor), /đã xác nhận Đã chuyển/);
    f.lines[0].lineStatus = 'SENT';
    await assert.rejects(f.call('/:id/lines/:lineId/evaluate', { conditionStatus: 'INVALID', usability: 'USABLE' }, 'POST', actor), /Tình trạng tài sản/);
    await assert.rejects(f.call('/:id/lines/:lineId/evaluate', { conditionStatus: 'GOOD', usability: 'USABLE' }, 'POST', { id: 'director', departmentId: 'local', roles: ['dept_director'] }), /được phân công thực hiện/);
    const result = await f.call('/:id/lines/:lineId/evaluate', { conditionStatus: 'BROKEN', usability: 'UNUSABLE', recommendation: 'REPAIR', note: 'Damaged on arrival' }, 'POST', actor);
    assert.equal(result.evaluation.evaluatedBy, actor.id);
    assert.equal(result.evaluation.contextId, f.group.id); assert.equal(result.evaluation.contextLineId, 'line');
    assert.equal(f.group.status, 'IN_PROGRESS'); assert.equal(f.assets[0].roomId, 'source', 'Evaluation must not move assets');
    await f.call('/:id/confirm-receive', { itemRequestIds: ['line'] }, 'POST', actor);
    assert.equal(f.assets[0].status, 'MAINTENANCE');
    await assert.rejects(f.call('/:id/lines/:lineId/evaluate', { conditionStatus: 'GOOD', usability: 'USABLE' }, 'POST', actor), /trước khi hoàn tất/);
});

test('evaluation photos are linked to the saved evaluation and remain visible with the latest assessment', async () => {
    const f = fixture(); f.group.status = 'IN_PROGRESS'; f.group.operatorUserId = 'local-operator'; f.lines[0].lineStatus = 'SENT';
    const actor = { id: 'local-operator', departmentId: 'local', roles: ['employee'] };
    const key = 'asset-movement/2026-11-15/11111111-1111-4111-8111-111111111111.jpg';
    const body = { conditionStatus: 'GOOD', usability: 'USABLE', attachmentKeys: [key] };
    const first = await f.call('/:id/lines/:lineId/evaluate', body, 'POST', actor);
    assert.equal(f.evaluationImages[0].evaluationId, first.evaluation.id);
    assert.equal(f.evaluationImages[0].uploadedBy, actor.id);
    await f.call('/:id/lines/:lineId/evaluate', { ...body, conditionStatus: 'FAIR', note: 'Updated inspection' }, 'POST', actor);
    const detail = await f.call('/:id', {}, 'GET', actor);
    assert.equal(detail.lines[0].transferEvaluation.conditionStatus, 'FAIR');
    assert.equal(detail.lines[0].transferEvaluation.images[0].storageKey, key);
    assert.ok(detail.lines[0].transferEvaluation.images[0].url.startsWith('https://test.invalid/'));
    await assert.rejects(f.call('/:id/lines/:lineId/evaluate', { ...body, attachmentKeys: ['../../invalid.jpg'] }, 'POST', actor), /tối đa 6 ảnh/);
    assert.equal(f.evaluations.length, 2, 'Invalid image input must not leave a partial evaluation');
});

test('the department selected in Admin settings gains global access instead of the previous department', async () => {
    const f = fixture('administration'); f.group.status = 'COMPLETED';
    const selected = { id: 'new-manager', departmentId: 'administration', roles: ['employee'] };
    const previous = { id: 'old-manager', departmentId: 'asset-management', roles: ['dept_director'] };
    assert.equal((await f.call('/all', {}, 'GET', selected)).items.length, 1);
    assert.equal((await f.call('/:id', {}, 'GET', selected)).item.id, f.group.id);
    assert.equal((await f.call('/all', {}, 'GET', previous)).items.length, 0);
    await assert.rejects(f.call('/:id', {}, 'GET', previous), /không có quyền xem/);
});

test('other departments cannot read foreign transfers even when recorded as requester or operator', async () => {
    const f = fixture(); f.group.status = 'COMPLETED';
    const actor = { id: f.group.requestedBy, departmentId: 'foreign', roles: ['dept_director'] };
    assert.equal((await f.call('/all', {}, 'GET', actor)).items.length, 0);
    await assert.rejects(f.call('/:id', {}, 'GET', actor), /không có quyền xem/);
});

test('department filters cannot broaden scope and asset management can filter across departments', async () => {
    const f = fixture(); f.group.status = 'COMPLETED';
    const local = { id: 'local-staff', departmentId: 'local', roles: ['employee'] };
    assert.equal((await f.call('/all', {}, 'GET', local)).items.length, 1);
    assert.equal((await f.call('/all', {}, 'GET', local, { departmentId: 'foreign' })).items.length, 0);
    const manager = { id: 'asset-manager', departmentId: 'asset-management', roles: ['employee'] };
    assert.equal((await f.call('/all', {}, 'GET', manager, { departmentId: 'local' })).items.length, 1);
    assert.equal((await f.call('/all', {}, 'GET', manager, { departmentId: 'foreign' })).items.length, 0);
});

test('global leadership role outside asset management cannot browse foreign transfers', async () => {
    const f = fixture(); f.group.status = 'COMPLETED';
    const actor = { id: 'board', departmentId: 'foreign', roles: ['board_of_directors'] };
    assert.equal((await f.call('/all', {}, 'GET', actor)).items.length, 0);
    await assert.rejects(f.call('/:id', {}, 'GET', actor), /không có quyền xem/);
});

test('asset management retains list and detail access after QLTS approval without exposing private drafts', async () => {
    const f = fixture();
    const manager = { id: 'asset-manager', departmentId: 'asset-management', roles: ['employee'] };
    for (const status of ['PENDING_QLTS', 'APPROVED', 'IN_PROGRESS', 'COMPLETED']) {
        f.group.status = status;
        assert.equal((await f.call('/all', {}, 'GET', manager)).items.length, 1, status);
        assert.equal((await f.call('/:id', {}, 'GET', manager)).item.id, f.group.id, status);
    }
    f.group.status = 'DRAFT';
    assert.equal((await f.call('/all', {}, 'GET', manager)).items.length, 0);
    await assert.rejects(f.call('/:id', {}, 'GET', manager), /không có quyền xem/);
});

for (const action of ['approve', 'line-decision']) {
    test(`${action} requires QLTS approval before internal handover can start`, async () => {
        const f = fixture(); f.group.status = 'PENDING'; f.lines[0].lineStatus = 'PENDING';
        await f.call(`/:id/${action}`, { approve: ['line'] });
        assert.equal(f.group.status, 'PENDING_QLTS');
        await assert.rejects(f.call('/:id/start-execution', { operatorUserIds: ['local-operator'] }), /duyệt đầy đủ/);
        assert.ok(!f.writes.includes('start'));
        await f.call('/:id/qlts-approve');
        assert.equal(f.group.status, 'APPROVED');
        await f.call('/:id/start-execution', { operatorUserIds: ['local-operator'] });
        assert.equal(f.writes.at(-1), 'start');
    });
}

test('assets already at the destination cannot be added as a transfer', async () => {
    const f = fixture(); f.assets[0].roomId = 'target';
    await assert.rejects(f.call('/:id/items', { itemIds: ['asset'] }), /đã ở điểm đến/);
    assert.deepEqual(f.writes, []);
});

test('saving a draft persists the selected operator and partial saves retain it', async () => {
    const f = fixture();
    const saved = await f.call('/:id', { operatorUserId: 'local-operator' }, 'PUT');
    assert.equal(saved.item.operatorUserId, 'local-operator');
    await f.call('/:id', { reason: 'Updated reason' }, 'PUT');
    assert.equal(f.group.operatorUserId, 'local-operator');
});

test('pending documents can save and clear a proposed operator without changing approval state', async () => {
    const f = fixture(); f.group.status = 'PENDING';
    const saved = await f.call('/:id/operator', { operatorUserId: 'local-operator' }, 'PUT');
    assert.equal(saved.item.operatorUserId, 'local-operator'); assert.equal(f.group.status, 'PENDING');
    await f.call('/:id/operator', { operatorUserId: null }, 'PUT');
    assert.equal(f.group.operatorUserId, null);
});

test('configured material management approves without changing or assigning the proposing department operator', async () => {
    const f = fixture('cntt');
    const reviewer = { id: 'cntt-head', departmentId: 'cntt', roles: ['dept_director'] };
    f.group.status = 'PENDING_QLTS'; f.group.operatorUserId = 'local-operator';
    await assert.rejects(f.call('/:id/operator', { operatorUserId: null }, 'PUT', reviewer), /được đổi người/);
    await f.call('/:id/qlts-approve', {}, 'POST', reviewer);
    assert.equal(f.group.operatorUserId, 'local-operator');
    assert.equal(f.group.status, 'APPROVED');
    await assert.rejects(f.call('/:id/start-execution', { operatorUserIds: ['local-operator'] }, 'POST', reviewer), /thuộc phòng ban của phiếu nội bộ/);
    assert.equal(f.group.operatorUserId, 'local-operator');
});

test('the department director can change the proposed operator while reviewing without approving the document', async () => {
    const f = fixture(); f.group.status = 'PENDING';
    await f.call('/:id/operator', { operatorUserId: 'local-operator' }, 'PUT', { id: 'director', departmentId: 'local', roles: ['dept_director'] });
    assert.equal(f.group.operatorUserId, 'local-operator');
    assert.equal(f.group.status, 'PENDING');
    await assert.rejects(f.call('/:id/operator', { operatorUserId: 'asset-manager' }, 'PUT', { id: 'director', departmentId: 'local', roles: ['dept_director'] }), /thuộc phòng ban/);
    await assert.rejects(f.call('/:id/operator', { operatorUserId: 'local-operator' }, 'PUT', { id: 'local-operator', departmentId: 'local', roles: ['employee'] }), /người đang duyệt/);
});

test('proposed operators must belong to the department and only the owner or Admin may change them', async () => {
    const f = fixture();
    await assert.rejects(f.call('/:id/operator', { operatorUserId: 'asset-manager' }, 'PUT'), /thuộc phòng ban/);
    await assert.rejects(f.call('/:id/operator', { operatorUserId: 'local-operator' }, 'PUT', { id: 'stranger', roles: ['employee'], departmentId: 'local' }), /Chỉ người lập phiếu/);
    f.group.status = 'IN_PROGRESS';
    await assert.rejects(f.call('/:id/operator', { operatorUserId: 'local-operator' }, 'PUT'), /trước khi phiếu được duyệt xong/);
    assert.deepEqual(f.writes, []);
});

test('handover rejects assets whose source moved outside the department after approval', async () => {
    const f = fixture(); f.group.status = 'APPROVED'; f.assets[0].roomId = 'foreign';
    await assert.rejects(f.call('/:id/start-execution', { operatorUserIds: ['local-operator'] }), /Tài sản không còn thuộc phòng ban/);
    assert.deepEqual(f.writes, []);
});

for (const action of ['start-execution', 'confirm-send', 'confirm-receive']) {
    test(`${action} rechecks a destination reassigned to another department`, async () => {
        const f = fixture(); f.group.status = action === 'start-execution' ? 'APPROVED' : 'IN_PROGRESS';
        f.locations.find((row) => row.id === 'target').departmentId = 'other';
        await assert.rejects(f.call(`/:id/${action}`, { operatorUserIds: ['local-operator'] }), /Điểm đến không còn thuộc phòng ban/);
        assert.deepEqual(f.writes, []);
    });
}
