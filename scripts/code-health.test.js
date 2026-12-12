#!/usr/bin/env node
// Tests for code-health.js (T-0012). Run: node .claude/skills/devsecops-orchestrator/scripts/code-health.test.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const SCRIPT = path.join(__dirname, 'code-health.js');
const { analyse, specifiers } = require(SCRIPT);

let pass = 0, fail = 0;
const t = (name, fn) => { try { const r = fn(); if (r === true) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' :: ' + JSON.stringify(r)); } } catch (e) { fail++; console.log('FAIL ' + name + ' :: ' + e.message); } };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'code-health-test-'));
const w = (rel, content) => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content); };
const lines = n => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join('\n');

// fixture: a clean feature, a cycle, a 3-node cycle, a big file, a hotspot, lazy import, skipped dirs
w('src/venues/calendar.ts', "import { fmt } from '../shared/date';\nexport const cal = () => fmt();\n");
w('src/shared/date.ts', "export const fmt = () => 'x';\n");
w('src/couples/a.ts', "import { b } from './b';\nexport const a = 1;\n");
w('src/couples/b.ts', "import { a } from './a';\nexport const b = 2;\n");
w('src/guests/x.js', "const y = require('./y');\n");
w('src/guests/y.js', "const z = require('./z.js');\n");
w('src/guests/z.js', "import './x';\n");
w('src/suppliers/lazy.ts', "export const load = () => import('./heavy');\n");
w('src/suppliers/heavy.ts', "import { load } from './lazy';\nexport const h = 1;\n");
w('src/big/warn.ts', lines(350));
w('src/big/fail.ts', lines(520));
for (let i = 0; i < 9; i++) w(`src/many/user${i}.ts`, "import { util } from '../shared/utils';\n");
w('src/shared/utils.ts', 'export const util = 1;\n');
w('src/node_modules/pkg/index.js', "import './cyc';\n");
w('src/node_modules/pkg/cyc.js', "import './index';\n");
w('src/types.d.ts', lines(600));
w('src/feature/index.ts', "export * from './part';\n");
w('src/feature/part.ts', "import { x } from '.';\nexport const p = 1;\n");

const res = analyse(path.join(root, 'src'));
const cyc = res.cycles.map(c => c.slice().sort().join(','));
t('2-node cycle found (couples/a <-> b)', () => cyc.includes('couples/a.ts,couples/b.ts') || res.cycles);
t('3-node cycle across require/import with .js extension (guests)', () => cyc.includes('guests/x.js,guests/y.js,guests/z.js') || res.cycles);
t('dynamic import() does not create a cycle (suppliers lazy/heavy)', () => !cyc.some(c => c.includes('suppliers/')) || res.cycles);
t('clean feature has no cycle (venues/shared)', () => !cyc.some(c => c.includes('venues/')) || res.cycles);
t('file over warn threshold is a warning', () => res.oversized.some(o => o.file === 'big/warn.ts' && o.level === 'warning') || res.oversized);
t('file over fail threshold is an error', () => res.oversized.some(o => o.file === 'big/fail.ts' && o.level === 'error') || res.oversized);
t('hotspot: module imported by 9 files flagged (fan-in >= 8)', () => res.hotspots.some(h => h.file === 'shared/utils.ts' && h.importedBy === 9) || res.hotspots);
t('module with 1 importer not a hotspot', () => !res.hotspots.some(h => h.file === 'shared/date.ts'));
t('node_modules skipped (no cycle, not scanned)', () => !cyc.some(c => c.includes('node_modules')) && !res.oversized.some(o => o.file.includes('node_modules')));
t('.d.ts files ignored', () => !res.oversized.some(o => o.file.endsWith('.d.ts')));
t('directory index resolution creates the barrel cycle (feature/index <-> part)', () => cyc.includes('feature/index.ts,feature/part.ts') || res.cycles);
t('ok is false when errors exist', () => res.ok === false);
t('custom thresholds respected', () => { const r = analyse(path.join(root, 'src'), { warnLines: 600, failLines: 700, fanIn: 20 }); return (r.oversized.length === 0 && r.hotspots.length === 0) || r; });

// clean tree passes, exit codes
const clean = fs.mkdtempSync(path.join(os.tmpdir(), 'code-health-clean-'));
fs.mkdirSync(path.join(clean, 'src'));
fs.writeFileSync(path.join(clean, 'src', 'a.ts'), "import { b } from './b';\n");
fs.writeFileSync(path.join(clean, 'src', 'b.ts'), 'export const b = 1;\n');
t('clean tree: exit 0 and OK', () => { const r = spawnSync('node', [SCRIPT, path.join(clean, 'src')], { encoding: 'utf8' }); return (r.status === 0 && /code-health: OK/.test(r.stdout)) || r.stdout + r.stderr; });
t('dirty tree: exit 1 and FAIL', () => { const r = spawnSync('node', [SCRIPT, path.join(root, 'src')], { encoding: 'utf8' }); return (r.status === 1 && /code-health: FAIL/.test(r.stdout) && /->/.test(r.stdout)) || r.stdout; });
t('--json output parses', () => { const r = spawnSync('node', [SCRIPT, path.join(root, 'src'), '--json'], { encoding: 'utf8' }); const j = JSON.parse(r.stdout); return (Array.isArray(j.cycles) && j.thresholds.fanIn === 8) || j; });
t('missing dir: exit 2 usage', () => spawnSync('node', [SCRIPT, path.join(root, 'nope')], { encoding: 'utf8' }).status === 2);

// robustness / performance
t('specifier regexes linear on a 1 MB pathological line (< 200 ms)', () => {
  const s = "from '" + './'.repeat(500000) + "import('" + 'a'.repeat(100000);
  const t0 = Date.now(); specifiers(s); return (Date.now() - t0) < 200 || (Date.now() - t0) + ' ms';
});
t('bare package imports ignored', () => specifiers("import React from 'react'; const x = require('lodash');").length === 0);
t('deep chain of 3000 modules: no stack overflow, no cycle', () => {
  const deep = fs.mkdtempSync(path.join(os.tmpdir(), 'code-health-deep-'));
  for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(deep, `m${i}.ts`), i < 2999 ? `import './m${i + 1}';\n` : 'export {};\n');
  const r = analyse(deep); fs.rmSync(deep, { recursive: true, force: true }); return (r.cycles.length === 0 && r.filesScanned === 3000) || r.summary;
});

for (const d of [root, clean]) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
