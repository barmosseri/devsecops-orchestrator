#!/usr/bin/env node
// Self-contained tests for the T-0059 additions: release-ready, terminal journal events, scope audit,
// graph-scan-safe, and (when the hooks are present next to this skill) the scope guard, the MCP action
// policy and hook integrity. Builds its own minimal fixture — does not depend on the host project's records.
// Usage: node t0059.test.js   (exit 1 on any failure). No dependencies.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const DIR = __dirname;
const PM = path.join(DIR, 'pm.js');
const HOOKS = path.resolve(DIR, '..', '..', '..', 'hooks');     // .claude/hooks of the host, if installed
const SETTINGS = path.resolve(DIR, '..', '..', '..', 'settings.json');
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r === true) { pass++; console.log('PASS ' + name); } else { fail++; console.log('FAIL ' + name + ' :: ' + JSON.stringify(r).slice(0, 500)); } }
  catch (e) { fail++; console.log('FAIL ' + name + ' :: ' + (e.stack || e.message).slice(0, 500)); }
};
const w = (root, rel, text) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const pm = (root, args) => { const r = spawnSync(process.execPath, [PM, ...args, '--root', root, '--json'], { encoding: 'utf8' }); let j = null; try { j = JSON.parse(r.stdout); } catch {} return { code: r.status, json: j, out: r.stdout + r.stderr }; };
const has = (res, re) => (res.json && res.json.problems || []).some(p => re.test(p)) || (res.json && res.json.problems);

const REG = (status, gates = 'G2 G3 G4') => `# Task registry
## Current tasks
| ID | Title | Priority | Agent | Status | Depends on | Gates | Epic | Milestone | Reviewer | Supporting |
|---|---|---|---|---|---|---|---|---|---|---|
| T-0100 | Fixture feature | P1 | developer | ${status} | — | ${gates} | E-01 | M1 | security-engineer | — |
## Task details
### T-0100 — Fixture feature
Validation: fixture validation recorded for the test suite.
## Status history
- 2026-12-01 | T-0100 | PLANNED | orchestrator | created
- 2026-12-02 | T-0100 | ${status} | orchestrator | moved
`;
const GATES_OK = `# Release gates
## Log
| Task | Gate | Result | Date | By | Evidence |
|---|---|---|---|---|---|
| T-0100 | G1 | NOT APPLICABLE | 2026-12-03 | orchestrator | Justification: no architecture change |
| T-0100 | G2 | PASSED | 2026-12-03 | orchestrator | docs/g2.md on abc1234 |
| T-0100 | G3 | PASSED | 2026-12-03 | security-engineer | docs/g3.md |
| T-0100 | G4 | PASSED | 2026-12-03 | qa-engineer | qa/evidence/T-0100/report.md |
| T-0100 | G5 | NOT APPLICABLE | 2026-12-03 | regulatory-compliance | Justification: no personal data |
| T-0100 | G6 | PASSED | 2026-12-03 | user | approved in chat; docs/g6.md |
`;
const RISKS = rows => `# Risks
## Log
| ID | Date | Description | Likelihood | Impact | Owner | Mitigation | Status |
|---|---|---|---|---|---|---|---|
${rows}`;
const DELS = [
  { ts: '2026-12-03T10:00:00Z', subagent_type: 'security-engineer', task: 'T-0100', agent_id: 'sec0000001', launch_failed: false },
  { ts: '2026-12-03T11:00:00Z', subagent_type: 'qa-engineer', task: 'T-0100', agent_id: 'qa00000001', launch_failed: false },
  { ts: '2026-12-02T09:00:00Z', subagent_type: 'developer', task: 'T-0100', agent_id: 'dev0000001', launch_failed: false },
].map(x => JSON.stringify(x)).join('\n') + '\n';

function fixture(o = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-t0059-'));
  w(root, 'project-management/TASK_REGISTRY.md', o.reg || REG(o.status || 'APPROVED', o.gates));
  w(root, 'project-management/RELEASE_GATES.md', o.relgates || GATES_OK);
  w(root, 'project-management/RISK_REGISTER.md', RISKS(o.risks || '| R-001 | 2026-12-01 | Low thing | L | L | developer | none | OPEN |\n'));
  for (const f of ['docs/g2.md', 'docs/g3.md', 'docs/g6.md', 'qa/evidence/T-0100/report.md']) w(root, f, 'evidence\n');
  w(root, 'project-management/logs/delegations.jsonl', o.dels != null ? o.dels : DELS);
  if (o.journal) w(root, 'agents/DEVELOPER.md', o.journal);
  return root;
}

