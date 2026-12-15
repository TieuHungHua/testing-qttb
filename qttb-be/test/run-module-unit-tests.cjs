const { resolve } = require('node:path');
const { run } = require('node:test');

const modules = [
    { key: 'asset', name: 'Quản lý tài sản', files: ['asset-lock.test.cjs', 'asset-pipeline.test.cjs'] },
    { key: 'budget', name: 'Ngân sách', files: ['budget-funding.test.cjs', 'budget-transactions.test.cjs'] },
    { key: 'procurement', name: 'Mua sắm', files: ['prf-workflow-people.test.cjs', 'plan-asset-allocation.test.cjs', 'procurement-allocation.test.cjs'] },
    { key: 'bidding', name: 'Đấu thầu', files: ['bidding-rules.test.cjs', 'bidding-separation-of-duties.test.cjs', 'bidding-scope.test.cjs'] },
    { key: 'warehouse', name: 'Kho', files: ['manual-receipt-access.test.cjs', 'warehouse-receipt-workflow.test.cjs'] },
    { key: 'contract', name: 'Hợp đồng', files: ['contract-money.test.cjs', 'contract-execution-locks.test.cjs'] },
];

const root = resolve(__dirname, '..');
const color = (code, value) => process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${value}\x1b[0m` : value;
const seconds = (milliseconds) => `${(milliseconds / 1000).toFixed(2)} s`;

function printSummary(results, totals, elapsed) {
    const line = '───────────────────────────────────────────────────────────────';
    const row = ([name, ...values]) => [
        String(name).padEnd(18),
        ...values.map((value, index) => String(value).padStart(index === 4 ? 10 : 6)),
    ].join(' ');
    const printResult = ({ name, total, passed, failed, skipped, duration }) => {
        const value = row([name, total, passed, failed, skipped, seconds(duration)]);
        console.log(color(failed ? 31 : 32, value));
    };
    console.log(color(36, line));
    console.log(color('1;36', row(['Module', 'Tests', 'Pass', 'Fail', 'Skip', 'Thời gian'])));
    console.log(color(36, line));
    results.forEach(printResult);
    console.log(color(36, line));
    printResult({ name: 'TỔNG', ...totals, duration: elapsed });
    console.log(color(36, line));
}

async function runModule(module) {
    const failures = [];
    let summary;
    const files = module.files.map((file) => resolve(root, 'test', file));
    for await (const { type, data } of run({ files })) {
        if (type === 'test:summary' && !data.file) summary = data;
        if (type === 'test:fail' && data.details.type !== 'suite' && !data.todo) {
            const error = data.details.error;
            const name = files.includes(data.name) ? `Không chạy được ${data.name.split(/[\\/]/).pop()}` : data.name;
            failures.push(`${name} · ${error?.cause?.message || error?.message || 'Test thất bại'}`);
        }
    }
    if (!summary) throw new Error(`Không nhận được kết quả từ bộ test ${module.name}`);
    const { counts, duration_ms: duration } = summary;
    return {
        name: module.name,
        failures,
        duration,
        passed: counts.passed,
        failed: counts.failed + counts.cancelled,
        skipped: counts.skipped + counts.todo,
        total: counts.tests,
        success: summary.success && counts.tests >= 20,
    };
}

async function main() {
    const requested = process.argv.slice(2);
    const unknown = requested.filter((key) => !modules.some((module) => module.key === key));
    if (unknown.length) throw new Error(`Module không hợp lệ: ${unknown.join(', ')}. Hỗ trợ: ${modules.map((module) => module.key).join(', ')}`);
    const selected = requested.length ? modules.filter((module) => requested.includes(module.key)) : modules;
    const results = [];
    const started = performance.now();
    console.log(color('1;36', '\nUniAsset · Unit test backend'));
    for (const module of selected) results.push(await runModule(module));

    const totals = { total: 0, passed: 0, failed: 0, skipped: 0 };
    for (const result of results) {
        for (const key of Object.keys(totals)) totals[key] += result[key];
    }
    const passed = results.filter((result) => result.success).length;
    printSummary(results, totals, performance.now() - started);
    console.log(color(passed === selected.length ? '1;32' : '1;31', `\nModule đạt: ${passed}/${selected.length}\n`));
    for (const result of results) {
        if (result.total < 20) console.error(`${result.name} · Chưa đủ 20 testcase.`);
        for (const failure of result.failures) console.error(`FAIL · ${result.name} · ${failure}`);
    }
    if (passed !== selected.length) process.exitCode = 1;
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
