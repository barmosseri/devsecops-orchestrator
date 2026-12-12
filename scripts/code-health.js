#!/usr/bin/env node
// Structural code-health check for the developer and optimizer agents (T-0012). No dependencies.
// Flags: oversized files, circular imports (relative JS/TS imports), and high fan-in "bottleneck" modules.
// Usage: node code-health.js <dir> [--warn-lines 300] [--fail-lines 500] [--fan-in 8] [--json]
// Exit code: 0 = no errors (warnings allowed), 1 = errors (files over --fail-lines, or import cycles), 2 = usage.
'use strict';
const fs = require('fs');
const path = require('path');

const EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.next', '.nuxt', '.svelte-kit', 'coverage', '.git', '.turbo', 'out']);
const MAX_FILE_BYTES = 2 * 1024 * 1024; // larger files are reported, not parsed

function opt(argv, name, def) {
  const i = argv.indexOf(name);
  if (i < 0 || argv[i + 1] === undefined) return def;
  const n = Number(argv[i + 1]);
  return Number.isFinite(n) && n > 0 ? n : def;
}

function walk(dir, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue; // never follow links out of the tree
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, out); }
    else if (e.isFile() && EXTS.includes(path.extname(e.name).toLowerCase()) && !/\.d\.ts$/i.test(e.name)) out.push(p);
  }
  return out;
}

// Relative module specifiers only (bare packages are not part of the internal graph).
// Patterns are anchored on short literal keywords and bounded, so they stay linear on long lines.
const SPEC_PATTERNS = [
  /\bfrom\s*['"](\.{1,2}(?:\/[^'"\n]{0,300})?)['"]/g,          // import x from './a' | '.' | '..' / export { y } from '../b'
  /\bimport\s*['"](\.{1,2}(?:\/[^'"\n]{0,300})?)['"]/g,         // import './side-effect'
  /\brequire\s*\(\s*['"](\.{1,2}(?:\/[^'"\n]{0,300})?)['"]\s*\)/g, // require('./a')
  /\bimport\s*\(\s*['"](\.{1,2}(?:\/[^'"\n]{0,300})?)['"]\s*\)/g,  // import('./lazy') — dynamic
];
function specifiers(src) {
  const out = [];
  for (const re of SPEC_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src)) !== null) out.push({ spec: m[1], dynamic: re === SPEC_PATTERNS[3] });
  }
  return out;
}

function resolveSpec(fromFile, spec, known) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, ...EXTS.map(e => base + e), ...EXTS.map(e => path.join(base, 'index' + e))];
  // TS projects often import './a.js' that maps to './a.ts'
  if (/\.(m|c)?js$/i.test(base)) { const stem = base.replace(/\.(m|c)?js$/i, ''); candidates.push(stem + '.ts', stem + '.tsx'); }
  return candidates.find(c => known.has(c)) || null;
}

// Tarjan's strongly connected components (iterative, so deep graphs cannot overflow the stack)
function cycles(graph) {
  let index = 0;
  const idx = new Map(), low = new Map(), onStack = new Set(), stack = [], result = [];
  for (const start of graph.keys()) {
    if (idx.has(start)) continue;
    const work = [{ v: start, it: 0 }];
    idx.set(start, index); low.set(start, index); index++; stack.push(start); onStack.add(start);
    while (work.length) {
      const frame = work[work.length - 1];
      const edges = [...(graph.get(frame.v) || [])];
      if (frame.it < edges.length) {
        const w = edges[frame.it++];
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index); index++; stack.push(w); onStack.add(w);
          work.push({ v: w, it: 0 });
        } else if (onStack.has(w)) low.set(frame.v, Math.min(low.get(frame.v), idx.get(w)));
      } else {
        work.pop();
        if (work.length) { const parent = work[work.length - 1].v; low.set(parent, Math.min(low.get(parent), low.get(frame.v))); }
        if (low.get(frame.v) === idx.get(frame.v)) {
          const comp = [];
          let w;
          do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== frame.v);
          const selfLoop = comp.length === 1 && (graph.get(comp[0]) || new Set()).has(comp[0]);
          if (comp.length > 1 || selfLoop) result.push(comp.reverse());
        }
      }
    }
  }
  return result;
}

