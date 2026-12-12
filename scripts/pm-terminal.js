'use strict';
// Unhandled terminal journal events (T-0059). ADDITIVE to pm-sync.js, which compares only the LAST journal
// heading per agent and task: a DONE followed by a PROGRESS hides the DONE there. Here every DONE and BLOCKED
// entry is an open event until the registry history shows it was handled on or after its date:
//   DONE    → a history line REVIEW / APPROVED / COMPLETED / REJECTED / CANCELLED / BLOCKED
//   BLOCKED → a history line BLOCKED / CANCELLED, or a line whose note says the block was resolved
// An unhandled event is an error when the task is still PLANNED / ASSIGNED / IN_PROGRESS and its number is
// >= STRICT_FROM (same cut-over as pm-sync); otherwise a warning. Dates are day-granular, so a same-day
// history line counts as handling the event.
const R = require('./pm-records');

const STRICT_FROM = 35;
const ACTIVE = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS'];
const HANDLES = {
  DONE: h => ['REVIEW', 'APPROVED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'BLOCKED'].includes(h.status),
  // G3 I-3: a note counts only if it says the block was resolved, not any "resolved"
  BLOCKED: h => ['BLOCKED', 'CANCELLED'].includes(h.status) || /\bunblock(ed|s)?\b|\bblock(er|ed)? (resolved|cleared|lifted)\b/i.test(h.note || ''),
};

function terminalCheck(root) {
  const errors = [], warnings = [], open = [];
  const reg = R.parseRegistry(root);
  if (!reg) return { errors, warnings, open };
  const byId = new Map(reg.tasks.map(t => [t.id, t]));
  const history = R.parseHistory(reg);
  for (const j of R.parseJournals(root)) {
    if (!j.id || !HANDLES[j.kind]) continue;
    const t = byId.get(j.id);
    if (!t) continue;
    const handled = history.some(h => h.id === j.id && h.date >= j.date && HANDLES[j.kind](h));
    if (handled) continue;
    const ev = { task: j.id, agent: j.agent, kind: j.kind, date: j.date, registry: t.status };
    open.push(ev);
    const msg = `${j.id}: ${j.agent} journal recorded ${j.kind} on ${j.date}, and no registry history line on or after that date handles it (registry: ${t.status})`
      + (j.kind === 'DONE' ? ' — move it to REVIEW' : ' — record BLOCKED and the resolution needed');
    if (ACTIVE.includes(t.status) && parseInt(j.id.slice(2), 10) >= STRICT_FROM) errors.push('UNHANDLED: ' + msg);
    else if (ACTIVE.includes(t.status)) warnings.push('unhandled (grandfathered): ' + msg);
  }
  // one warning line per task + agent (repeated grandfathered events are collapsed)
  const seen = new Map();
  for (const w of warnings) { const k = w.replace(/ on \d{4}-\d{2}-\d{2}/, ''); seen.set(k, (seen.get(k) || 0) + 1); }
  return { errors, warnings: [...seen].map(([k, n]) => n > 1 ? `${k} (${n} entries)` : k), open };
}

module.exports = { terminalCheck };
