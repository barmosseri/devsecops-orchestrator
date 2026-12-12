#!/usr/bin/env node
// Tests for pm.js consistency checks and dashboard (T-0035), including the documented synchronization test:
// one task (T-0099) is walked through its lifecycle and every step is checked across the registry, the agent
// journal, RELEASE_GATES.md and the dashboard. Runs on a temporary copy of the real records. No dependencies.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PM = path.join(__dirname, 'pm.js');
const SRC = process.env.PM_TEST_ROOT || path.resolve(__dirname, '..', '..', '..', '..');
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r === true) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' :: ' + JSON.stringify(r).slice(0, 400)); } }
  catch (e) { fail++; console.log('FAIL ' + name + ' :: ' + e.message); }
};

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name === 'logs' || e.name === 'worktrees') continue;
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-t0035-'));
  copyDir(path.join(SRC, 'project-management'), path.join(root, 'project-management'));
  copyDir(path.join(SRC, 'agents'), path.join(root, 'agents'));
  copyDir(path.join(SRC, '.claude', 'agents'), path.join(root, '.claude', 'agents'));
  fs.mkdirSync(path.join(root, '.claude', 'skills', 'devsecops-orchestrator'), { recursive: true });
  fs.copyFileSync(path.join(SRC, '.claude', 'skills', 'devsecops-orchestrator', 'SKILL.md'), path.join(root, '.claude', 'skills', 'devsecops-orchestrator', 'SKILL.md'));
  // the fixture helpers edit with \n-based patterns; records may be checked out with CRLF on Windows
  for (const rel of ['project-management/TASK_REGISTRY.md', 'project-management/RELEASE_GATES.md']) {
    const f = path.join(root, rel); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
  }
  return root;
}
const pm = (root, args) => spawnSync('node', [PM, ...args, '--root', root], { encoding: 'utf8' });
const P = (root, ...p) => path.join(root, ...p);
const readF = (root, rel) => fs.readFileSync(P(root, rel), 'utf8');
const writeF = (root, rel, s) => fs.writeFileSync(P(root, rel), s);
const appendF = (root, rel, s) => fs.appendFileSync(P(root, rel), s);
const REG = 'project-management/TASK_REGISTRY.md';