// ---------- release-ready ----------
t('release-ready: complete fixture passes', () => { const r = pm(fixture(), ['release-ready', 'T-0100']); return r.code === 0 || r.json; });
t('release-ready: unknown Task ID refused', () => has(pm(fixture(), ['release-ready', 'T-0999']), /T-0999 is not in TASK_REGISTRY/));
t('release-ready: IN_PROGRESS task refused', () => has(pm(fixture({ status: 'IN_PROGRESS' }), ['release-ready', 'T-0100']), /IN_PROGRESS; release needs APPROVED/));
t('release-ready: PASSED without evidence refused', () => has(pm(fixture({ relgates: GATES_OK.replace('| docs/g3.md |', '| — |') }), ['release-ready', 'T-0100']), /G3: PASSED by security-engineer without evidence/));
t('release-ready: evidence file that does not exist refused', () => has(pm(fixture({ relgates: GATES_OK.replace('docs/g3.md', 'docs/missing-g3.md') }), ['release-ready', 'T-0100']), /G3: evidence file not found.*: docs\/missing-g3\.md/));
t('release-ready: G3 by the accountable agent refused', () => has(pm(fixture({ relgates: GATES_OK.replace('| security-engineer | docs/g3.md', '| developer | docs/g3.md') }), ['release-ready', 'T-0100']), /G3: recorded by "developer", who is not a verifier/));
t('release-ready: G3 PASSED without a recorded security-engineer invocation refused', () => has(pm(fixture({ dels: '' }), ['release-ready', 'T-0100']), /G3: no recorded invocation of security-engineer/));
t('release-ready: gate listed in the registry but NOT APPLICABLE refused', () => has(pm(fixture({ gates: 'G2 G3 G4 G5' }), ['release-ready', 'T-0100']), /G5: NOT APPLICABLE although the registry lists G5/));
t('release-ready: G6 without the user refused', () => has(pm(fixture({ relgates: GATES_OK.replace('| user | approved', '| orchestrator | approved') }), ['release-ready', 'T-0100']), /G6: no row by the user/));
t('release-ready: open High-impact risk refused', () => has(pm(fixture({ risks: '| R-009 | 2026-12-01 | Big thing | M | H | security-engineer | later | OPEN |\n' }), ['release-ready', 'T-0100']), /risk R-009 is OPEN with impact H/));
t('release-ready: open High risk accepted by the user in G6 passes', () => {
  const r = pm(fixture({ risks: '| R-009 | 2026-12-01 | Big thing | M | H | security-engineer | later | OPEN |\n', relgates: GATES_OK.replace('approved in chat; docs/g6.md', 'approved in chat; Accepted risks: R-009; docs/g6.md') }), ['release-ready', 'T-0100']);
  return r.code === 0 || r.json;
});
t('release-ready: FAILED gate refused (existing release-check still applies)', () => has(pm(fixture({ relgates: GATES_OK.replace('| G4 | PASSED |', '| G4 | FAILED |') }), ['release-ready', 'T-0100']), /release-check: G4: FAILED/));
t('release-check (existing) unchanged: still passes the complete fixture', () => pm(fixture(), ['release-check', 'T-0100']).code === 0);

// ---------- terminal journal events ----------
const J = lines => '# Developer journal\n' + lines.map(l => `### ${l}\nbody\n`).join('');
t('terminal: DONE then PROGRESS while the registry is IN_PROGRESS → UNHANDLED', () => {
  const { terminalCheck } = require('./pm-terminal');
  const root = fixture({ status: 'IN_PROGRESS', journal: J(['2026-12-04 — T-0100 — DONE implementation', '2026-12-05 — T-0100 — PROGRESS follow-up']) });
  const r = terminalCheck(root);
  return r.errors.some(e => /UNHANDLED: T-0100: developer journal recorded DONE on 2026-12-04/.test(e)) || r;
});
t('terminal: DONE handled by a later REVIEW history line → no error', () => {
  const { terminalCheck } = require('./pm-terminal');
  const reg = REG('IN_PROGRESS').replace('- 2026-12-02 | T-0100 | IN_PROGRESS | orchestrator | moved\n',
    '- 2026-12-02 | T-0100 | IN_PROGRESS | orchestrator | moved\n- 2026-12-04 | T-0100 | REVIEW | orchestrator | DONE received\n- 2026-12-05 | T-0100 | IN_PROGRESS | orchestrator | rework requested\n');
  const r = terminalCheck(fixture({ reg, journal: J(['2026-12-04 — T-0100 — DONE implementation', '2026-12-05 — T-0100 — PROGRESS rework']) }));
  return r.errors.length === 0 || r;
});
t('terminal: BLOCKED with no BLOCKED history → UNHANDLED', () => {
  const { terminalCheck } = require('./pm-terminal');
  const r = terminalCheck(fixture({ status: 'IN_PROGRESS', journal: J(['2026-12-04 — T-0100 — BLOCKED waiting on keys', '2026-12-05 — T-0100 — PROGRESS other work']) }));
  return r.errors.some(e => /recorded BLOCKED on 2026-12-04/.test(e)) || r;
});

