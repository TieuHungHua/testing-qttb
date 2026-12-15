const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./helpers/load-ts.cjs');

const roundId = '11111111-1111-4111-8111-111111111111';
const prfId = '22222222-2222-4222-8222-222222222222';
const anotherPrfId = '33333333-3333-4333-8333-333333333333';

function fixture(rows = []) {
    const queries = [];
    const QueryTypes = { SELECT: 'SELECT' };
    const connection = {
        async query(_sql, options) {
            queries.push(options);
            return rows;
        },
    };
    const { readPrfWorkflowPeople } = load('modules/md_procurement/purchase_request_form/workflow-people.ts', {
        '@config/app': { app: { model: { purchaseRequestForms: { connection } } } },
        sequelize: { QueryTypes },
    });
    return { queries, readPrfWorkflowPeople };
}

test('bỏ qua truy vấn khi không có đợt thu thập hoặc phiếu mua sắm', async () => {
    const { queries, readPrfWorkflowPeople } = fixture();
    assert.deepEqual(await readPrfWorkflowPeople([], []), new Map());
    assert.equal(queries.length, 0);
});

test('đọc nhiều đợt và phiếu trong cùng một truy vấn có tham số', async () => {
    const { queries, readPrfWorkflowPeople } = fixture();
    await readPrfWorkflowPeople([roundId], [prfId, anotherPrfId]);
    assert.deepEqual(queries, [{
        type: 'SELECT',
        replacements: {
            roundIds: `{${roundId}}`,
            prfIds: `{${prfId},${anotherPrfId}}`,
            headRoles: ['section_head', 'dept_director'],
            planningDepartment: 'P-QT-CSVC',
        },
    }]);
});

test('gom người xử lý theo từng hồ sơ và giữ đúng bước nghiệp vụ', async () => {
    const requester = { id: 'requester-1', name: 'Nguyễn Văn A' };
    const planner = { id: 'planner-1', name: 'Trần Thị B' };
    const { readPrfWorkflowPeople } = fixture([
        { recordId: roundId, step: 'requested', ...requester },
        { recordId: prfId, step: 'planners', ...planner },
        { recordId: prfId, step: 'planAuthors', ...planner },
    ]);
    assert.deepEqual(await readPrfWorkflowPeople([roundId], [prfId]), new Map([
        [roundId, { requested: [requester] }],
        [prfId, { planners: [planner], planAuthors: [planner] }],
    ]));
});

test('giữ đủ nhiều người phụ trách cùng một bước', async () => {
    const people = [{ id: 'head-1', name: 'An' }, { id: 'head-2', name: 'Bình' }];
    const { readPrfWorkflowPeople } = fixture(people.map((person) => ({ recordId: prfId, step: 'heads', ...person })));
    assert.deepEqual((await readPrfWorkflowPeople([], [prfId])).get(prfId), { heads: people });
});

test('trả bản đồ rỗng khi hồ sơ chưa có người xử lý', async () => {
    const { readPrfWorkflowPeople } = fixture();
    assert.deepEqual(await readPrfWorkflowPeople([], [prfId]), new Map());
});
