#!/usr/bin/env node
// Sensitive-content scan of the Graphify graph (T-0049). Usage: node graph-scan.js [graph.json] [--json]
// Fails (exit 1) if the graph indexes excluded areas (docs, project records, env files) or contains
// strings that look like secrets, private keys, email addresses or Israeli phone numbers.
// Run after a full rebuild and before sharing graphify-out/ with anyone. No dependencies.
'use strict';
const fs = require('fs');
const path = require('path');

const CHECKS = {
  excluded_path: /(^|[\\/"])(docs|project-management|qa|Desgin)[\\/]|[\\/"]agents[\\/][A-Z_]+\.md|Product\.docx|[\\/"]\.env(\.|")/g,
  private_key: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  // values inside graph.json are JSON strings, so their quotes may be escaped (\")
  secret_assignment: /(api[_-]?key|secret|password|passwd|token)\\?["']?\s*[:=]\s*\\?["'][^"'\\\s]{12,}\\?["']/gi,
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g,
  il_phone: /\b0(5\d|[2-9])[- ]?\d{3}[- ]?\d{4}\b/g,
};
// Allowed hits: placeholders and tooling identities that are not personal data.
const ALLOW = [/noreply@anthropic\.com/i, /@example\.(com|org)/i, /change-me-local-only/i];

function scan(file) {
  const text = fs.readFileSync(file, 'utf8');
  const findings = {};
  for (const [name, re] of Object.entries(CHECKS)) {
    const hits = [...new Set((text.match(re) || []).filter(h => !ALLOW.some(a => a.test(h))))];
    if (hits.length) findings[name] = hits.slice(0, 5);
  }
  return { ok: Object.keys(findings).length === 0, file, bytes: text.length, findings };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const file = argv.find(a => !a.startsWith('--')) || path.join(process.cwd(), 'graphify-out', 'graph.json');
  if (!fs.existsSync(file)) { console.log(`graph-scan: no graph at ${file}`); process.exit(0); }
  const r = scan(file);
  if (argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else console.log(r.ok ? `graph-scan: OK — ${r.bytes} bytes, no sensitive patterns or excluded paths` : 'graph-scan: FAIL\n' + Object.entries(r.findings).map(([k, v]) => `  - ${k}: ${v.join(' | ')}`).join('\n'));
  process.exit(r.ok ? 0 : 1);
}
module.exports = { scan, CHECKS };
