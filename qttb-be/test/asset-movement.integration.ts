/** Runs actual controllers and Sequelize models in one transaction, always rolled back. */
import { configDotenv } from 'dotenv';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import ts from 'typescript';
import { Sequelize } from 'sequelize';
import type { Transaction } from 'sequelize';
import type { Response } from 'express';
import type { AppModels } from '../config/databases/models';
import type { MovementRequest, MovementBody } from '../modules/md_asset/asset_movement/request';
import type { IAssetAllocationOrdersAttributes } from '../modules/_default/asset_allocation_orders/model/asset_allocation_orders.model';
import type { IAssetRecallOrdersAttributes } from '../modules/_default/asset_recall_orders/model/asset_recall_orders.model';
import type { IAssetAllocationLinesAttributes } from '../modules/_default/asset_allocation_lines/model/asset_allocation_lines.model';
import type { IAssetRecallLinesAttributes } from '../modules/_default/asset_recall_lines/model/asset_recall_lines.model';
import { transactionContext } from '../config/databases/transaction-context';

configDotenv({ path: ['.env', '.env.local'], quiet: true });
const requireModule = createRequire(path.join(process.cwd(), 'package.json'));
function load<T>(file: string, imports: Record<string, unknown>): T {
    const filename = path.resolve(file);
    const transpiled = ts.transpileModule(readFileSync(file, 'utf8'), {
        fileName: filename,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, useDefineForClassFields: false, sourceMap: true, inlineSources: true },
    });
    const sourceMap = Buffer.from(transpiled.sourceMapText || '').toString('base64');
    const code = `${transpiled.outputText}\n//# sourceMappingURL=data:application/json;base64,${sourceMap}`;
    const Module = requireModule('module') as any;
    const loaded = new Module.Module(filename, module);
    loaded.filename = filename;
    loaded.paths = Module.Module._nodeModulePaths(path.dirname(filename));
    loaded.require = (name: string) => name in imports ? imports[name] : requireModule(name);
    loaded._compile(code, filename);
    return loaded.exports as T;
}
type Handler = (req: MovementRequest, res: Response) => Promise<unknown>;
interface Payload<O, L> { item: O & { lines: L[] } }
async function main() {
    const db = new Sequelize(process.env.PG_DATABASE || '', process.env.PG_USER || '', process.env.PG_PASSWORD || '', { host: process.env.PG_HOST, port: Number(process.env.PG_PORT) || 5432, dialect: 'postgres', logging: false });
    const outer = await db.transaction();
    try {
        await transactionContext.run(outer, async () => {
            const routes = new Map<string, Handler>();
            const register = (verb: string) => (url: string, ...handlers: unknown[]) => { routes.set(`${verb} ${url}`, handlers[handlers.length - 1] as Handler) };
            const fake = { model: {} as AppModels, database: { main: { sequelize: db } }, env: { FRONTEND_URL: 'https://example.invalid' }, upload: { middlewareSave: () => [] }, permissions: { add: () => undefined, check: () => null }, wrap: (handler: Handler) => handler, get: register('GET'), post: register('POST'), put: register('PUT'), delete: register('DELETE') };
            const errors = load<typeof import('../config/lib/errors')>('config/lib/errors.ts', {});
            const base = load<typeof import('../config/databases/bkcoretech_model')>('config/databases/bkcoretech_model.ts', { '@config/app': { Application: { instance: fake } }, './transaction-context': { transactionContext } });
            const registry = readFileSync('config/databases/models.ts', 'utf8');
            for (const match of registry.matchAll(/import \{ (\w+) \} from "(@modules\/[^"]+)"/g)) {
                const [, name, source] = match;
                Object.defineProperty(fake.model, name, { get: () => {
                    const cached = load<Record<string, unknown>>(source.replace('@modules/', 'modules/') + '.ts', { '@config/databases': base });
                    Object.defineProperty(fake.model, name, { value: cached[name], configurable: true });
                    return cached[name];
                }, configurable: true });
            }
            const storage = { Storage: { presignedUrls: async (keys: string[]) => Object.fromEntries(keys.map((key) => [key, `https://example.invalid/${key}`])) } };
            const common = load<typeof import('../modules/md_asset/asset_movement/common')>('modules/md_asset/asset_movement/common.ts', { '@config/app': { app: fake }, '@config/lib/errors': errors, '@config/lib/storage': storage });
            const validation = load<typeof import('../modules/md_asset/asset_movement/receive-validation')>('modules/md_asset/asset_movement/receive-validation.ts', { '../../../config/lib/errors': errors });
            const transactionModule = load<typeof import('../modules/md_asset/asset_movement/transaction')>('modules/md_asset/asset_movement/transaction.ts', { '@config/app': { app: fake }, '@config/databases/transaction-context': { transactionContext } });
            const components = load<typeof import('../modules/md_asset/asset_movement/components')>('modules/md_asset/asset_movement/components.ts', { '@config/app': { app: fake }, '@config/databases/transaction-context': { transactionContext }, '@config/lib/errors': errors, './common': common });
            const assetLock = load<typeof import('../config/lib/asset-lock')>('config/lib/asset-lock.ts', { '@config/app': { app: fake }, '@config/databases/transaction-context': { transactionContext }, '@config/lib/errors': errors });
            const startTransaction = db.transaction.bind(db);
            Object.defineProperty(db, 'transaction', { value: (work: (transaction: Transaction) => Promise<unknown>) => startTransaction({ transaction: outer }, work), configurable: true });
            const pipelineCatalog = load<typeof import('../modules/md_asset/asset_pipeline/catalog')>('modules/md_asset/asset_pipeline/catalog.ts', {});
            const pipelineService = load('modules/md_asset/asset_pipeline/service.ts', { '@config/app': { app: fake }, '@config/lib/errors': errors, '@config/databases/transaction-context': { transactionContext }, './catalog': pipelineCatalog });
            const imports = { '../../asset_pipeline/service': pipelineService, '@config/app': { app: fake }, '@config/lib/errors': errors, '@config/lib/asset-lock': assetLock, '../../asset_movement/common': common, '../../asset_movement/components': components, '@modules/md_asset/asset_movement/components': components, '../../asset_movement/receive-validation': validation, '../../asset_movement/transaction': transactionModule, '@config/databases/transaction-context': { transactionContext }, '../../asset_location_scope': { getAssetLocationAccess: async () => ({ canReadAll: false }) } };
            load('modules/md_asset/asset_allocation/controller/asset_allocation.ts', imports);
            load('modules/md_asset/asset_recall/controller/asset_recall.ts', imports);
            const approvalHistory = load<typeof import('../modules/md_asset/item_transfer/approval-history')>('modules/md_asset/item_transfer/approval-history.ts', {});
            const transferImports = { ...imports,
                '../approval-history': approvalHistory,
                '@config/lib/logger': { Logger: { error: () => undefined } },
                '@modules/md_notification/email_notification/service/email.service': { notifyByTemplate: async () => undefined },
                '@modules/md_notification/email_notification/template/item-transfer': { TRANSFER_APPROVED_TEMPLATE_KEY: 'test' },
                '@config/lib/budget-fulfillment': { assertDemandItemsEditable: async () => undefined, isDemandTransfer: async () => false },
                '@config/lib/plan-asset-allocation': { assertGeneralMovementAllowed: async () => undefined },
                '../../asset_pipeline/catalog': pipelineCatalog,
            };
            load('modules/md_asset/item_transfer/controller/item_transfer.ts', transferImports);
            load('modules/md_asset/asset_transfer_request/controller/asset_transfer_request.ts', transferImports);
            const approvalTemplateModel = fake.model.transferApprovalTemplates.model;
            const transferApprovalModel = fake.model.transferRequestApprovals.model;
            assert.equal(approvalTemplateModel.tableName, 'transfer_approval_templates');
            assert.ok(approvalTemplateModel.rawAttributes.name);
            assert.equal(transferApprovalModel.tableName, 'transfer_request_approvals');
            assert.ok(transferApprovalModel.rawAttributes.approverUserId);
            console.log('PASS INT-MODEL-01: transfer approval models initialize with required schema fields');
            const completedAt = new Date('2026-01-02T03:04:05.000Z');
            const approvedHistory = approvalHistory.transferApprovalHistory(
                { id: 'history-approved', transferType: 'INTRA_DEPARTMENT', departmentId: 'dept-a', status: 'COMPLETED', approvedBy: 'user-a', approvedAt: completedAt },
                [{ id: 'approval-1', orderNo: 1, departmentId: 'dept-a', approverUserId: 'user-a' }],
                [{ lineStatus: 'APPROVED', approvedBy: 'user-a', approvedAt: completedAt }, { lineStatus: 'REJECTED', rejectedBy: 'user-a', rejectedAt: completedAt }],
                { 'user-a': { firstName: 'An', lastName: 'Nguyen' } },
                { departmentId: 'dept-qlvt', departmentName: 'QLVT', approverIds: ['user-a'] },
            );
            assert.equal(approvedHistory[0].status, 'APPROVED');
            assert.equal(approvedHistory[0].decidedByName, 'An Nguyen');
            assert.equal(approvedHistory[1].status, 'APPROVED');
            const rejectedHistory = approvalHistory.transferApprovalHistory(
                { id: 'history-rejected', transferType: 'INTRA_DEPARTMENT', departmentId: 'dept-a', status: 'REJECTED' },
                [{ id: 'approval-2', orderNo: 2, departmentId: 'dept-a', approverUserId: 'missing-user' }],
                [{ lineStatus: 'REJECTED', rejectedBy: 'user-b', rejectedAt: completedAt }],
                { 'user-b': { username: 'reviewer' } },
                { approverIds: [] },
            );
            assert.equal(rejectedHistory[0].status, 'REJECTED');
            assert.equal(rejectedHistory[0].decidedByName, 'reviewer');
            assert.equal(rejectedHistory[1].status, 'SKIPPED');
            const pendingHistory = approvalHistory.transferApprovalHistory(
                { id: 'history-pending', transferType: 'INTRA_DEPARTMENT', departmentId: 'dept-a', status: 'PENDING_QLTS' },
                [{ id: 'approval-3', orderNo: 1, departmentId: 'dept-a', approverUserId: 'user-a', status: 'PENDING' }],
                [{ lineStatus: 'PENDING' }],
                {},
                { approverIds: [] },
            );
            assert.equal(pendingHistory[0].status, 'PENDING');
            assert.equal(pendingHistory[1].status, 'PENDING');
            assert.equal(approvalHistory.transferApprovalHistory(
                { id: 'history-draft', transferType: 'INTRA_DEPARTMENT', departmentId: 'dept-a', status: 'DRAFT' },
                [], [], {}, { approverIds: [] },
            ).length, 0);
            console.log('PASS INT-HISTORY-01: approval history covers mixed, rejected, pending, missing-user and draft decisions');
            const qlvt = await common.getAssetDepartment();
            const rooms = await fake.model.rooms.getAll({ status: 'ACTIVE' });
            const room = rooms.find((row) => row.departmentId && row.departmentId !== qlvt.id);
            assert.ok(room?.departmentId, 'Need an active room in another department');
            const product = await fake.model.products.get();
            const facility = await fake.model.facilities.get();
            const directorRole = await fake.model.roles.get({ roleKey: 'dept_director' });
            assert.ok(product && facility && directorRole);
            const suffix = randomUUID().slice(0, 8);
            const user = await fake.model.users.create({ username: `movement-${suffix}`, email: `movement-${suffix}@example.invalid`, password: 'unused-test-fixture', departmentId: room.departmentId, roleId: directorRole.id, active: true });
            const manager = await fake.model.users.create({ username: `manager-${suffix}`, email: `manager-${suffix}@example.invalid`, password: 'unused-test-fixture', departmentId: qlvt.id, roleId: directorRole.id, active: true });
            async function configure(key: import('../modules/md_asset/asset_pipeline/catalog').PipelineKey, config: import('../modules/md_asset/asset_pipeline/catalog').PipelineConfig) {
                await db.query('INSERT INTO asset_pipeline_versions(workflow, version, config, created_by) SELECT :key, COALESCE(MAX(version),0)+1, CAST(:config AS jsonb), :actor FROM asset_pipeline_versions WHERE workflow = :key', { replacements: { key, config: JSON.stringify(config), actor: user.id }, transaction: outer });
            }
            for (const key of ['request', 'transfer', 'allocation', 'recall'] as const) await configure(key, pipelineCatalog.defaultConfig(key));
            const warehouse = await fake.model.warehouses.create({ name: 'Integration warehouse', code: `INT-${suffix}`, departmentId: qlvt.id, facilityId: facility.id, warehouseType: 'BASE', isDefaultBase: false, status: 'ACTIVE' });
            const assets = await Promise.all([0, 1].map((index) => fake.model.items.create({ productId: product.id, barcode: `INT-${suffix}-${index}`, warehouseId: warehouse.id, status: 'IN_STOCK' })));
            let actor = { id: user.id, departmentId: room.departmentId, roles: ['employee'] };
            async function call<T>(key: string, params: Record<string, string> = {}, body: MovementBody = {}): Promise<T> {
                const handler = routes.get(key); assert.ok(handler, key);
                let output: unknown;
                const [method, route] = key.split(' ');
                await handler({ method, route: { path: route }, params, body, query: {}, session: { user: actor } } as unknown as MovementRequest, { send: (value: unknown) => { output = value } } as unknown as Response);
                return output as T;
            }
            type Allocation = Payload<IAssetAllocationOrdersAttributes, IAssetAllocationLinesAttributes>;
            type Recall = Payload<IAssetRecallOrdersAttributes, IAssetRecallLinesAttributes>;
            const created = await call<Allocation>('POST /api/asset-allocation', {}, { fromWarehouseId: warehouse.id, toRoomId: room.id, reason: 'Integration allocation', lines: assets.map((asset) => ({ itemId: asset.id })) });
            const id = created.item.id;
            await call('POST /api/asset-allocation/:id/submit', { id });
            await assert.rejects(() => call('POST /api/asset-allocation/:id/submit', { id }), errors.ValidationError);
            console.log('PASS: allocation cannot be submitted twice');
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receiver-head-approve', { id }), errors.ForbiddenError);
            actor = { ...actor, roles: ['dept_director'] };
            await call('POST /api/asset-allocation/:id/receiver-head-approve', { id });
            actor = { id: manager.id, departmentId: qlvt.id, roles: ['dept_director'] };
            for (const line of created.item.lines) await call('POST /api/asset-allocation/:id/lines/:lineId/assess', { id, lineId: line.id }, { conditionStatus: 'GOOD', usability: 'USABLE', recommendation: 'KEEP' });
            await call('POST /api/asset-allocation/:id/qlvt-head-approve', { id });
            await call('POST /api/asset-allocation/:id/export', { id });
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            const [accepted, rejected] = created.item.lines;
            const beforeInvalidReceiptAttempts = (await fake.model.itemEvaluations.getAll({ contextId: id })).length;
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, { decisions: [] }), errors.ValidationError);
            console.log('PASS INT-ALLOC-01: receipt rejects an empty decision batch');
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, {
                decisions: [{ lineId: randomUUID(), accepted: true, conditionStatus: 'GOOD', usability: 'USABLE' }],
            }), errors.ValidationError);
            console.log('PASS INT-ALLOC-02: receipt rejects a line that does not belong to the allocation');
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, {
                decisions: [accepted, accepted].map((line) => ({ lineId: line.id, accepted: true, conditionStatus: 'GOOD', usability: 'USABLE' })),
            }), errors.ValidationError);
            console.log('PASS INT-ALLOC-03: receipt rejects a duplicate line in one batch');
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, {
                decisions: [{ lineId: rejected.id, accepted: false, rejectReason: 'Không nhận tài sản' }],
            }), errors.ValidationError);
            console.log('PASS INT-ALLOC-04: receipt rejection requires condition evidence');
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, {
                decisions: [{ lineId: rejected.id, accepted: false, rejectReason: 'Không nhận tài sản', attachmentKeys: ['  '] }],
            }), errors.ValidationError);
            console.log('PASS INT-ALLOC-05: receipt rejects a blank evidence key');
            assert.equal((await fake.model.itemEvaluations.getAll({ contextId: id })).length, beforeInvalidReceiptAttempts, 'Invalid receipt attempts must not create evaluations');
            assert.equal((await fake.model.assetAllocationLines.get({ id: accepted.id }))?.lineStatus, 'IN_TRANSIT', 'Invalid receipt attempts must not change line state');
            console.log('PASS INT-ALLOC-06: invalid receipt batches leave database state unchanged');
            const beforeInvalidBatch = (await fake.model.itemEvaluations.getAll({ contextId: id })).length;
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, { decisions: [{ lineId: accepted.id, accepted: true, conditionStatus: 'GOOD', usability: 'USABLE' }, { lineId: rejected.id, accepted: true, conditionStatus: 'INVALID', usability: 'USABLE' }] }), errors.ValidationError);
            assert.equal((await fake.model.itemEvaluations.getAll({ contextId: id })).length, beforeInvalidBatch, 'Failed batch must roll back evaluations');
            assert.equal((await fake.model.assetAllocationLines.get({ id: accepted.id }))?.lineStatus, 'IN_TRANSIT', 'Failed batch must roll back line changes');
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, { decisions: [{ lineId: rejected.id, accepted: false, rejectReason: 'Broken' }] }), errors.ValidationError);
            assert.equal((await fake.model.items.get({ id: assets[1].id }))?.status, 'IN_TRANSIT');
            await call('POST /api/asset-allocation/:id/receive', { id }, { decisions: [{ lineId: accepted.id, accepted: true, conditionStatus: 'GOOD', usability: 'USABLE' }, { lineId: rejected.id, accepted: false, conditionStatus: 'BROKEN', usability: 'UNUSABLE', rejectReason: 'Broken on arrival', attachmentKeys: ['asset-movement/integration.jpg'] }] });
            await assert.rejects(() => call('POST /api/asset-allocation/:id/complete', { id }), errors.ValidationError);
            assert.equal((await fake.model.items.get({ id: assets[1].id }))?.status, 'IN_TRANSIT', 'Reject must not silently restock');
            actor = { id: manager.id, departmentId: qlvt.id, roles: ['dept_director'] };
            await call('POST /api/asset-allocation/:id/confirm-return', { id }, { lineId: rejected.id, conditionStatus: 'BROKEN', usability: 'UNUSABLE', recommendation: 'RETIRE' });
            assert.equal((await fake.model.items.get({ id: assets[1].id }))?.status, 'DEFECTIVE');
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            const completed = await call<Allocation>('POST /api/asset-allocation/:id/complete', { id });
            assert.equal(completed.item.status, 'PARTIAL_COMPLETED');
            assert.equal((await fake.model.items.get({ id: assets[0].id }))?.roomId, room.id);
            const evaluationCountAfterCompletion = (await fake.model.itemEvaluations.getAll({ contextId: id })).length;
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receive', { id }, { decisions: [{ lineId: accepted.id, accepted: true, conditionStatus: 'GOOD', usability: 'USABLE' }] }), errors.ValidationError);
            assert.equal((await fake.model.itemEvaluations.getAll({ contextId: id })).length, evaluationCountAfterCompletion, 'A replayed receipt must not create another evaluation');
            console.log('PASS: completed allocation receipt cannot be replayed');
            await assert.rejects(() => call('POST /api/asset-allocation/:id/complete', { id }), errors.ValidationError);

            // ---- Cáº¥p phÃ¡t: trÆ°á»Ÿng phÃ²ng nháº­n quyáº¿t Ä‘á»‹nh NHáº¬N / KHÃ”NG NHáº¬N tá»«ng tÃ i sáº£n ----
            const decisionItems = await Promise.all([0, 1].map((index) => fake.model.items.create({ productId: product.id, barcode: `DEC-${suffix}-${index}`, warehouseId: warehouse.id, status: 'IN_STOCK' })));
            actor = { id: user.id, departmentId: room.departmentId, roles: ['employee'] };
            const decisionOrder = await call<Allocation>('POST /api/asset-allocation', {}, { fromWarehouseId: warehouse.id, toRoomId: room.id, reason: 'Head decision integration', lines: decisionItems.map((asset) => ({ itemId: asset.id })) });
            await call('POST /api/asset-allocation/:id/submit', { id: decisionOrder.item.id });
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            await assert.rejects(() => call('POST /api/asset-allocation/:id/receiver-head-decision', { id: decisionOrder.item.id }, {
                reject: [{ lineId: decisionOrder.item.lines[1].id, reason: 'Thiáº¿u phá»¥ kiá»‡n' }],
            } as unknown as MovementBody), errors.ValidationError);
            await call('POST /api/asset-allocation/:id/receiver-head-decision', { id: decisionOrder.item.id }, {
                approve: [decisionOrder.item.lines[0].id],
                reject: [{ lineId: decisionOrder.item.lines[1].id, reason: 'Thiáº¿u phá»¥ kiá»‡n', attachmentKeys: ['asset-movement/2026-01-01/11111111-1111-4111-8111-111111111111.jpg'] }],
            } as unknown as MovementBody);
            assert.equal((await fake.model.assetAllocationLines.get({ id: decisionOrder.item.lines[0].id }))?.lineStatus, 'HEAD_ACCEPTED');
            assert.equal((await fake.model.assetAllocationLines.get({ id: decisionOrder.item.lines[1].id }))?.lineStatus, 'REJECTED');
            assert.equal((await fake.model.itemEvaluations.getAll({ contextType: 'ALLOCATION_HEAD_REJECT', contextId: decisionOrder.item.id })).length, 1);
            assert.equal((await fake.model.assetAllocationOrders.get({ id: decisionOrder.item.id }))?.status, 'PENDING_QLVT_ASSESSMENT');
            console.log('PASS: allocation receiver-head per-line accept/decline requires reason + evidence');

            // ---- Cáº¥p phÃ¡t: trÆ°á»Ÿng phÃ²ng nháº­n KHÃ”NG NHáº¬N Táº¤T Cáº¢ â†’ phiáº¿u Ä‘Ã³ng ----
            const rejectItems = await Promise.all([0, 1].map((index) => fake.model.items.create({ productId: product.id, barcode: `REJALL-${suffix}-${index}`, warehouseId: warehouse.id, status: 'IN_STOCK' })));
            actor = { id: user.id, departmentId: room.departmentId, roles: ['employee'] };
            const rejectOrder = await call<Allocation>('POST /api/asset-allocation', {}, { fromWarehouseId: warehouse.id, toRoomId: room.id, reason: 'Head reject-all integration', lines: rejectItems.map((asset) => ({ itemId: asset.id })) });
            await call('POST /api/asset-allocation/:id/submit', { id: rejectOrder.item.id });
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            await call('POST /api/asset-allocation/:id/receiver-head-reject', { id: rejectOrder.item.id }, { reason: 'KhÃ´ng cÃ³ nhu cáº§u', attachmentKeys: ['asset-movement/2026-01-01/22222222-2222-4222-8222-222222222222.jpg'] } as unknown as MovementBody);
            assert.equal((await fake.model.assetAllocationOrders.get({ id: rejectOrder.item.id }))?.status, 'REJECTED');
            assert.equal((await fake.model.assetAllocationLines.getAll({ orderId: rejectOrder.item.id })).every((line) => line.lineStatus === 'REJECTED'), true);
            assert.equal((await fake.model.itemEvaluations.getAll({ contextType: 'ALLOCATION_HEAD_REJECT', contextId: rejectOrder.item.id })).length, 2);
            console.log('PASS: allocation receiver-head reject-all requires reason + evidence');

            actor = { id: manager.id, departmentId: qlvt.id, roles: ['dept_director'] };
            const recall = await call<Recall>('POST /api/asset-recall', {}, { departmentId: room.departmentId, toWarehouseId: warehouse.id, fromRoomId: room.id, reason: 'Integration recall', lines: [{ itemId: assets[0].id }] });
            const recallId = recall.item.id;
            await call('POST /api/asset-recall/:id/submit', { id: recallId });
            await call('POST /api/asset-recall/:id/qlvt-head-approve', { id: recallId });
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            await call('POST /api/asset-recall/:id/lines/:lineId/holder-assess', { id: recallId, lineId: recall.item.lines[0].id }, { conditionStatus: 'GOOD', usability: 'USABLE', attachmentKeys: ['asset-movement/holder.jpg'] });
            await call('POST /api/asset-recall/:id/holder-head-accept', { id: recallId });
            actor = { id: manager.id, departmentId: qlvt.id, roles: ['dept_director'] };
            await assert.rejects(() => call('POST /api/asset-recall/:id/confirm-receipt', { id: recallId }), errors.ValidationError);
            await assert.rejects(() => call('POST /api/asset-recall/:id/lines/:lineId/recheck', { id: recallId, lineId: recall.item.lines[0].id }, {
                conditionStatus: 'POOR', usability: 'PARTIALLY_USABLE', recommendation: 'REPAIR', finalStatus: 'UNKNOWN',
            }), errors.ValidationError);
            assert.equal((await fake.model.assetRecallLines.get({ id: recall.item.lines[0].id }))?.lineStatus, 'HOLDER_ACCEPTED');
            console.log('PASS INT-RECALL-01: warehouse recheck rejects an unsupported final asset status');
            await call('POST /api/asset-recall/:id/lines/:lineId/recheck', { id: recallId, lineId: recall.item.lines[0].id }, { conditionStatus: 'POOR', usability: 'PARTIALLY_USABLE', recommendation: 'REPAIR' });
            const finished = await call<Recall>('POST /api/asset-recall/:id/confirm-receipt', { id: recallId });
            assert.equal(finished.item.status, 'COMPLETED');
            assert.equal(finished.item.lines[0].discrepancy, true);
            const asset = await fake.model.items.get({ id: assets[0].id });
            assert.equal(asset?.warehouseId, warehouse.id);
            assert.equal(asset?.roomId, null);
            assert.equal(asset?.status, 'MAINTENANCE');
            const evaluations = await fake.model.itemEvaluations.getAll({ contextId: recallId });
            assert.equal(evaluations.length, 2, 'Both holder and warehouse evaluations must remain');
            await assert.rejects(() => call('POST /api/asset-recall/:id/confirm-receipt', { id: recallId }), errors.ValidationError);
            assert.equal((await fake.model.items.get({ id: assets[0].id }))?.warehouseId, warehouse.id, 'Replaying receipt must not move the asset again');
            console.log('PASS: completed recall receipt cannot be replayed');
            console.log('PASS: allocation approvals, permissions, reject evidence, physical return, partial completion, duplicate prevention, recall, receipt, discrepancy and both assessments');
            const requestConfig = pipelineCatalog.defaultConfig('request'); requestConfig.enabled = true;
            requestConfig.assignments.review = { mode: 'users', userIds: [user.id] };
            await configure('request', requestConfig);
            const transferConfig = pipelineCatalog.defaultConfig('transfer'); transferConfig.enabled = true;
            for (const node of pipelineCatalog.PIPELINES.transfer.nodes) transferConfig.assignments[node.id] = { mode: 'users', userIds: [user.id] };
            await configure('transfer', transferConfig);
            const destination = await fake.model.warehouses.create({ name: 'Pipeline destination', code: `PIPE-${suffix}`, departmentId: room.departmentId, facilityId: facility.id, warehouseType: 'DEPARTMENT', isDefaultBase: false, status: 'ACTIVE' });
            const sourceAsset = await fake.model.items.create({ productId: product.id, barcode: `PIPE-${suffix}`, warehouseId: warehouse.id, status: 'IN_STOCK' });
            const handoverDate = new Date(Date.now() + 7 * 3600_000 + 7 * 86400_000).toISOString().slice(0, 10);
            const deadlineDate = new Date(Date.now() + 7 * 3600_000 + 10 * 86400_000).toISOString().slice(0, 10);
            actor = { id: user.id, departmentId: room.departmentId, roles: ['employee'] };
            const request = await call<{ item: { id: string } }>('POST /api/asset-transfer-request', {}, { reason: 'Pipeline integration', requestedItems: [{ assetName: 'Fixture asset', specification: 'Fixture specification', quantity: 1 }] } as unknown as MovementBody);
            const demandModel = fake.model.assetTransferRequests as any;
            const listedRequest = await demandModel.listEnriched({ id: request.item.id }, { transaction: outer });
            assert.equal(listedRequest[0]?.id, request.item.id);
            assert.equal((await demandModel.detailEnriched(request.item.id, { transaction: outer }))?.id, request.item.id);
            const availableItems = await demandModel.availableItems({ transaction: outer });
            assert.ok(availableItems.some((item: any) => item.id === sourceAsset.id));
            console.log('PASS INT-DEMAND-01: request model lists details and currently available warehouse assets');
            actor = { id: manager.id, departmentId: qlvt.id, roles: ['admin'] };
            await assert.rejects(() => call('POST /api/asset-transfer-request/:id/propose', { id: request.item.id }, { lines: [{ itemId: sourceAsset.id, needIndex: 0 }], plannedHandoverDate: handoverDate } as unknown as MovementBody), errors.ForbiddenError);
            console.log('PASS: unassigned Admin cannot propose assets on a demand request');
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            const proposed = await call<{ item: { version: number } }>('POST /api/asset-transfer-request/:id/propose', { id: request.item.id }, { lines: [{ itemId: sourceAsset.id, needIndex: 0 }], plannedHandoverDate: handoverDate, responseDeadline: deadlineDate } as unknown as MovementBody);
            await call('POST /api/asset-transfer-request/:id/respond', { id: request.item.id }, { agree: true, version: proposed.item.version } as unknown as MovementBody);
            actor = { id: manager.id, departmentId: qlvt.id, roles: ['admin'] };
            const allocated = await call<{ item: { groupIds: string[]; groups: number; lines: number } }>('POST /api/asset-transfer-request/:id/create-allocations', { id: request.item.id }, { warehouseId: warehouse.id } as unknown as MovementBody);
            assert.equal(allocated.item.groups, 1);
            assert.equal(allocated.item.lines, 1);
            const groupId = allocated.item.groupIds[0];
            const allocatedGroup = await fake.model.transferRequestGroups.get({ id: groupId });
            assert.equal(allocatedGroup?.status, 'READY_TO_EXPORT');
            assert.equal(allocatedGroup?.assetTransferRequestId, request.item.id);
            const demandLines = await fake.model.itemRequests.getAll({ requestGroupId: groupId });
            assert.equal(demandLines.length, 1);
            assert.equal(demandLines[0].itemId, sourceAsset.id);
            assert.equal(demandLines[0].lineStatus, 'PENDING');
            assert.equal((await fake.model.assetTransferRequests.get({ id: request.item.id }))?.status, 'IN_PROGRESS');
            const requestProgress = await demandModel.requestProgress(request.item.id, { transaction: outer });
            assert.ok(Array.isArray(requestProgress));
            const transferGroupModel = fake.model.transferRequestGroups as any;
            assert.equal((await transferGroupModel.enrichGroupFn(groupId, { transaction: outer }))?.id, groupId);
            assert.ok(Array.isArray(await transferGroupModel.suggestUsersFn('dept_director', room.departmentId, { transaction: outer })));
            assert.ok(Array.isArray(await transferGroupModel.transferHistoryFn(sourceAsset.id, { transaction: outer })));
            console.log('PASS INT-MODEL-02: request progress, enriched transfer, approver suggestions and asset history use database functions');
            console.log('PASS: assigned demand proposal, head agreement, warehouse allocation, assigned employee approval, and denying unassigned Admin; all fixture data rolled back');

            // ---- LuÃ¢n chuyá»ƒn ná»™i bá»™: trÆ°á»Ÿng phÃ²ng nháº­n/khÃ´ng nháº­n tá»«ng tÃ i sáº£n + ngÆ°á»i váº­n hÃ nh khÃ´ng nháº­n ----
            const rejectAssetA = await fake.model.items.create({ productId: product.id, barcode: `REJ-A-${suffix}`, roomId: room.id, status: 'IN_STOCK' });
            const rejectAssetB = await fake.model.items.create({ productId: product.id, barcode: `REJ-B-${suffix}`, roomId: room.id, status: 'IN_STOCK' });
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            const rejectGroup = await call<{ item: { id: string } }>('POST /api/transfer-request-group', {}, { transferType: 'INTRA_DEPARTMENT' } as unknown as MovementBody);
            const rejectGroupId = rejectGroup.item.id;
            await call('PUT /api/transfer-request-group/:id', { id: rejectGroupId }, { reason: 'Reject integration', transferType: 'INTRA_DEPARTMENT', departmentId: room.departmentId, fromRoomId: room.id, toWarehouseId: destination.id } as unknown as MovementBody);
            await call('POST /api/transfer-request-group/:id/items', { id: rejectGroupId }, { itemIds: [rejectAssetA.id, rejectAssetB.id] } as unknown as MovementBody);
            await call('POST /api/transfer-request-group/:id/submit', { id: rejectGroupId }, {});
            const rejectLines = await fake.model.itemRequests.getAll({ requestGroupId: rejectGroupId });
            assert.equal(rejectLines.length, 2);
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            await assert.rejects(() => call('POST /api/transfer-request-group/:id/line-decision', { id: rejectGroupId }, {
                reject: [{ itemRequestId: rejectLines[1].id, reason: 'TÃ i sáº£n tráº§y xÆ°á»›c' }],
            } as unknown as MovementBody), errors.ValidationError);
            await call('POST /api/transfer-request-group/:id/line-decision', { id: rejectGroupId }, {
                approve: [rejectLines[0].id],
                reject: [{ itemRequestId: rejectLines[1].id, reason: 'TÃ i sáº£n tráº§y xÆ°á»›c', attachmentKeys: ['asset-movement/2026-01-01/33333333-3333-4333-8333-333333333333.jpg'] }],
            } as unknown as MovementBody);
            assert.equal((await fake.model.itemRequests.get({ id: rejectLines[0].id }))?.lineStatus, 'APPROVED');
            assert.equal((await fake.model.itemRequests.get({ id: rejectLines[1].id }))?.lineStatus, 'REJECTED');
            assert.equal((await fake.model.itemEvaluations.getAll({ contextType: 'TRANSFER_HEAD_REJECT', contextId: rejectGroupId })).length, 1);
            assert.equal((await fake.model.transferRequestGroups.get({ id: rejectGroupId }))?.status, 'PENDING_QLTS');
            await call('POST /api/transfer-request-group/:id/qlts-approve', { id: rejectGroupId });
            await call('POST /api/transfer-request-group/:id/start-execution', { id: rejectGroupId }, {});
            await fake.model.documents.create({ title: 'Reject handover', fileName: 'reject.pdf', filePath: 'test-only/reject.pdf', moduleType: 'ITEM_TRANSFER_HANDOVER', referenceId: rejectGroupId });
            await call('POST /api/transfer-request-group/:id/confirm-send', { id: rejectGroupId }, { itemRequestIds: [rejectLines[0].id] } as unknown as MovementBody);
            await call('POST /api/transfer-request-group/:id/lines/:lineId/reject', { id: rejectGroupId, lineId: rejectLines[0].id }, {
                reason: 'Thá»±c táº¿ há»ng, khÃ´ng Ä‘Ãºng mÃ´ táº£',
                attachmentKeys: ['asset-movement/2026-01-01/44444444-4444-4444-8444-444444444444.jpg'],
                conditionStatus: 'BROKEN', usability: 'UNUSABLE', recommendation: 'RETIRE',
            } as unknown as MovementBody);
            assert.equal((await fake.model.itemRequests.get({ id: rejectLines[0].id }))?.lineStatus, 'REJECTED');
            const returnedItem = await fake.model.items.get({ id: rejectAssetA.id });
            assert.equal(returnedItem?.roomId, null);
            assert.ok(returnedItem?.warehouseId, 'Rejected asset must return to a warehouse');
            assert.equal((await fake.model.itemEvaluations.getAll({ contextType: 'TRANSFER_OPERATOR_REJECT', contextId: rejectGroupId })).length, 1);
            assert.equal((await fake.model.transferRequestGroups.get({ id: rejectGroupId }))?.status, 'COMPLETED');
            console.log('PASS: internal transfer head per-line decision + operator decline returning asset to warehouse');

            // Draft item removal exercises the atomic line-delete model function and confirms stock stays at source.
            const removableAsset = await fake.model.items.create({ productId: product.id, barcode: `REMOVE-${suffix}`, roomId: room.id, status: 'IN_STOCK' });
            actor = { id: user.id, departmentId: room.departmentId, roles: ['dept_director'] };
            const removableDraft = await call<{ item: { id: string } }>('POST /api/transfer-request-group', {}, { transferType: 'INTRA_DEPARTMENT' } as unknown as MovementBody);
            await call('PUT /api/transfer-request-group/:id', { id: removableDraft.item.id }, { reason: 'Remove draft line', transferType: 'INTRA_DEPARTMENT', departmentId: room.departmentId, fromRoomId: room.id, toWarehouseId: destination.id } as unknown as MovementBody);
            await call('POST /api/transfer-request-group/:id/items', { id: removableDraft.item.id }, { itemIds: [removableAsset.id] } as unknown as MovementBody);
            const removed = await call<{ removed: number }>('DELETE /api/transfer-request-group/:id/items', { id: removableDraft.item.id }, { itemIds: [removableAsset.id] } as unknown as MovementBody);
            assert.equal(removed.removed, 1);
            assert.equal((await fake.model.itemRequests.getAll({ requestGroupId: removableDraft.item.id })).length, 0);
            assert.equal((await fake.model.items.get({ id: removableAsset.id }))?.roomId, room.id);
            console.log('PASS INT-TRANSFER-01: removing a draft line releases it without moving the asset');
        });
    } finally { await outer.rollback(); await db.close() }
}
main().catch((error: unknown) => { console.error(error instanceof Error ? (error.stack || error.message) : error); process.exitCode = 1 });

