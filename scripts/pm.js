#!/usr/bin/env node
// Project-management helper for the devsecops-orchestrator skill. No dependencies.
// Usage: node pm.js <next-id | status | check | release-check T-0001 | evidence T-0001 | digest [--record] | dashboard [--today YYYY-MM-DD]> [--root <dir>] [--json]
// Record parsers: pm-records.js · consistency checks: pm-sync.js · dashboard: pm-dashboard.js (T-0035).
'use strict';
const fs = require('fs');
const path = require('path');
const R = require('./pm-records');
const { syncCheck } = require('./pm-sync');
const { dashboard, render } = require('./pm-dashboard');
// T-0059 (additive): strict release readiness, hook integrity, unhandled terminal journal events, scope audit.
const { releaseReady } = require('./pm-release');
const { integrity } = require('./pm-integrity');
const { terminalCheck } = require('./pm-terminal');
const { scopeAudit } = require('./pm-scope');

const STATUSES = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'APPROVED', 'COMPLETED', 'REJECTED', 'CANCELLED'];
const OPEN = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'APPROVED'];
const GATES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
const GATE_RESULTS = ['PASSED', 'FAILED', 'BLOCKED', 'NOT APPLICABLE'];
const REQUIRED_DOCS = [
  'project-management/ORCHESTRATOR.md', 'project-management/PROJECT_STATUS.md',
  'project-management/TASK_REGISTRY.md', 'project-management/ARCHITECTURE_DECISIONS.md',
  'project-management/CHANGELOG.md', 'project-management/RISK_REGISTER.md',
  'project-management/AGENT_COMMUNICATION.md', 'project-management/SECURITY_STATUS.md',
  'project-management/QA_STATUS.md', 'project-management/REGULATORY_COMPLIANCE_STATUS.md',
  'project-management/RELEASE_GATES.md',
  'project-management/ACCESSIBILITY_STATUS.md', 'project-management/SEO_STATUS.md',
  'agents/SECURITY_ENGINEER.md', 'agents/OPERATIONS_ENGINEER.md', 'agents/DEVELOPER.md',
  'agents/OPTIMIZER.md', 'agents/UI_UX_DESIGNER.md', 'agents/QA_ENGINEER.md',
  'agents/REGULATORY_COMPLIANCE_OFFICER.md',
  'agents/ACCESSIBILITY_COMPLIANCE_OFFICER.md', 'agents/SEO_SPECIALIST.md',
];
const AGENT_FILES = ['security-engineer', 'operations-engineer', 'developer', 'optimizer',
  'ui-ux-designer', 'qa-engineer', 'regulatory-compliance', 'seo-specialist', 'accessibility-compliance'].map(n => `.claude/agents/${n}.md`);

function findRoot(argv) {
  const i = argv.indexOf('--root');
  if (i >= 0 && argv[i + 1]) return path.resolve(argv[i + 1]);
  if (process.env.CLAUDE_PROJECT_DIR) return process.env.CLAUDE_PROJECT_DIR;
  let d = process.cwd();
  for (;;) {
    if (fs.existsSync(path.join(d, 'project-management'))) return d;
    const p = path.dirname(d);
    if (p === d) return process.cwd();
    d = p;
  }
}

const { read, section, tableRows, parseRegistry, taskDetails } = R;

function nextId(root) {
  const reg = parseRegistry(root);
  const ids = reg ? reg.allIds : [];
  const max = ids.reduce((m, id) => Math.max(m, parseInt(id.slice(2), 10)), 0);
  return 'T-' + String(max + 1).padStart(4, '0');
}

function status(root) {
  const reg = parseRegistry(root);
  if (!reg) return { ok: false, error: 'TASK_REGISTRY.md not found' };
  const open = reg.tasks.filter(t => OPEN.includes(t.status));
  return {
    ok: true,
    total: reg.tasks.length,
    open: open.map(t => `${t.id} [${t.status}] ${t.priority} ${t.agent}: ${t.title}`),
    blocked: reg.tasks.filter(t => t.status === 'BLOCKED').map(t => t.id),
    blockers: findBlockers(root),
  };
}