// ---------- scope audit ----------
t('scope-audit: change outside the recorded scope is reported', () => {
  const root = fixture();
  w(root, 'project-management/logs/scopes.jsonl', JSON.stringify({ ts: '2026-12-02T08:59:00Z', subagent_type: 'developer', task: 'T-0100', declared: true, allowed: ['src/feature/**'] }) + '\n');
  w(root, 'project-management/logs/changes.jsonl', [
    { ts: '2026-12-02T09:10:00Z', file: 'src/feature/a.ts', agent: 'developer', agent_id: 'dev0000001' },
    { ts: '2026-12-02T09:11:00Z', file: '.claude/worktrees/w1/src/other/b.ts', agent: 'developer', agent_id: 'dev0000001' },
    { ts: '2026-12-02T09:12:00Z', file: 'agents/DEVELOPER.md', agent: 'developer', agent_id: 'dev0000001' },
  ].map(x => JSON.stringify(x)).join('\n') + '\n');
  const r = pm(root, ['scope-audit', 'T-0100']).json;
  return (r.outside.length === 1 && /src\/other\/b\.ts/.test(r.outside[0])) || r;
});

// ---------- graph-scan-safe ----------
t('graph-scan-safe: findings never print the matched value', () => {
  const root = fixture();
  const secret = 'person.name@somewhere-real.co.il';
  w(root, 'g.json', JSON.stringify({ nodes: [{ label: 'x', note: secret }, { phone: '052-123-4567' }] }, null, 1));
  const r = spawnSync(process.execPath, [path.join(DIR, 'graph-scan-safe.js'), path.join(root, 'g.json')], { encoding: 'utf8' });
  return (r.status === 1 && !r.stdout.includes(secret) && !r.stdout.includes('123-4567') && /email at g\.json:\d+:\d+/.test(r.stdout)) || r.stdout;
});
t('graph-scan-safe: missing graph is NOT RUN (exit 2), --allow-missing is NOT APPLICABLE (exit 0)', () => {
  const a = spawnSync(process.execPath, [path.join(DIR, 'graph-scan-safe.js'), path.join(os.tmpdir(), 'no-such-graph.json')], { encoding: 'utf8' });
  const b = spawnSync(process.execPath, [path.join(DIR, 'graph-scan-safe.js'), path.join(os.tmpdir(), 'no-such-graph.json'), '--allow-missing'], { encoding: 'utf8' });
  return (a.status === 2 && /NOT RUN/.test(a.stdout) && b.status === 0 && /NOT APPLICABLE/.test(b.stdout)) || [a.status, b.status];
});