// add a task row + details + first history line
function addTask(root, { id = 'T-0099', agent = 'developer', status = 'PLANNED', depends = '—', gates = 'G2 G3', epic = 'E-05', ms = 'M3', reviewer = 'security-engineer', support = '—', details = '' } = {}) {
  let s = readF(root, REG);
  s = s.replace(/(## Current tasks\n\| ID[^\n]*\n\|[-| ]+\|\n)/, `$1| ${id} | sync fixture | P3 | ${agent} | ${status} | ${depends} | ${gates} | ${epic} | ${ms} | ${reviewer} | ${support} |\n`);
  s = s.replace('\n## Status history', `\n### ${id} — sync fixture\nCreated: 2026-11-28\n${details}\n## Status history`);
  writeF(root, REG, s.trimEnd() + `\n- 2026-11-28 | ${id} | ${status} | orchestrator | fixture created\n`);
}
// orchestrator status change: table cell + history line (what the protocol requires)
function setStatus(root, id, status, note = 'fixture step') {
  let s = readF(root, REG);
  s = s.replace(new RegExp(`^(\\| ${id} \\|(?:[^|]*\\|){3}) [A-Z_]+ \\|`, 'm'), `$1 ${status} |`);
  writeF(root, REG, s.trimEnd() + `\n- 2026-11-28 | ${id} | ${status} | orchestrator | ${note}\n`);
}
const journal = (root, id, kind, file = 'agents/DEVELOPER.md') => appendF(root, file, `\n### 2026-11-28 — ${id} — ${kind}\nfixture entry\n`);
const check = root => pm(root, ['check']);
const fails = (r, re) => (r.status === 1 && re.test(r.stdout)) || r.stdout;
const okRun = r => r.status === 0 || r.stdout;

// ---------- baseline
t('baseline: real records pass pm check', () => okRun(check(fixture())));

// ---------- documented synchronization test (one task's full lifecycle)
(() => {
  const root = fixture();
  const dash = () => JSON.parse(pm(root, ['dashboard', '--json', '--today', '2026-11-28']).stdout);
  addTask(root);
  t('SYNC 1 created: PLANNED in registry; check OK; dashboard counts it as open', () => okRun(check(root)) === true && dash().byStatus.PLANNED >= 1 || 'step 1');
  setStatus(root, 'T-0099', 'ASSIGNED', 'brief sent to developer (Task ID T-0099)');
  t('SYNC 2 assigned: registry ASSIGNED, check OK', () => okRun(check(root)));
  journal(root, 'T-0099', 'START');
  setStatus(root, 'T-0099', 'IN_PROGRESS', 'agent started (journal START)');
  t('SYNC 3 started: journal START + registry IN_PROGRESS, check OK', () => okRun(check(root)));
  journal(root, 'T-0099', 'BLOCKED');
  t('SYNC 4a agent BLOCKED but registry still IN_PROGRESS → check fails', () => fails(check(root), /T-0099: developer journal says BLOCKED/));
  setStatus(root, 'T-0099', 'BLOCKED', 'waiting for decision X (resolution: user decides X)');
  t('SYNC 4b orchestrator records BLOCKED with resolution → check OK; dashboard shows the cause', () => okRun(check(root)) === true && dash().blocked.some(b => b.id === 'T-0099' && /resolution/.test(b.cause)) || dash().blocked);
  journal(root, 'T-0099', 'PROGRESS');
  setStatus(root, 'T-0099', 'IN_PROGRESS', 'unblocked: user decided X');
  journal(root, 'T-0099', 'DONE');
  t('SYNC 5a agent DONE but registry IN_PROGRESS → check fails (must be REVIEW)', () => fails(check(root), /T-0099: developer journal says DONE .* move it to REVIEW/));
  setStatus(root, 'T-0099', 'REVIEW', 'report received; independent review by security-engineer');
  t('SYNC 5b registry REVIEW with independent reviewer → check OK; dashboard lists it awaiting review', () => okRun(check(root)) === true && dash().review.some(r => r.id === 'T-0099' && r.reviewers === 'security-engineer') || dash().review);
  appendF(root, 'project-management/RELEASE_GATES.md', '| T-0099 | G2 | PASSED | 2026-11-28 | orchestrator | Tested: lint/tests; Not tested: none; Risk-accepted: none |\n| T-0099 | G3 | PASSED | 2026-11-28 | security-engineer | Tested: SR items; Not tested: none; Risk-accepted: none |\n');
  t('SYNC 6 gate results recorded for mapped gates → check OK; dashboard gate status shows PASSED', () => okRun(check(root)) === true && dash().gateStatus.some(g => g.id === 'T-0099' && /G2=PASSED G3=PASSED/.test(g.gates)) || dash().gateStatus);
  setStatus(root, 'T-0099', 'APPROVED', 'acceptance criteria verified');
  setStatus(root, 'T-0099', 'COMPLETED', 'validation recorded');
  t('SYNC 7a COMPLETED without Validation → check fails', () => fails(check(root), /T-0099: COMPLETED without a "Validation:"/));
  writeF(root, REG, readF(root, REG).replace('### T-0099 — sync fixture\nCreated: 2026-11-28\n', '### T-0099 — sync fixture\nCreated: 2026-11-28\nValidation: reviewed and verified, nothing concrete cited here\n'));
  t('SYNC 7b COMPLETED with Validation that cites no evidence → check fails', () => fails(check(root), /T-0099: COMPLETED but its Validation names no evidence/));
  writeF(root, REG, readF(root, REG).replace('Validation: reviewed and verified, nothing concrete cited here', 'Validation: tests in qa/evidence/T-0099/run.txt pass; commit abc1234 reviewed'));
  t('SYNC 7c COMPLETED with evidence → check OK; dashboard counts it COMPLETED', () => okRun(check(root)) === true && dash().byStatus.COMPLETED >= 13 || dash().byStatus);
})();

// ---------- negative consistency cases
const neg = (name, setup, re) => t(name, () => { const r = fixture(); setup(r); return fails(check(r), re); });
neg('invalid transition PLANNED → COMPLETED (T-0035+) fails', r => { addTask(r); setStatus(r, 'T-0099', 'COMPLETED'); }, /T-0099: invalid transition PLANNED → COMPLETED/);
neg('first history line not PLANNED fails', r => addTask(r, { status: 'IN_PROGRESS' }), /T-0099: first history line is IN_PROGRESS/);
neg('task assigned to nonexistent agent fails', r => addTask(r, { agent: 'marketing-bot' }), /assigned to nonexistent agent "marketing-bot"/);
neg('two accountable agents fails', r => addTask(r, { agent: 'developer, optimizer' }), /more than one accountable agent/);
neg('unknown reviewer fails', r => addTask(r, { reviewer: 'auditor' }), /unknown reviewer\/supporting agent "auditor"/);
neg('self-review fails', r => addTask(r, { reviewer: 'developer' }), /also its reviewer/);
neg('REVIEW without reviewer fails', r => { addTask(r, { reviewer: '—' }); setStatus(r, 'T-0099', 'IN_PROGRESS'); setStatus(r, 'T-0099', 'REVIEW'); }, /T-0099: REVIEW without an assigned reviewer/);
neg('missing dependency fails', r => addTask(r, { depends: 'T-0888' }), /depends on T-0888, which is not in the registry/);
neg('circular dependency fails', r => { addTask(r, { id: 'T-0098', depends: 'T-0099' }); addTask(r, { id: 'T-0099', depends: 'T-0098' }); }, /circular dependency: T-009[89] → T-009[89] → T-009[89]/);
neg('journal references unknown task fails', r => journal(r, 'T-0777', 'START'), /references T-0777, which is not in TASK_REGISTRY/);
neg('unknown epic fails', r => addTask(r, { epic: 'E-99' }), /epic "E-99" not in the Epics table/);
neg('unknown milestone fails', r => addTask(r, { ms: 'M9' }), /milestone "M9" not in PROJECT_STATUS/);
neg('gate row for unknown task fails', r => appendF(r, 'project-management/RELEASE_GATES.md', '| T-0555 | G3 | PASSED | 2026-11-28 | x | y |\n'), /row for T-0555, which is not in the registry/);
neg('gate G6 not mapped to any task fails', r => writeF(r, REG, readF(r, REG).replace(/(\| T-0047 \|(?:[^|]*\|){5}) G1 G2 G3 G4 G5 G6 \|/, '$1 G1 G2 G3 G4 G5 |')), /gate G6 is not mapped to any task/);
neg('DECOMPOSED epic without tasks fails', r => writeF(r, REG, readF(r, REG).replace('| E-19 | Suppliers marketplace (R5) | PRD §7 | M7 | NOT YET |', '| E-19 | Suppliers marketplace (R5) | PRD §7 | M7 | DECOMPOSED |')), /epic E-19 is DECOMPOSED but has no tasks/);
neg('open task without schema columns fails', r => { let s = readF(r, REG); s = s.replace(/(## Current tasks\n\| ID[^\n]*\n\|[-| ]+\|\n)/, '$1| T-0099 | old row | P3 | developer | PLANNED | — | G2 |\n'); writeF(r, REG, s.trimEnd() + '\n- 2026-11-28 | T-0099 | PLANNED | orchestrator | x\n'); }, /T-0099: row lacks Epic/);

// ---------- semantic freshness (T-0056): deliberate failures the orchestrator must catch at session start
const PS = 'project-management/PROJECT_STATUS.md', OR = 'project-management/ORCHESTRATOR.md';
const prio = (r, line) => writeF(r, OR, readF(r, OR).replace(/(## Current priorities\r?\nUpdated [^\n]*\n)/, `$1${line}\n`));
neg('STALE: PROJECT_STATUS snapshot far behind the registry fails',
  r => writeF(r, PS, readF(r, PS).replace(/(## Current snapshot\r?\nLast updated: )\d{4}-\d{2}-\d{2}/, '$12026-11-28')),
  /STALE: PROJECT_STATUS "Current snapshot" dated 2026-11-28/);
neg('STALE: snapshot without a Last updated date fails',
  r => writeF(r, PS, readF(r, PS).replace(/(## Current snapshot\r?\n)Last updated: \d{4}-\d{2}-\d{2}/, '$1Updated recently')),
  /"Current snapshot" has no "Last updated/);
neg('STALE: ORCHESTRATOR priorities far behind the registry fails',
  r => writeF(r, OR, readF(r, OR).replace(/(## Current priorities\r?\nUpdated )\d{4}-\d{2}-\d{2}/, '$12026-11-20')),
  /STALE: ORCHESTRATOR "Current priorities" dated 2026-11-20/);
neg('STALE: current priority awaiting an increment the registry records merged fails',
  r => prio(r, "0. T-0022 increment D — audit/outbox. Awaiting the user's go."),
  /waits on T-0022 increment D, but the registry records it merged/);
neg('STALE: current priority naming a COMPLETED task fails',
  r => prio(r, '0. Next: T-0055 token discipline.'),
  /current priority names T-0055, which the registry records COMPLETED/);
neg('STALE: worker count in the ORCHESTRATOR preamble differs from .claude/agents fails',
  r => writeF(r, OR, readF(r, OR).replace('nine worker subagents', 'seven subagents')),
  /ORCHESTRATOR\.md \(preamble\) says "seven subagents" but \.claude\/agents\/ defines 9 workers/);
neg('STALE: worker count in CLAUDE.md differs from .claude/agents fails',
  r => writeF(r, 'CLAUDE.md', 'Workers: the seven subagents in .claude/agents/.\n'),
  /CLAUDE\.md says "seven subagents"/);
neg('STALE: removing an agent definition makes the stated count wrong',
  r => { writeF(r, 'CLAUDE.md', 'the nine subagents\n'); fs.unlinkSync(P(r, '.claude', 'agents', 'optimizer.md')); },
  /CLAUDE\.md says "nine subagents" but \.claude\/agents\/ defines 8 workers/);
t('semantic: a non-waiting priority line and dated history outside the priorities are not flagged', () => {
  const r = fixture();
  prio(r, '0. T-0055 retrospective (done, kept for reference).');
  appendF(r, OR, '\n### 2026-11-25 — old entry\nCreated seven subagents.\n');
  return okRun(check(r));
});

// ---------- dashboard derives from records only
t('dashboard: totals equal registry rows; text output renders every section', () => {
  const r = fixture();
  const d = JSON.parse(pm(r, ['dashboard', '--json', '--today', '2026-11-28']).stdout);
  const rows = (readF(r, REG).match(/^\| T-\d{4} \|/gm) || []).length;
  const txt = pm(r, ['dashboard', '--today', '2026-11-28']).stdout;
  const sections = ['## Epics', '## Milestones', '## Awaiting review', '## Blocked', '## Critical dependencies', '## Stalled', '## Release gate status', '## Open risks', '## Decisions pending the user', '## Recent agent activity'];
  return (d.totals.tasks === rows && Object.values(d.byStatus).reduce((a, b) => a + b, 0) === rows && sections.every(x => txt.includes(x))) || { tasks: d.totals.tasks, rows, missing: sections.filter(x => !txt.includes(x)) };
});
t('dashboard: stalled detection uses history dates (no invented deadlines)', () => {
  const r = fixture(); addTask(r); setStatus(r, 'T-0099', 'ASSIGNED');
  const d = JSON.parse(pm(r, ['dashboard', '--json', '--today', '2026-12-20']).stdout);
  return d.stalled.some(s => s.id === 'T-0099' && s.days >= 7) || d.stalled;
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
