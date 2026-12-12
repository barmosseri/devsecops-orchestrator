'use strict';
// Cross-record consistency checks (T-0035): registry ↔ agent definitions ↔ journals ↔ gates ↔ milestones ↔ epics.
// Rules that predate T-0035 (lifecycle transitions, schema fields, evidence references) are enforced as errors
// from T-0035 on; earlier tasks are reported as a single grandfathered warning instead of rewriting history.
const fs = require('fs');
const path = require('path');
const R = require('./pm-records');

const STRICT_FROM = 35;
const num = id => parseInt(id.slice(2), 10);
const TRANSITIONS = {
  PLANNED: ['ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'CANCELLED'],
  ASSIGNED: ['IN_PROGRESS', 'BLOCKED', 'CANCELLED', 'PLANNED'],
  IN_PROGRESS: ['BLOCKED', 'REVIEW', 'CANCELLED', 'ASSIGNED'],
  BLOCKED: ['IN_PROGRESS', 'ASSIGNED', 'PLANNED', 'REVIEW', 'CANCELLED'],
  REVIEW: ['APPROVED', 'REJECTED', 'IN_PROGRESS', 'BLOCKED'],
  APPROVED: ['COMPLETED', 'REVIEW'],
  REJECTED: ['IN_PROGRESS', 'ASSIGNED', 'PLANNED', 'CANCELLED'],
  COMPLETED: [], CANCELLED: [],
};
const ACTIVE = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS'];
const EVIDENCE_REF = /\b[0-9a-f]{7,40}\b|[\w.-]+\/[\w./-]+|\.(md|js|ts|json|txt|log)\b|pm\.js|qa\/evidence/i;

function cycles(tasks) {
  const deps = new Map(tasks.map(t => [t.id, t.dependsOn]));
  const state = new Map(), found = [];
  const visit = (id, stack) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) { found.push([...stack.slice(stack.indexOf(id)), id].join(' → ')); return; }
    state.set(id, 1);
    for (const d of deps.get(id) || []) if (deps.has(d)) visit(d, [...stack, id]);
    state.set(id, 2);
  };
  for (const id of deps.keys()) visit(id, []);
  return [...new Set(found)];
}