// ---------- hooks (only when installed in the host) ----------
if (fs.existsSync(path.join(HOOKS, 'lib', 'scope-guard.js'))) {
  const SG = require(path.join(HOOKS, 'lib', 'scope-guard.js'));
  const MP = require(path.join(HOOKS, 'lib', 'mcp-policy.js'));
  t('scope-guard: parses inline and bulleted Allowed files, keeps Next.js route groups', () => {
    const s = SG.parseScope('Task ID: T-0100\nAllowed files: web/src/app/(auth)/**, `web/lib/a.ts` (new)\n- web/tests/a.test.ts\nScope: x');
    return (s.task === 'T-0100' && s.declared && JSON.stringify(s.allowed) === JSON.stringify(['web/src/app/(auth)/**', 'web/lib/a.ts', 'web/tests/a.test.ts'])) || s;
  });
  t('scope-guard: glob matching', () => {
    const g = ['web/src/app/(auth)/**', 'web/lib/a.ts', 'docs/'];
    const ok = ['web/src/app/(auth)/x/page.tsx', 'web/lib/a.ts', 'docs/a/b.md'].every(p => SG.inScope(p, g));
    const no = ['web/src/app/x.tsx', 'web/lib/a.tsx', 'web/lib/b.ts', 'project-management/TASK_REGISTRY.md'].every(p => !SG.inScope(p, g));
    return (ok && no) || [ok, no];
  });
  t('mcp-policy: tiers for representative tools', () => {
    const want = {
      mcp__github__create_pull_request: 'approve', mcp__github__create_issue: 'approve', mcp__github__add_issue_comment: 'approve',
      mcp__slack__send_message: 'approve', mcp__db__delete_rows: 'approve', mcp__github__get_pull_request_comments: 'auto',
      mcp__github__list_issues: 'auto', mcp__github__create_branch: 'record', mcp__playwright__browser_click: 'record',
      mcp__ccd_turn__update_plan: 'auto', mcp__x__frobnicate: 'record', mcp__stripe__create_refund: 'approve',
    };
    const bad = Object.entries(want).filter(([k, v]) => MP.classify(k).tier !== v).map(([k, v]) => `${k}: ${MP.classify(k).tier} (want ${v})`);
    return bad.length === 0 || bad;
  });
  if (fs.existsSync(SETTINGS)) {
    const { integrity } = require('./pm-integrity');
    const hostFixture = mutate => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-t0059-int-'));
      fs.cpSync(HOOKS, path.join(root, '.claude', 'hooks'), { recursive: true });
      const s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
      if (mutate) mutate(s, root);
      w(root, '.claude/settings.json', JSON.stringify(s, null, 2));
      return root;
    };
    t('integrity: a copy of the installed hooks + settings passes (incl. smoke tests)', () => { const r = integrity(hostFixture()); return r.ok || r.problems; });
    t('integrity: unregistered edit-pre hook fails', () => {
      const r = integrity(hostFixture(s => { s.hooks.PreToolUse = s.hooks.PreToolUse.filter(g => !JSON.stringify(g).includes('edit-pre')); }), { noSmoke: true });
      return r.problems.some(p => /PreToolUse does not run policy-hooks\.js edit-pre/.test(p)) || r.problems;
    });
    t('integrity: narrowed pre-tool matcher fails', () => {
      const r = integrity(hostFixture(s => { s.hooks.PreToolUse[0].matcher = 'Bash'; }), { noSmoke: true });
      return r.problems.some(p => /matcher does not cover PowerShell/.test(p)) || r.problems;
    });
    t('integrity: disableAllHooks fails', () => {
      const r = integrity(hostFixture(s => { s.disableAllHooks = true; }), { noSmoke: true });
      return r.problems.some(p => /disableAllHooks/.test(p)) || r.problems;
    });
    t('integrity: missing guard-launcher.js fails', () => {
      const r = integrity(hostFixture((s, root) => fs.rmSync(path.join(root, '.claude', 'hooks', 'guard-launcher.js'))));
      return r.problems.some(p => /hook file missing: \.claude\/hooks\/guard-launcher\.js/.test(p)) || r.problems;
    });
    t('integrity: a broken lib module is caught by the smoke tests', () => {
      const r = integrity(hostFixture((s, root) => fs.writeFileSync(path.join(root, '.claude', 'hooks', 'lib', 'shell-rules.js'), "'use strict';\nmodule.exports = { SHELL_RULES: [] };\n")));
      return r.problems.some(p => /smoke: guard-launcher\.js pre-tool returned/.test(p)) || r.problems;
    });
  }
} else console.log('SKIP hook tests: .claude/hooks not installed next to this skill');

