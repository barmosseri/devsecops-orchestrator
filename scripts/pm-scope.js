'use strict';
// Scope audit (T-0059): `pm.js scope-audit <id>` compares the files a task's workers changed with the
// "Allowed files:" recorded from their briefs (logs written by the hooks: scopes.jsonl, delegations.jsonl,
// changes.jsonl, scope-violations.jsonl). The real-time check is .claude/hooks/lib/scope-guard.js; this is the
// after-the-fact review for the orchestrator's integration step. Edits made through shell commands are not in
// changes.jsonl — compare `git diff --name-only` of the worker's branch with the scope as well.
const R = require('./pm-records');

const DEFAULTS = {
  'security-engineer': ['agents/SECURITY_ENGINEER.md', 'project-management/SECURITY_STATUS.md'],
  'operations-engineer': ['agents/OPERATIONS_ENGINEER.md'], 'developer': ['agents/DEVELOPER.md'], 'optimizer': ['agents/OPTIMIZER.md'],
  'ui-ux-designer': ['agents/UI_UX_DESIGNER.md'], 'qa-engineer': ['agents/QA_ENGINEER.md', 'project-management/QA_STATUS.md'],
  'regulatory-compliance': ['agents/REGULATORY_COMPLIANCE_OFFICER.md', 'project-management/REGULATORY_COMPLIANCE_STATUS.md'],
  'seo-specialist': ['agents/SEO_SPECIALIST.md', 'project-management/SEO_STATUS.md'],
  'accessibility-compliance': ['agents/ACCESSIBILITY_COMPLIANCE_OFFICER.md', 'project-management/ACCESSIBILITY_STATUS.md'],
};
const COMMON = ['project-management/AGENT_COMMUNICATION.md'];

// same matcher as .claude/hooks/lib/scope-guard.js
// linear wildcard match (two pointers with backtrack to the last "*"; G3 L-4 re-check)
function segMatch(pat, s) {
  pat = pat.toLowerCase(); s = s.toLowerCase();
  let p = 0, i = 0, star = -1, mark = 0;
  while (i < s.length) {
    if (p < pat.length && (pat[p] === '?' || pat[p] === s[i])) { p++; i++; }
    else if (p < pat.length && pat[p] === '*') { star = p++; mark = i; }
    else if (star >= 0) { p = star + 1; i = ++mark; }
    else return false;
  }
  while (p < pat.length && pat[p] === '*') p++;
  return p === pat.length;
}
function globMatch(g, p, gi = 0, pi = 0, budget = { n: 2000 }) {
  if (--budget.n < 0) return false;
  if (gi === g.length) return pi === p.length;
  if (g[gi] === '**') { for (let k = pi; k <= p.length; k++) if (globMatch(g, p, gi + 1, k, budget)) return true; return false; }
  return pi < p.length && segMatch(g[gi], p[pi]) && globMatch(g, p, gi + 1, pi + 1, budget);
}
function inScope(rel, globs) {
  const p = rel.toLowerCase();
  return globs.some(g => {
    const gl = g.toLowerCase().replace(/^\.\//, '');
    if (gl.endsWith('/')) return p.startsWith(gl);
    if (!/[*?]/.test(gl)) return p === gl || p.startsWith(gl + '/');
    return globMatch(gl.split('/'), p.split('/'));
  });
}
const stripWorktree = rel => rel.replace(/^\.claude\/worktrees\/[^/]+\//i, '');
function readJsonl(root, file) {
  const t = R.read(root, 'project-management/logs/' + file);
  if (!t) return [];
  return t.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function scopeAudit(root, id) {
  if (!/^T-\d{4}$/.test(id || '')) return { ok: false, problems: ['usage: scope-audit T-0001'], warnings: [] };
  const problems = [], warnings = [];
  const scopes = readJsonl(root, 'scopes.jsonl').filter(s => s.task === id);
  const dels = readJsonl(root, 'delegations.jsonl').filter(d => d.task === id && d.agent_id && !d.launch_failed);
  if (!scopes.length) problems.push(`no scope recorded for ${id} (scopes.jsonl is written by policy-hooks.js agent-pre from T-0059 on)`);
  for (const s of scopes.filter(s => !s.declared)) problems.push(`${s.ts} ${s.subagent_type}: brief had no "Allowed files:" line`);
  const ids = new Set(dels.map(d => String(d.agent_id).replace(/\?$/, '')));
  const changes = readJsonl(root, 'changes.jsonl').filter(c => c.agent_id && ids.has(String(c.agent_id).replace(/\?$/, '')));
  const files = {};
  for (const c of changes) {
    const rel = stripWorktree(String(c.file || ''));
    if (!rel || rel.startsWith('..')) continue;
    const agent = c.agent;
    const globs = [...(DEFAULTS[agent] || []), ...COMMON, ...scopes.filter(s => s.subagent_type === agent).flatMap(s => s.allowed || [])];
    files[rel] = files[rel] || { agent, inScope: inScope(rel, globs) };
  }
  const outside = Object.entries(files).filter(([, v]) => !v.inScope).map(([f, v]) => `${v.agent}: ${f}`);
  outside.forEach(o => problems.push('changed outside scope — ' + o));
  const violations = readJsonl(root, 'scope-violations.jsonl').filter(v => v.task && String(v.task).split(', ').includes(id));
  violations.forEach(v => warnings.push(`guard prompted at ${v.ts}: ${v.kind} ${v.agent || v.subagent_type} ${v.file || ''}`.trim()));
  if (!dels.length) warnings.push('no completed launch with an agent id recorded for this task; changes by foreground agents in progress are not attributed yet');
  return { ok: problems.length === 0, task: id, scopes: scopes.map(s => ({ ts: s.ts, agent: s.subagent_type, allowed: s.allowed })), changed: Object.keys(files), outside, problems, warnings,
    note: 'Edit-tool changes only; compare git diff --name-only of the worker branch with the scope for shell-made changes.' };
}

module.exports = { scopeAudit, inScope };