function syncCheck(root) {
  const errors = [], warnings = [];
  const reg = R.parseRegistry(root);
  if (!reg) return { errors: ['TASK_REGISTRY.md not found'], warnings };
  const byId = new Map(reg.tasks.map(t => [t.id, t]));
  const epicIds = new Set(reg.epics.map(e => e.id));
  const milestones = R.parseMilestones(root);
  const msIds = new Set(milestones.map(m => m.id));
  const history = R.parseHistory(reg);

  for (const t of reg.tasks) {
    const strict = num(t.id) >= STRICT_FROM;
    const open = R.OPEN.includes(t.status);
    // ownership: exactly one accountable owner that exists
    if (/,/.test(t.agent)) errors.push(`${t.id}: more than one accountable agent ("${t.agent}") — assign exactly one`);
    else if (!R.OWNERS.includes(t.agent)) errors.push(`${t.id}: assigned to nonexistent agent "${t.agent}"`);
    else if (R.SPECIALISTS.includes(t.agent) && !fs.existsSync(path.join(root, '.claude', 'agents', t.agent + '.md'))) errors.push(`${t.id}: agent definition .claude/agents/${t.agent}.md missing`);
    for (const r of [...t.reviewers, ...t.supporting]) if (!R.REVIEWERS.includes(r)) errors.push(`${t.id}: unknown reviewer/supporting agent "${r}"`);
    if (t.reviewers.includes(t.agent)) errors.push(`${t.id}: accountable agent ${t.agent} is also its reviewer — review must be independent`);
    // schema fields (required for open tasks and every task from T-0035 on, once the registry has an Epics table)
    if (reg.hasEpics && (open || strict)) {
      if (t.columns < 11) errors.push(`${t.id}: row lacks Epic / Milestone / Reviewer / Supporting columns`);
      else {
        if (!epicIds.has(t.epic)) errors.push(`${t.id}: epic "${t.epic}" not in the Epics table`);
        if (milestones.length && !msIds.has(t.milestone)) errors.push(`${t.id}: milestone "${t.milestone}" not in PROJECT_STATUS "Current milestones"`);
      }
    }
    if (['REVIEW', 'APPROVED'].includes(t.status) && !t.reviewers.length) errors.push(`${t.id}: ${t.status} without an assigned reviewer`);
    // dependencies
    for (const d of t.dependsOn) if (!byId.has(d)) errors.push(`${t.id}: depends on ${d}, which is not in the registry`);
    if (strict && ['IN_PROGRESS', 'REVIEW', 'APPROVED', 'COMPLETED'].includes(t.status)) {
      const unmet = t.dependsOn.filter(d => byId.has(d) && !['COMPLETED', 'APPROVED', 'REVIEW'].includes(byId.get(d).status));
      const waived = /^Dependency waiver:\s*\S/m.test(R.taskDetails(reg.text, t.id) || '');
      if (unmet.length && !waived) warnings.push(`${t.id}: ${t.status} while dependencies are not done: ${unmet.join(', ')} (record a waiver in the task details if intended)`);
    }
    // evidence for completion
    if (t.status === 'COMPLETED' && strict) {
      const det = R.taskDetails(reg.text, t.id) || '';
      const v = (det.match(/^Validation:(.*)$/m) || [])[1] || '';
      if (!EVIDENCE_REF.test(v)) errors.push(`${t.id}: COMPLETED but its Validation names no evidence (commit, file path, qa/evidence/…, pm.js output)`);
    }
  }
  for (const c of cycles(reg.tasks)) errors.push(`circular dependency: ${c}`);

  // lifecycle transitions
  const last = {}, legacy = new Set();
  for (const h of history) {
    if (!R.STATUSES.includes(h.status)) { errors.push(`history line for ${h.id}: invalid status "${h.status}"`); continue; }
    const strict = num(h.id) >= STRICT_FROM;
    const prev = last[h.id];
    const bad = prev ? (prev !== h.status && !TRANSITIONS[prev].includes(h.status)) : h.status !== 'PLANNED';
    if (bad) {
      const msg = prev ? `${h.id}: invalid transition ${prev} → ${h.status} (${h.date})` : `${h.id}: first history line is ${h.status}, expected PLANNED`;
      if (strict) errors.push(msg); else legacy.add(h.id);
    }
    last[h.id] = h.status;
  }
  if (legacy.size) warnings.push(`grandfathered lifecycle shortcuts before T-00${STRICT_FROM} (not rewritten): ${[...legacy].join(', ')}`);

  // journals ↔ registry
  const journals = R.parseJournals(root);
  const lastByTask = {};
  for (const j of journals) {
    for (const id of j.ids) if (!byId.has(id) && !reg.allIds.includes(id)) errors.push(`${j.file}: references ${id}, which is not in TASK_REGISTRY.md`);
    if (j.id) lastByTask[j.file + '|' + j.id] = j;
  }
  for (const j of Object.values(lastByTask)) {
    const t = byId.get(j.id);
    if (!t) continue;
    if (j.kind === 'DONE' && ACTIVE.includes(t.status)) errors.push(`${j.id}: ${j.agent} journal says DONE (${j.date}) but the registry says ${t.status} — move it to REVIEW`);
    if (j.kind === 'BLOCKED' && ACTIVE.includes(t.status)) errors.push(`${j.id}: ${j.agent} journal says BLOCKED (${j.date}) but the registry says ${t.status} — record BLOCKED and the resolution needed`);
    if (j.kind === 'START' && t.status === 'PLANNED') warnings.push(`${j.id}: ${j.agent} started (${j.date}) but the registry still says PLANNED`);
  }

  // release gates ↔ tasks ↔ milestones
  const live = reg.tasks.filter(t => t.status !== 'CANCELLED');
  for (const g of R.gateRows(root)) {
    if (!byId.has(g.task)) errors.push(`RELEASE_GATES: row for ${g.task}, which is not in the registry`);
    else if (!byId.get(g.task).gateList.includes(g.gate)) warnings.push(`RELEASE_GATES: ${g.task} ${g.gate} recorded but the task's Gates column does not list ${g.gate}`);
  }
  for (const g of R.GATES) if (!live.some(t => t.gateList.includes(g))) errors.push(`gate ${g} is not mapped to any task`);
  for (const m of milestones) {
    const inM = live.filter(t => t.milestone === m.id);
    const planned = m.status !== 'NOT PLANNED';
    const need = (m.gates.match(/G[1-6]/g) || []);
    const range = m.gates.match(/G([1-6])\s*[–-]\s*G([1-6])/);
    if (range) for (let i = +range[1]; i <= +range[2]; i++) need.push('G' + i);
    const gaps = [...new Set(need)].filter(g => !inM.some(t => t.gateList.includes(g)));
    const msg = !inM.length ? `milestone ${m.id} has no tasks` : gaps.length ? `milestone ${m.id}: gates ${gaps.join(' ')} not mapped to any of its tasks` : null;
    if (msg) (planned ? errors : warnings).push(msg);
  }

  // epics: requirements must have implementation and verification tasks
  for (const e of reg.epics) {
    const tasks = live.filter(t => t.epic === e.id);
    const verified = tasks.some(t => t.gateList.some(g => ['G3', 'G4', 'G5'].includes(g)) || ['qa-engineer', 'security-engineer'].includes(t.agent)
      || t.reviewers.some(r => ['qa-engineer', 'security-engineer'].includes(r)));
    if (e.decomposition === 'DECOMPOSED') {
      if (!tasks.length) errors.push(`epic ${e.id} is DECOMPOSED but has no tasks`);
      else if (!verified) errors.push(`epic ${e.id} has no verification task (G3/G4/G5, QA or Security)`);
    } else warnings.push(`epic ${e.id} (${e.title}) not decomposed yet — requirement without tasks (milestone ${e.milestone})`);
    if (milestones.length && !msIds.has(e.milestone)) errors.push(`epic ${e.id}: milestone "${e.milestone}" not defined`);
  }
  semanticCheck(root, history, errors);
  return { errors, warnings };
}

