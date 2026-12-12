#!/usr/bin/env node
// Tests for graph-scan.js (T-0049). No dependencies.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scan } = require('./graph-scan');

let pass = 0, fail = 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-scan-'));
const t = (name, obj, expectOk, kind) => {
  const f = path.join(dir, name.replace(/\W+/g, '_') + '.json');
  fs.writeFileSync(f, JSON.stringify(obj));
  const r = scan(f);
  const ok = r.ok === expectOk && (!kind || Object.prototype.hasOwnProperty.call(r.findings, kind));
  if (ok) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' :: ' + JSON.stringify(r.findings)); }
};
t('clean code graph passes', { nodes: [{ label: 'check()', source_file: 'web/src/app/page.tsx' }] }, true);
t('docs path fails', { nodes: [{ label: 'x', source_file: 'docs/compliance/counsel-brief.md' }] }, false, 'excluded_path');
t('project records path fails', { nodes: [{ label: 'x', source_file: 'project-management/TASK_REGISTRY.md' }] }, false, 'excluded_path');
t('env file fails', { nodes: [{ label: 'x', source_file: '.env.local' }] }, false, 'excluded_path');
t('email fails', { nodes: [{ label: 'guest dana@gmail.com' }] }, false, 'email');
t('placeholder email allowed', { nodes: [{ label: 'noreply@anthropic.com user@example.com' }] }, true);
t('Israeli mobile number fails', { nodes: [{ label: 'call 050-1234567' }] }, false, 'il_phone');
t('secret assignment (JSON-escaped quotes) fails', { nodes: [{ label: 'password="abcdefghijklmnop"' }] }, false, 'secret_assignment');
t('private key fails', { nodes: [{ label: '-----BEGIN RSA PRIVATE KEY-----' }] }, false, 'private_key');
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