function findBlockers(root) {
  const out = [];
  for (const f of ['SECURITY_STATUS.md', 'QA_STATUS.md', 'REGULATORY_COMPLIANCE_STATUS.md', 'ACCESSIBILITY_STATUS.md', 'SEO_STATUS.md', 'PROJECT_STATUS.md']) {
    const t = read(root, 'project-management/' + f);
    if (!t) continue;
    const snap = section(t, 'Current open blockers');
    snap.filter(l => /^\s*[-*]\s+\S/.test(l) && !/none/i.test(l)).forEach(l => out.push(`${f}: ${l.trim().replace(/^[-*]\s+/, '')}`));
  }
  return out;
}

function check(root) {
  const problems = [];
  for (const d of REQUIRED_DOCS) if (read(root, d) == null) problems.push(`missing doc: ${d}`);
  for (const a of AGENT_FILES) if (read(root, a) == null) problems.push(`missing subagent: ${a}`);
  if (read(root, '.claude/skills/devsecops-orchestrator/SKILL.md') == null) problems.push('missing orchestrator SKILL.md');
  const reg = parseRegistry(root);
  if (reg) {
    const seen = new Set();
    for (const t of reg.tasks) {
      if (seen.has(t.id)) problems.push(`duplicate task row: ${t.id}`);
      seen.add(t.id);
      if (!STATUSES.includes(t.status)) problems.push(`${t.id}: invalid status "${t.status}"`);
      if (!reg.history.some(h => h.includes(t.id))) problems.push(`${t.id}: no status history line`);
      const last = [...reg.history].reverse().find(h => h.includes(`| ${t.id} |`));
      if (last) {
        const st = (last.split('|')[2] || '').trim().toUpperCase();
        if (st && st !== t.status) problems.push(`${t.id}: table says ${t.status} but last history line says ${st}`);
      }
      // §11F/H: from T-0011 on, COMPLETED requires a recorded validation result
      if (t.status === 'COMPLETED' && parseInt(t.id.slice(2), 10) >= VALIDATION_FROM) {
        const det = taskDetails(reg.text, t.id);
        if (det == null) problems.push(`${t.id}: COMPLETED but has no "### ${t.id}" entry under Task details`);
        else if (!/^Validation:[ \t]*\S.{9,}/m.test(det)) problems.push(`${t.id}: COMPLETED without a "Validation:" record (at least a sentence) in Task details`);
      }
    }
  }
  const sync = syncCheck(root);
  problems.push(...sync.errors);
  // T-0059: unhandled DONE/BLOCKED journal events (not only the last heading), and — in a git checkout — hook integrity
  const term = terminalCheck(root);
  problems.push(...term.errors); sync.warnings.push(...term.warnings);
  if (fs.existsSync(path.join(root, '.git'))) {
    const integ = integrity(root);
    problems.push(...integ.problems.map(p => 'INTEGRITY: ' + p)); sync.warnings.push(...integ.warnings.map(w => 'integrity: ' + w));
  }
  return { ok: problems.length === 0, problems, warnings: sync.warnings };
}