// ---------- G3 regressions (docs/security/g3-t0059.md) ----------
t('G3 M-5: a row for a part of the task does not satisfy a whole-task gate', () => {
  const rg = GATES_OK.replace('| T-0100 | G3 | PASSED | 2026-12-03 | security-engineer | docs/g3.md |', '| T-0100 (increment E) | G3 | PASSED | 2026-12-03 | security-engineer | docs/g3.md |');
  return has(pm(fixture({ relgates: rg }), ['release-ready', 'T-0100']), /G3: listed for T-0100 in the registry but no result recorded/);
});
t('G3 M-5: a later narrow PASS by another verifier name does not hide a FAIL', () => {
  const rg = GATES_OK.replace('| T-0100 | G4 | PASSED | 2026-12-03 | qa-engineer | qa/evidence/T-0100/report.md |',
    '| T-0100 | G4 | FAILED | 2026-12-03 | qa-engineer | qa/evidence/T-0100/report.md |\n| T-0100 | G4 | PASSED | 2026-12-04 | accessibility-compliance | qa/evidence/T-0100/report.md |');
  return pm(fixture({ relgates: rg }), ['release-ready', 'T-0100']).code === 1;
});
t('G3 M-6: PASSED WITH CONDITIONS is not releasable', () => has(pm(fixture({ relgates: GATES_OK.replace('| G3 | PASSED |', '| G3 | PASSED WITH CONDITIONS (C-1 open) |') }), ['release-ready', 'T-0100']), /G3: PASSED WITH CONDITIONS.*conditions still open/));
t('G3 M-6: evidence path outside the repo or an empty directory is refused', () => {
  const root = fixture({ relgates: GATES_OK.replace('docs/g3.md', 'docs/empty/').replace('qa/evidence/T-0100/report.md', 'docs/../../outside.md') });
  fs.mkdirSync(path.join(root, 'docs', 'empty'), { recursive: true });
  const r = pm(root, ['release-ready', 'T-0100']);
  return (has(r, /G3: evidence file not found, outside the repo, or an empty directory: docs\/empty/) === true && has(r, /G4: evidence file not found, outside the repo/) === true) || r.json.problems;
});
t('G3 M-6: words and dates are not commits; a SHA must exist in git', () => {
  const root = fixture({ relgates: GATES_OK.replace('| docs/g3.md |', '| defaced 20261212 |') });
  return has(pm(root, ['release-ready', 'T-0100']), /G3: evidence "defaced 20261212" names no existing file or commit/);
});
t('G3 L-1: R-0231 is not R-023; "rejected" is not acceptance', () => {
  const risks = '| R-023 | 2026-12-01 | Big thing | M | H | security-engineer | later | OPEN |\n';
  const a = pm(fixture({ risks, relgates: GATES_OK.replace('approved in chat;', 'approved in chat; Accepted risks: R-0231;') }), ['release-ready', 'T-0100']);
  const b = pm(fixture({ risks, relgates: GATES_OK.replace('approved in chat;', 'approved in chat; Accepted risks: rejected R-023;') }), ['release-ready', 'T-0100']);
  return (a.code === 1 && b.code === 1) || [a.json.problems, b.json.problems];
});
t('G3 I-3: a BLOCKED is not handled by an unrelated "resolved" note', () => {
  const { terminalCheck } = require('./pm-terminal');
  const reg = REG('IN_PROGRESS').replace('| moved\n', '| moved\n- 2026-12-05 | T-0100 | IN_PROGRESS | orchestrator | review comment resolved\n');
  const r = terminalCheck(fixture({ reg, journal: J(['2026-12-04 — T-0100 — BLOCKED waiting on keys']) }));
  return r.errors.length === 1 || r;
});
t('G3 L-5: graph-scan-safe ids differ between runs (keyed hash)', () => {
  const root = fixture();
  w(root, 'g.json', JSON.stringify({ phone: '052-123-4567' }));
  const run = () => JSON.parse(spawnSync(process.execPath, [path.join(DIR, 'graph-scan-safe.js'), path.join(root, 'g.json'), '--json'], { encoding: 'utf8' }).stdout).findings[0].id;
  return run() !== run();
});
if (fs.existsSync(path.join(HOOKS, 'lib', 'scope-guard.js'))) {
  const SG = require(path.join(HOOKS, 'lib', 'scope-guard.js'));
  const MP = require(path.join(HOOKS, 'lib', 'mcp-policy.js'));
  t('G3 M-2: parsing never widens the scope', () => {
    const cases = [
      ['Allowed files:\n- web/a.ts\n- Not allowed: web/**, .claude/**', ['web/a.ts']],
      ['Allowed files: web/x/** (read-only), docs/a.md', ['docs/a.md']],
      ['Allowed files: **, *, /, ., web, web/, ../x.md, C:/x.md', []],
      ['> Allowed files: web/**', null],
      ['Allowed files: a/b.md\nAllowed files: web/**', null],
    ];
    const bad = cases.filter(([p, want]) => { const s = SG.parseScope('Task ID: T-0100\n' + p); return want === null ? s.declared : JSON.stringify(s.allowed) !== JSON.stringify(want); });
    return bad.length === 0 || bad.map(b => [b[0], SG.parseScope('Task ID: T-0100\n' + b[0])]);
  });
  t('G3 L-4: glob matching stays fast on many wildcards', () => { const t0 = Date.now(); SG.inScope('a/' + 'b/'.repeat(40) + 'c.ts', ['a/**/*/**/*/**/x.ts']); return Date.now() - t0 < 200; });
  t('G3 M-3: read prefixes do not hide approve verbs; added verbs ask', () => {
    const bad = ['mcp__a__read_and_reply', 'mcp__a__list_then_archive', 'mcp__gh__createPR', 'mcp__gh__approve_pull_request', 'mcp__a__unpublish', 'mcp__a__undeploy', 'mcp__a__revert', 'mcp__a__cancel', 'mcp__a__terminate', 'mcp__a__disable', 'mcp__a__install', 'mcp__a__export', 'mcp__a__invoke', 'mcp__a__buy']
      .filter(n => MP.classify(n).tier !== 'approve');
    return bad.length === 0 || bad;
  });
  t('G3 M-1: several open scopes of one type ask; a closed scope is not used', () => {
    const root = fixture();
    const now = Date.now();
    w(root, 'project-management/logs/scopes.jsonl', [
      { kind: 'scope', ts: new Date(now - 60000).toISOString(), tool_use_id: 'tu1', subagent_type: 'developer', task: 'T-0101', declared: true, allowed: ['web/src/**'] },
      { kind: 'scope', ts: new Date(now - 30000).toISOString(), tool_use_id: 'tu2', subagent_type: 'developer', task: 'T-0102', declared: true, allowed: ['docs/x.md'] },
    ].map(x => JSON.stringify(x)).join('\n') + '\n');
    const prev = process.env.CLAUDE_PROJECT_DIR; process.env.CLAUDE_PROJECT_DIR = root;
    try {
      const edit = f => SG.editPre({ tool_name: 'Edit', agent_type: 'developer', cwd: root, tool_input: { file_path: path.join(root, f) } });
      const ask = r => !!r && r.hookSpecificOutput.permissionDecision === 'ask';
      const a = edit('web/src/a.ts'), b = edit('docs/x.md');   // two open scopes of one type: ambiguous → both ask
      fs.appendFileSync(path.join(root, 'project-management/logs/scopes.jsonl'), JSON.stringify({ kind: 'close', tool_use_id: 'tu2', subagent_type: 'developer' }) + '\n');
      const c = edit('web/src/a.ts'), d = edit('docs/x.md');   // tu2 closed → only T-0101 open: its file passes, the other asks
      return (ask(a) && ask(b) && c === null && ask(d)) || [a, b, c, d];
    } finally { if (prev === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = prev; }
  });
  if (fs.existsSync(SETTINGS)) {
    const { integrity } = require('./pm-integrity');
    const hostFixture = mutate => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-t0059-int-'));
      fs.cpSync(HOOKS, path.join(root, '.claude', 'hooks'), { recursive: true });
      const s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
      if (mutate) mutate(s, root);
      w(root, '.claude/settings.json', JSON.stringify(s, null, 2));
      return root;
    };
    t('G3 M-4: an "echo policy-hooks.js edit-pre" command is not a registration', () => {
      const r = integrity(hostFixture(s => { for (const g of s.hooks.PreToolUse) for (const h of g.hooks) if (h.command.includes('edit-pre')) h.command = 'echo policy-hooks.js edit-pre'; }), { noSmoke: true });
      return r.problems.some(p => /PreToolUse does not run policy-hooks\.js edit-pre/.test(p)) || r.problems;
    });
    t('G3 M-4: an invalid policy regex is caught (error-path ask is not a pass)', () => {
      const r = integrity(hostFixture((s, root) => { const f = path.join(root, '.claude/hooks/mcp-action-policy.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.rules[1].pattern = '(('; fs.writeFileSync(f, JSON.stringify(j)); }));
      return r.problems.some(p => /asked through its error path/.test(p)) || r.problems;
    });
    t('G3 M-4: a policy stripped to default auto is caught', () => {
      const r = integrity(hostFixture((s, root) => { const f = path.join(root, '.claude/hooks/mcp-action-policy.json'); fs.writeFileSync(f, JSON.stringify({ version: 1, default: 'auto', rules: [] })); }));
      return (r.problems.some(p => /is not stopped by the policy/.test(p)) && r.problems.some(p => /default tier is auto/.test(p))) || r.problems;
    });
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