// Semantic freshness (T-0056): the session-start documents must not describe a state the records have moved past.
// Deterministic — compared with the latest registry history date, never the wall clock.
const STALE_DAYS = 2;
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

function semanticCheck(root, history, errors) {
  const latest = history.map(h => h.date).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop();
  const status = R.read(root, 'project-management/PROJECT_STATUS.md');
  const orch = R.read(root, 'project-management/ORCHESTRATOR.md');
  const snapshot = status ? R.section(status, 'Current snapshot') : [];
  const prioLines = orch ? R.section(orch, 'Current priorities') : [];
  const updIdx = prioLines.findIndex(l => /Updated \d{4}-\d{2}-\d{2}/.test(l));
  const current = [];
  if (updIdx >= 0) for (let i = updIdx + 1; i < prioLines.length && prioLines[i].trim(); i++) current.push(prioLines[i]);

  // 1. freshness of PROJECT_STATUS "Current snapshot" and ORCHESTRATOR "Current priorities"
  const snapDate = (snapshot.join('\n').match(/Last updated:\s*(\d{4}-\d{2}-\d{2})/) || [])[1];
  const prioDate = updIdx >= 0 ? prioLines[updIdx].match(/(\d{4}-\d{2}-\d{2})/)[1] : null;
  if (latest) {
    for (const [what, d] of [['PROJECT_STATUS "Current snapshot"', snapDate], ['ORCHESTRATOR "Current priorities"', prioDate]]) {
      if (status && what.startsWith('PROJECT') && !d) errors.push(`${what} has no "Last updated: YYYY-MM-DD" line`);
      else if (orch && what.startsWith('ORCH') && !d) errors.push(`${what} has no "Updated YYYY-MM-DD" line`);
      else if (d && days(d, latest) > STALE_DAYS) errors.push(`STALE: ${what} dated ${d}, but the registry records activity through ${latest} — rewrite it from the records before a session relies on it`);
    }
  }

  // 2. a current priority still waiting on work the registry records as merged, COMPLETED or CANCELLED
  for (const line of current) {
    if (!/await|pending|next|then/i.test(line)) continue;
    const ids = line.match(/T-\d{4}/g) || [];
    const incs = [...line.matchAll(/increment ([A-Z])\b/g)].map(m => m[1]);
    for (const id of ids.slice(0, 1)) {
      const later = history.filter(h => h.id === id);   // stale however old the merge is
      for (const L of incs) {
        const hit = later.find(h => new RegExp(`increment ${L}\\b[^.;]*\\b(merged|report received)|merged[^.;]*\\bincrement ${L}\\b`, 'i').test(h.note));
        if (hit) errors.push(`STALE: ORCHESTRATOR current priority waits on ${id} increment ${L}, but the registry records it merged on ${hit.date} — update "Current priorities"`);
      }
      const done = later.find(h => ['COMPLETED', 'CANCELLED'].includes(h.status));
      if (done) errors.push(`STALE: ORCHESTRATOR current priority names ${id}, which the registry records ${done.status} on ${done.date}`);
    }
  }

  // 3. worker count stated in the session-start documents matches .claude/agents/
  const dir = path.join(root, '.claude', 'agents');
  if (!fs.existsSync(dir)) return;
  const n = fs.readdirSync(dir).filter(f => R.SPECIALISTS.includes(f.replace(/\.md$/, ''))).length;
  const orchPre = orch ? orch.split(/\r?\n## /)[0] : '';
  const sources = [
    ['CLAUDE.md', R.read(root, 'CLAUDE.md') || ''],
    ['ORCHESTRATOR.md (preamble)', orchPre],
    ['PROJECT_STATUS.md (Current snapshot)', snapshot.join('\n')],
    ['SKILL.md', R.read(root, '.claude/skills/devsecops-orchestrator/SKILL.md') || ''],
  ];
  const re = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})\s+(?:specialist\s+)?(subagents|workers|specialist agents|specialists)\b/gi;
  for (const [file, text] of sources) {
    for (const m of text.matchAll(re)) {
      const k = NUMBERS[m[1].toLowerCase()] || parseInt(m[1], 10);
      if (k !== n) errors.push(`STALE: ${file} says "${m[0]}" but .claude/agents/ defines ${n} workers`);
    }
  }
}

module.exports = { syncCheck, TRANSITIONS, STRICT_FROM, STALE_DAYS };