const VALIDATION_FROM = 11;
// §11A/D: what the machine logs show for a task — real Agent invocations, agent completions, file changes
function readJsonl(root, file) {
  const t = read(root, 'project-management/logs/' + file);
  if (!t) return [];
  return t.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
// What `ok` means: at least one Agent call carrying this Task ID LAUNCHED successfully with a known agent id.
// It does NOT mean the work was completed or validated — that is the orchestrator's review (T-0011 G3 F2).
const SPECIALISTS = ['security-engineer', 'operations-engineer', 'developer', 'optimizer', 'ui-ux-designer', 'qa-engineer', 'regulatory-compliance', 'seo-specialist', 'accessibility-compliance'];
function evidence(root, id) {
  if (!/^T-\d{4}$/.test(id || '')) return { ok: false, problems: ['usage: evidence T-0001'] };
  const delegations = readJsonl(root, 'delegations.jsonl').filter(d => d.task === id || (Array.isArray(d.task_ids) && d.task_ids.includes(id)));
  const launched = delegations.filter(d => !d.launch_failed && !d.error && d.agent_id);
  const agentIds = new Set(launched.map(d => String(d.agent_id).replace(/\?$/, '')));
  const cleanId = a => String(a || '').replace(/\?$/, '');
  // completions only via agent id from a recorded launch — a report merely claiming the Task ID is not evidence
  const completions = readJsonl(root, 'agent-activity.jsonl').filter(a => a.agent_id && agentIds.has(cleanId(a.agent_id)));
  const changes = readJsonl(root, 'changes.jsonl').filter(c => c.agent_id && agentIds.has(cleanId(c.agent_id)));
  const reg = parseRegistry(root);
  const row = reg ? reg.tasks.find(t => t.id === id) : null;
  const problems = [], warnings = [];
  if (!row) problems.push(`${id} not in TASK_REGISTRY`);
  if (!delegations.length) problems.push(`no recorded Agent invocation with "Task ID: ${id}" in its prompt (logging started with T-0011; work done by the orchestrator itself is not a delegation)`);
  else if (!launched.length) problems.push(`Agent invocations for ${id} were recorded but none launched successfully with a known agent id`);
  for (const d of delegations) {
    if (d.launch_failed || d.error) warnings.push(`failed launch at ${d.ts}: ${d.error_code || 'error'} (${d.subagent_type || '?'})`);
    if (d.multiple_task_ids) warnings.push(`invocation at ${d.ts} carried several Task IDs (${(d.task_ids || []).join(', ')}) — attribution ambiguous`);
    if (d.agent_id && /\?$/.test(d.agent_id)) warnings.push(`invocation at ${d.ts}: agent id taken from an unusual response layout (lower confidence)`);
  }
  if (row && SPECIALISTS.includes(row.agent) && launched.length && !launched.some(d => d.subagent_type === row.agent)) {
    warnings.push(`registry assigns ${id} to ${row.agent}, but launches were to: ${[...new Set(launched.map(d => d.subagent_type))].join(', ')}`);
  }
  return { ok: problems.length === 0, meaning: 'launched (not completed or validated)', task: id, registry: row || null, delegations, completions, changes, warnings, problems };
}

function releaseCheck(root, id) {
  if (!/^T-\d{4}$/.test(id || '')) return { ok: false, problems: ['usage: release-check T-0001'] };
  const text = read(root, 'project-management/RELEASE_GATES.md');
  if (text == null) return { ok: false, problems: ['RELEASE_GATES.md not found'] };
  const rows = tableRows(text.split(/\r?\n/)).filter(c => c[0] === id);
  const latest = {};
  for (const c of rows) latest[(c[1] || '').toUpperCase()] = { result: (c[2] || '').toUpperCase(), date: c[3], by: c[4], evidence: c[5] || '' };
  const problems = [];
  const gates = {};
  for (const g of GATES) {
    const r = latest[g];
    if (!r) { problems.push(`${g}: no result recorded`); gates[g] = 'MISSING'; continue; }
    gates[g] = r.result;
    if (!GATE_RESULTS.includes(r.result)) problems.push(`${g}: invalid result "${r.result}"`);
    else if (r.result === 'NOT APPLICABLE' && !/justification\s*:\s*\S/i.test(r.evidence)) problems.push(`${g}: NOT APPLICABLE without "Justification:"`);
    else if (r.result === 'FAILED' || r.result === 'BLOCKED') problems.push(`${g}: ${r.result}`);
  }
  const blockers = findBlockers(root);
  if (blockers.length) problems.push(...blockers.map(b => `open blocker — ${b}`));
  return { ok: problems.length === 0, task: id, gates, problems };
}

// Manager review (T-0014): what each agent journal added since the orchestrator's last MANAGER REVIEW.
// The review entry in ORCHESTRATOR.md ends with a line "Journal entry counts: NAME=n NAME=n ..." (print it with --record).
const ENTRY = /^###\s+\d{4}-\d{2}-\d{2}\b/;
function digest(root, maxPerJournal = 8) {
  const journals = REQUIRED_DOCS.filter(d => d.startsWith('agents/'));
  const orch = read(root, 'project-management/ORCHESTRATOR.md') || '';
  const recLines = orch.split(/\r?\n/).filter(l => /^Journal entry counts:/.test(l.trim()));
  const last = {};
  if (recLines.length) for (const m of recLines[recLines.length - 1].matchAll(/([A-Z_]+)=(\d+)/g)) last[m[1]] = parseInt(m[2], 10);
  const out = [], counts = {};
  for (const j of journals) {
    const name = path.basename(j, '.md');
    const text = read(root, j);
    if (text == null) { out.push({ journal: name, missing: true, total: 0, newCount: 0, newEntries: [] }); counts[name] = 0; continue; }
    const heads = text.split(/\r?\n/).filter(l => ENTRY.test(l.trim())).map(l => l.trim());
    counts[name] = heads.length;
    const seen = Object.prototype.hasOwnProperty.call(last, name) ? last[name] : 0;
    const fresh = heads.slice(Math.min(seen, heads.length));
    out.push({ journal: name, total: heads.length, newCount: fresh.length, newEntries: fresh.slice(-maxPerJournal), truncated: fresh.length > maxPerJournal });
  }
  const record = 'Journal entry counts: ' + Object.entries(counts).map(([k, v]) => k + '=' + v).join(' ');
  return { ok: true, reviewedBefore: recLines.length > 0, journals: out, blockers: findBlockers(root), record };
}

function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const root = findRoot(argv);
  const json = argv.includes('--json');
  let res;
  switch (cmd) {
    case 'next-id': console.log(nextId(root)); return;
    case 'status': res = status(root); break;
    case 'check': res = check(root); break;
    case 'release-check': res = releaseCheck(root, argv[1]); break;
    case 'evidence': res = evidence(root, argv[1]); break;
    case 'digest': res = digest(root); break;
    case 'dashboard': {
      const i = argv.indexOf('--today');
      res = dashboard(root, i >= 0 ? argv[i + 1] : undefined);
      if (!json) { console.log(render(res)); if (!res.ok) process.exit(1); return; }
      break;
    }
    // T-0059 commands print their own output
    case 'release-ready':
    case 'integrity':
    case 'scope-audit': {
      res = cmd === 'release-ready' ? releaseReady(root, argv[1], releaseCheck) : cmd === 'integrity' ? integrity(root, { noSmoke: argv.includes('--no-smoke') }) : scopeAudit(root, argv[1]);
      if (json) console.log(JSON.stringify(res, null, 2));
      else {
        const head = cmd === 'release-ready' ? (res.ok ? `release-ready: OK — ${res.task} release-ready (records complete and evidence present)` : `release-ready: REFUSED — ${res.task} is not release-ready`)
          : `${cmd}: ${res.ok ? 'OK' : 'FAIL'}${res.task ? ' — ' + res.task : ''}`;
        console.log(head);
        if (res.problems.length) console.log(res.problems.map(p => '  - ' + p).join('\n'));
        if (res.gates) console.log('Gates: ' + GATES.map(g => `${g}=${res.gates[g]}`).join(' '));
        if (res.warnings && res.warnings.length) console.log('Warnings (non-blocking):\n' + res.warnings.map(w => '  - ' + w).join('\n'));
        if (res.note) console.log('Note: ' + res.note);
      }
      process.exit(res.ok ? 0 : 1);
    }
    default:
      console.error('usage: node pm.js <next-id | status | check | release-check T-0001 | evidence T-0001 | digest [--record] | dashboard [--today YYYY-MM-DD]> [--root dir] [--json]');
      console.error('       node pm.js <release-ready T-0001 | integrity [--no-smoke] | scope-audit T-0001> [--root dir] [--json]   (T-0059)');
      process.exit(2);
  }
  if (json) console.log(JSON.stringify(res, null, 2));
  else if (cmd === 'digest') {
    if (argv.includes('--record')) { console.log(res.record); return; }
    console.log(res.reviewedBefore ? 'New journal entries since the last MANAGER REVIEW:' : 'No previous MANAGER REVIEW recorded; showing the latest entries of every journal:');
    for (const j of res.journals) {
      if (j.missing) { console.log('  ' + j.journal + ': MISSING JOURNAL'); continue; }
      console.log('  ' + j.journal + ': ' + j.newCount + ' new (' + j.total + ' total)');
      if (j.truncated) console.log('    ... ' + (j.newCount - j.newEntries.length) + ' earlier new entries not shown');
      j.newEntries.forEach(e => console.log('    ' + e));
    }
    console.log(res.blockers.length ? 'Open blockers:\n' + res.blockers.map(b => '  ' + b).join('\n') : 'Open blockers: none recorded');
    console.log('After reviewing, append a MANAGER REVIEW entry to ORCHESTRATOR.md ending with:\n  ' + res.record);
  }
  else if (cmd === 'evidence') {
    if (res.registry) console.log(`${res.task} [${res.registry.status}] ${res.registry.agent}: ${res.registry.title}`);
    console.log(`Agent invocations (${res.delegations.length}):`);
    res.delegations.forEach(d => console.log(`  ${d.ts} ${d.subagent_type || '?'}${d.isolation ? ' [' + d.isolation + ']' : ''}${d.background ? ' [bg]' : ''} id=${d.agent_id || '?'}${(d.launch_failed || d.error) ? ' LAUNCH FAILED: ' + (d.error_code || 'error') : ''}`));
    console.log(`Agent completions (${res.completions.length}):`);
    res.completions.forEach(a => console.log(`  ${a.ts} ${a.agent} id=${a.agent_id || '?'}`));
    console.log(`Files changed by those agents (${res.changes.length}):`);
    [...new Set(res.changes.map(c => c.file))].forEach(f => console.log('  ' + f));
    if (res.warnings && res.warnings.length) console.log('Warnings:\n' + res.warnings.map(p => '  - ' + p).join('\n'));
    if (res.problems.length) console.log('Problems:\n' + res.problems.map(p => '  - ' + p).join('\n'));
    console.log(res.ok ? 'Evidence: LAUNCHED — this shows the agent was started, not that the work is complete or validated.' : 'Evidence: NOT ESTABLISHED');
  }
  else if (cmd === 'status') {
    if (!res.ok) console.log(res.error);
    else {
      console.log(`Tasks: ${res.total} total, ${res.open.length} open, ${res.blocked.length} blocked`);
      res.open.forEach(l => console.log('  ' + l));
      console.log(res.blockers.length ? 'Open blockers:\n' + res.blockers.map(b => '  ' + b).join('\n') : 'Open blockers: none recorded');
    }
  } else {
    console.log(res.ok ? `${cmd}: OK${res.task ? ' — ' + res.task + ' release-ready' : ''}` : `${cmd}: FAIL\n` + res.problems.map(p => '  - ' + p).join('\n'));
    if (res.gates) console.log('Gates: ' + GATES.map(g => `${g}=${res.gates[g]}`).join(' '));
    if (res.warnings && res.warnings.length) console.log('Warnings (non-blocking):\n' + res.warnings.map(w => '  - ' + w).join('\n'));
  }
  if (res && res.ok === false) process.exit(1);
}

if (require.main === module) main();
module.exports = { status, check, releaseCheck, nextId, findRoot, evidence, taskDetails, digest, dashboard };
Object.assign(module.exports, { releaseReady, integrity, terminalCheck, scopeAudit }); // T-0059
