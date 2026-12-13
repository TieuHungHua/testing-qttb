const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');

// Transpile one source file and run it with only the imports a test provides.
module.exports = function loadTs(file, imports = {}) {
    const exports = {};
    const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '../..', file), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021, esModuleInterop: true },
    });
    new Function('exports', 'require', outputText)(exports, (name) => {
        assert.ok(name in imports, `Unexpected import ${name}`);
        return imports[name];
    });
    return exports;
};
