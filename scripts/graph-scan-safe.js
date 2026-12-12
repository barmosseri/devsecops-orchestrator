#!/usr/bin/env node
// Redacted, fail-closed wrapper around graph-scan.js (T-0059). graph-scan.js is unchanged.
// Usage: node graph-scan-safe.js [graph.json] [--allow-missing] [--json]
// Differences from graph-scan.js:
//   - a missing graph is NOT a pass: exit 2 "NOT RUN". With --allow-missing it prints "NOT APPLICABLE"
//     and exits 0 — use that only when no full build happened, and say so in the record.
//   - findings never print the matched value: category, line:column and a finding id only, so the scan cannot
//     itself leak what it found. The id is an HMAC-SHA-256 with a random per-run key (G3 L-5: an unkeyed hash of a
//     phone number could be brute-forced), so ids are stable within one run only.
// Exit codes: 0 OK / NOT APPLICABLE, 1 findings, 2 graph missing (NOT RUN). No dependencies.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CHECKS } = require('./graph-scan');

const ALLOW = [/noreply@anthropic\.com/i, /@example\.(com|org)/i, /change-me-local-only/i]; // same allowlist as graph-scan.js

function lineCol(text, idx) {
  let line = 1, last = -1;
  for (let i = text.indexOf('\n'); i !== -1 && i < idx; i = text.indexOf('\n', i + 1)) { line++; last = i; }
  return `${line}:${idx - last}`;
}

const RUN_KEY = crypto.randomBytes(32);
function scanSafe(file, maxPerCategory = 20) {
  const text = fs.readFileSync(file, 'utf8');
  const findings = [];
  const counts = {};
  for (const [category, re0] of Object.entries(CHECKS)) {
    const re = new RegExp(re0.source, re0.flags.includes('g') ? re0.flags : re0.flags + 'g');
    const seen = new Set();
    for (const m of text.matchAll(re)) {
      if (ALLOW.some(a => a.test(m[0]))) continue;
      const id = crypto.createHmac('sha256', RUN_KEY).update(category + '\0' + m[0]).digest('hex').slice(0, 12);
      counts[category] = (counts[category] || 0) + 1;
      if (seen.has(id)) continue;
      seen.add(id);
      if (seen.size <= maxPerCategory) findings.push({ id, category, location: `${path.basename(file)}:${lineCol(text, m.index)}`, length: m[0].length });
    }
  }
  return { ok: findings.length === 0, status: findings.length ? 'FAIL' : 'OK', file, bytes: text.length, counts, findings };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const file = argv.find(a => !a.startsWith('--')) || path.join(process.cwd(), 'graphify-out', 'graph.json');
  const json = argv.includes('--json');
  if (!fs.existsSync(file)) {
    const na = argv.includes('--allow-missing');
    const r = { ok: na, status: na ? 'NOT APPLICABLE' : 'NOT RUN', file, reason: 'graph file not found' };
    console.log(json ? JSON.stringify(r, null, 2) : `graph-scan-safe: ${r.status} — no graph at ${file}${na ? ' (--allow-missing)' : '; a scan after a full build needs the graph (use --allow-missing only if no build happened)'}`);
    process.exit(na ? 0 : 2);
  }
  const r = scanSafe(file);
  if (json) console.log(JSON.stringify(r, null, 2));
  else console.log(r.ok ? `graph-scan-safe: OK — ${r.bytes} bytes, no sensitive patterns or excluded paths`
    : 'graph-scan-safe: FAIL (values withheld)\n' + r.findings.map(f => `  - ${f.id} ${f.category} at ${f.location} (${f.length} chars)`).join('\n')
      + '\n  totals: ' + Object.entries(r.counts).map(([k, v]) => `${k}=${v}`).join(' '));
  process.exit(r.ok ? 0 : 1);
}
module.exports = { scanSafe };