function analyse(dir, { warnLines = 300, failLines = 500, fanIn = 8 } = {}) {
  const root = path.resolve(dir);
  const files = walk(root);
  const known = new Set(files);
  const rel = f => path.relative(root, f).split(path.sep).join('/');
  const graph = new Map(), importers = new Map(), sizes = [], skipped = [];
  for (const f of files) {
    graph.set(f, new Set());
    let src;
    try {
      const st = fs.statSync(f);
      if (st.size > MAX_FILE_BYTES) { skipped.push({ file: rel(f), reason: `larger than ${MAX_FILE_BYTES} bytes, not parsed` }); continue; }
      src = fs.readFileSync(f, 'utf8');
    } catch (e) { skipped.push({ file: rel(f), reason: 'unreadable' }); continue; }
    const lines = src.length ? src.split(/\r?\n/).length : 0;
    sizes.push({ file: rel(f), lines });
    for (const { spec, dynamic } of specifiers(src)) {
      const target = resolveSpec(f, spec, known);
      if (!target) continue;
      if (!dynamic) graph.get(f).add(target); // dynamic imports are lazy: they don't create load-order cycles
      if (!importers.has(target)) importers.set(target, new Set());
      importers.get(target).add(f);
    }
  }
  const oversized = sizes.filter(s => s.lines > warnLines).sort((a, b) => b.lines - a.lines)
    .map(s => ({ ...s, level: s.lines > failLines ? 'error' : 'warning' }));
  const cyc = cycles(graph).map(c => c.map(rel));
  const hotspots = [...importers.entries()].filter(([, s]) => s.size >= fanIn)
    .map(([f, s]) => ({ file: rel(f), importedBy: s.size })).sort((a, b) => b.importedBy - a.importedBy);
  const errors = oversized.filter(o => o.level === 'error').length + cyc.length;
  return {
    ok: errors === 0, root, filesScanned: files.length,
    thresholds: { warnLines, failLines, fanIn },
    oversized, cycles: cyc, hotspots, skipped,
    summary: `${files.length} files; ${oversized.length} oversized (${oversized.filter(o => o.level === 'error').length} over ${failLines}); ${cyc.length} import cycle(s); ${hotspots.length} high fan-in module(s)`,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const dir = argv.find(a => !a.startsWith('--') && !/^\d+$/.test(a));
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.error('usage: node code-health.js <dir> [--warn-lines 300] [--fail-lines 500] [--fan-in 8] [--json]');
    process.exit(2);
  }
  const res = analyse(dir, { warnLines: opt(argv, '--warn-lines', 300), failLines: opt(argv, '--fail-lines', 500), fanIn: opt(argv, '--fan-in', 8) });
  if (argv.includes('--json')) console.log(JSON.stringify(res, null, 2));
  else {
    console.log(`code-health: ${res.ok ? 'OK' : 'FAIL'} — ${res.summary}`);
    if (res.oversized.length) { console.log('Oversized files:'); res.oversized.forEach(o => console.log(`  [${o.level}] ${o.file} — ${o.lines} lines`)); }
    if (res.cycles.length) { console.log('Import cycles (error):'); res.cycles.forEach(c => console.log('  ' + c.concat(c[0]).join(' -> '))); }
    if (res.hotspots.length) { console.log(`High fan-in modules (>= ${res.thresholds.fanIn} importers; possible bottlenecks — keep them small and stable, or split):`); res.hotspots.forEach(h => console.log(`  ${h.file} — imported by ${h.importedBy}`)); }
    if (res.skipped.length) { console.log('Skipped:'); res.skipped.forEach(s => console.log(`  ${s.file} — ${s.reason}`)); }
  }
  process.exit(res.ok ? 0 : 1);
}

if (require.main === module) main();
module.exports = { analyse, specifiers, cycles };
