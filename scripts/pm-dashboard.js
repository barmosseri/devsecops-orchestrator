'use strict';
// Management dashboard (T-0035): generated on demand from the project records only — never stored, never
// hand-edited, no estimated percentages. Sources: TASK_REGISTRY.md, PROJECT_STATUS.md, RELEASE_GATES.md,
// RISK_REGISTER.md, agents/*.md journals.
const R = require('./pm-records');

const STALE_DAYS = 7;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const count = (arr, key) => arr.reduce((m, x) => { const k = key(x); m[k] = (m[k] || 0) + 1; return m; }, {});

function dashboard(root, today = new Date().toISOString().slice(0, 10)) {
  const reg = R.parseRegistry(root);
  if (!reg) return { ok: false, error: 'TASK_REGISTRY.md not found' };
  const history = R.parseHistory(reg);
  const lastLine = {};
  for (const h of history) lastLine[h.id] = h;
  const open = reg.tasks.filter(t => R.OPEN.includes(t.status));
  const byId = new Map(reg.tasks.map(t => [t.id, t]));

  const dependents = {};
  for (const t of open) for (const d of t.dependsOn) (dependents[d] = dependents[d] || []).push(t.id);
  const critical = Object.entries(dependents)
    .filter(([id]) => byId.has(id) && R.OPEN.includes(byId.get(id).status))
    .map(([id, deps]) => ({ id, status: byId.get(id).status, priority: byId.get(id).priority, agent: byId.get(id).agent, unblocks: deps }))
    .sort((a, b) => b.unblocks.length - a.unblocks.length || a.priority.localeCompare(b.priority));

  const latestGate = {};
  for (const g of R.gateRows(root)) latestGate[g.task + ' ' + g.gate] = g;
  const gateStatus = open.filter(t => t.gateList.length).map(t => ({
    id: t.id, gates: t.gateList.map(g => `${g}=${(latestGate[t.id + ' ' + g] || {}).result || 'PENDING'}`).join(' '),
  }));

  const journals = R.parseJournals(root).filter(j => j.id).sort((a, b) => b.date.localeCompare(a.date));
  return {
    ok: true, today,
    epics: reg.epics.map(e => {
      const ts = reg.tasks.filter(t => t.epic === e.id);
      return { ...e, tasks: ts.length, done: ts.filter(t => t.status === 'COMPLETED').length, open: ts.filter(t => R.OPEN.includes(t.status)).length };
    }),
    totals: { epics: reg.epics.length, tasks: reg.tasks.length, open: open.length },
    byStatus: count(reg.tasks, t => t.status),
    byAgent: count(open, t => t.agent),
    review: reg.tasks.filter(t => ['REVIEW', 'APPROVED'].includes(t.status)).map(t => ({ id: t.id, status: t.status, agent: t.agent, reviewers: t.reviewers.join(', ') || 'NONE', title: t.title })),
    blocked: reg.tasks.filter(t => t.status === 'BLOCKED').map(t => ({ id: t.id, agent: t.agent, cause: (lastLine[t.id] || {}).note || 'no history note', since: (lastLine[t.id] || {}).date })),
    critical,
    stalled: open.filter(t => ['ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'REVIEW'].includes(t.status) && lastLine[t.id] && daysBetween(lastLine[t.id].date, today) >= STALE_DAYS)
      .map(t => ({ id: t.id, status: t.status, days: daysBetween(lastLine[t.id].date, today) })),
    milestones: R.parseMilestones(root).map(m => {
      const ts = reg.tasks.filter(t => t.milestone === m.id);
      return { ...m, tasks: ts.length, done: ts.filter(t => t.status === 'COMPLETED').length, open: ts.filter(t => R.OPEN.includes(t.status)).length };
    }),
    gateStatus,
    risks: R.openRisks(root),
    decisions: R.pendingDecisions(root),
    activity: journals.slice(0, 12).map(j => `${j.date} ${j.agent}: ${j.heading.replace(/^###\s+/, '')}`),
  };
}

function render(d) {
  if (!d.ok) return d.error;
  const L = [];
  const kv = o => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none';
  L.push(`# GetEvent management dashboard — generated ${d.today} from the project records (not stored)`);
  L.push(`Epics: ${d.totals.epics} · Tasks: ${d.totals.tasks} (${d.totals.open} open)`);
  L.push(`By status: ${kv(d.byStatus)}`);
  L.push(`Open tasks by accountable agent: ${kv(d.byAgent)}`);
  L.push('', '## Epics (tasks completed / total; decomposition)');
  d.epics.forEach(e => L.push(`- ${e.id} ${e.title} [${e.milestone}] ${e.done}/${e.tasks} done, ${e.open} open — ${e.decomposition}`));
  L.push('', '## Milestones');
  d.milestones.forEach(m => L.push(`- ${m.id} ${m.title}: ${m.status} — tasks ${m.done}/${m.tasks} done, ${m.open} open`));
  L.push('', `## Awaiting review (${d.review.length})`);
  d.review.forEach(r => L.push(`- ${r.id} [${r.status}] by ${r.agent} → reviewer: ${r.reviewers} — ${r.title}`));
  L.push('', `## Blocked (${d.blocked.length})`);
  d.blocked.forEach(b => L.push(`- ${b.id} (${b.agent}, since ${b.since}): ${b.cause}`));
  L.push('', '## Critical dependencies (open tasks that other open tasks wait on)');
  d.critical.slice(0, 10).forEach(c => L.push(`- ${c.id} [${c.status}] ${c.priority} ${c.agent} → unblocks ${c.unblocks.join(', ')}`));
  L.push('', `## Stalled (no status change for ≥ ${STALE_DAYS} days; no deadlines are defined in the registry)`);
  L.push(d.stalled.length ? d.stalled.map(s => `- ${s.id} [${s.status}] ${s.days} days`).join('\n') : '- none');
  L.push('', '## Release gate status (open tasks; latest recorded result per gate)');
  d.gateStatus.forEach(g => L.push(`- ${g.id}: ${g.gates}`));
  L.push('', `## Open risks (${d.risks.length})`);
  d.risks.forEach(r => L.push(`- ${r.id} [L${r.likelihood}/I${r.impact}] ${r.owner}: ${r.description}`));
  L.push('', `## Decisions pending the user (${d.decisions.length})`);
  d.decisions.forEach(x => L.push(`- ${x}`));
  L.push('', '## Recent agent activity (journals)');
  d.activity.forEach(a => L.push(`- ${a}`));
  return L.join('\n');
}

module.exports = { dashboard, render };
