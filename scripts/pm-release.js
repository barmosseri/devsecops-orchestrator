'use strict';
// Strict release readiness (T-0059). ADDITIVE: pm.js release-check is unchanged; `pm.js release-ready <id>`
// runs it AND the checks below, and refuses "release-ready" when anything is missing:
//   1. the Task ID exists in TASK_REGISTRY.md
//   2. the task is APPROVED or COMPLETED
//   3. every gate the registry lists for the task has a recorded result that is not NOT APPLICABLE
//   4. every PASSED gate has evidence, and every file path the evidence names exists
//   5. G3/G4/G5 were recorded by the gate's independent verifier, never by the task's accountable agent,
//      and that verifier was actually invoked for this Task ID (delegations.jsonl, written by the hooks)
//   6. G6 names the user (authorization for deployment)
//   7. no OPEN risk with High/Critical impact in RISK_REGISTER.md, unless a G6 row by the user lists it
//      under "Accepted risks: R-xxx, ..." (mandatory legal obligations are never waivable: the regulatory
//      gate still has to pass)
// What it cannot prove: that the evidence is correct, or that an AI reviewer was right (see SKILL.md
// "Assurance limits"). It checks that the records are complete, consistent and backed by files.
const fs = require('fs');
const path = require('path');
const R = require('./pm-records');
const { spawnSync } = require('child_process');

const RELEASABLE = ['APPROVED', 'COMPLETED'];
// gate → subagent types accepted as its independent verifier (from RELEASE_GATES.md "Gate definitions")
const VERIFIERS = {
  G1: ['orchestrator', 'security-engineer'],
  G2: ['orchestrator'],
  G3: ['security-engineer'],
  G4: ['qa-engineer', 'accessibility-compliance', 'seo-specialist'],
  G5: ['regulatory-compliance', 'accessibility-compliance'],
  G6: ['orchestrator', 'user'],
};
// verifier that MUST have a passing row for the gate (others may add rows)
const REQUIRED_VERIFIER = { G3: 'security-engineer', G4: 'qa-engineer', G5: 'regulatory-compliance' };
const INDEPENDENT = ['G3', 'G4', 'G5'];
const HIGH_IMPACT = /^(H|HIGH|C|CRIT|CRITICAL)\b/i;
const PLACEHOLDER = /^(|—|-|n\/?a|tbd|todo|pending|see above|\?)$/i;
// path-like tokens in an evidence cell: dir/file, or file.ext (ignores URLs and commit SHAs)
const PATH_TOKEN = /(?:^|[\s(;,`])((?:[\w.@-]+\/)+[\w.@*-]*|[\w-]+\.(?:md|json|txt|log|js|ts|tsx|yml|yaml|html|csv|png))(?=$|[\s);,`])/g;

function readJsonl(root, file) {
  const t = R.read(root, 'project-management/logs/' + file);
  if (!t) return [];
  return t.split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// RELEASE_GATES "Log" rows whose Task cell starts with the id (e.g. "T-0022 (F01 auth pages)")
function gateRowsFor(root, id) {
  const text = R.read(root, 'project-management/RELEASE_GATES.md') || '';
  const rows = R.tableRows(R.section(text, 'Log'));
  // G3 M-5: only whole-task rows count ("T-0022"); rows for a part ("T-0022 (increment E)") are reported, not used
  return rows.filter(c => new RegExp(`^${id}(?!\\d)`).test(c[0] || ''))
    .map(c => ({
      partial: !new RegExp(`^${id}(\\s*\\(whole task\\))?$`, 'i').test((c[0] || '').trim()),
      task: (c[0] || '').trim(),
      gate: ((c[1] || '').match(/^G[1-6]/i) || [''])[0].toUpperCase(),
      label: c[1] || '', result: (c[2] || '').toUpperCase(), date: c[3] || '', by: (c[4] || '').toLowerCase(), evidence: c[5] || '',
    }))
    .filter(r => r.gate);
}

const outcome = r => /^NOT APPLICABLE/.test(r) ? 'NA' : /^PASSED/.test(r) ? 'PASSED' : /^(FAILED|BLOCKED)/.test(r) ? 'FAILED' : 'INVALID';
const byNames = by => by.split(/[,+&/]| and | then /).map(s => s.trim().replace(/\s*\(.*$/, '')).filter(Boolean);

// A token is a file claim when it starts at an existing top-level entry of the repo (docs/..., qa/...), or
// when it contains "/" and ends in a file extension. Prose with slashes ("Firefox/WebKit") and paths relative
// to an earlier one ("retest/") are not checked.
function evidencePaths(evidence, root) {
  const out = [];
  for (const m of evidence.matchAll(PATH_TOKEN)) {
    const p = m[1].replace(/[.,;:]+$/, '');
    if (/^https?:/i.test(p) || /^[\w.-]+\.(com|org|net|io|il)\//i.test(p)) continue;
    const first = p.split('/')[0];
    const anchored = p.includes('/') && root && first && fs.existsSync(path.join(root, first));
    const fileLike = p.includes('/') && /\.[A-Za-z0-9]{1,5}$/.test(p);
    if (anchored || fileLike || (!p.includes('/') && root == null)) out.push(p);
  }
  return out;
}
// G3 M-6: the path must stay inside the repo; a glob or directory counts only if it holds at least one file
function pathExists(root, p) {
  const abs = path.resolve(root, p.replace(/\*.*$/, ''));
  const relp = path.relative(root, abs);
  if (relp.startsWith('..') || path.isAbsolute(relp)) return false;
  let st; try { st = fs.statSync(abs); } catch { return false; }
  if (st.isFile()) return true;
  try { return fs.readdirSync(abs).length > 0; } catch { return false; }
}
// commit-like tokens: 7–40 hex chars with at least one letter and one digit; verified with git when available
function commitTokens(evidence) {
  return [...new Set((evidence.match(/\b[0-9a-f]{7,40}\b/g) || []).filter(t => /[a-f]/.test(t) && /\d/.test(t)))];
}
function commitExists(root, sha) {
  if (!fs.existsSync(path.join(root, '.git'))) return null;           // cannot verify (no repository)
  const r = spawnSync('git', ['-C', root, 'cat-file', '-e', sha + '^{commit}'], { encoding: 'utf8' });
  return r.status === 0;
}

function releaseReady(root, id, legacy) {
  if (!/^T-\d{4}$/.test(id || '')) return { ok: false, task: id, problems: ['usage: release-ready T-0001'], warnings: [] };
  const problems = [], warnings = [];
  // 0. the existing check, unchanged
  if (legacy) {
    const l = legacy(root, id);
    for (const p of l.problems || []) problems.push('release-check: ' + p);
  }
  // 1-2. registry
  const reg = R.parseRegistry(root);
  const task = reg ? reg.tasks.find(t => t.id === id) : null;
  if (!reg) problems.push('TASK_REGISTRY.md not found');
  else if (!task) problems.push(`${id} is not in TASK_REGISTRY.md`);
  else if (!RELEASABLE.includes(task.status)) problems.push(`${id} is ${task.status}; release needs APPROVED or COMPLETED`);

  const allRows = gateRowsFor(root, id);
  const rows = allRows.filter(r => !r.partial);
  const partial = allRows.filter(r => r.partial);
  if (partial.length) warnings.push(`${partial.length} gate row(s) for a part of ${id} ignored (${[...new Set(partial.map(r => r.task))].slice(0, 3).join('; ')}) — record a whole-task row`);
  const delegations = readJsonl(root, 'delegations.jsonl')
    .filter(d => (d.task === id || (Array.isArray(d.task_ids) && d.task_ids.includes(id))) && !d.launch_failed && !d.error && d.agent_id);
  const gates = {};
  for (const g of R.GATES) {
    const gRows = rows.filter(r => r.gate === g);
    // latest row per verifier (a later row supersedes an earlier one by the same verifier)
    const latest = {};
    for (const r of gRows) latest[byNames(r.by).sort().join('+') || r.by] = r;
    const cur = Object.values(latest);
    // G3 M-5: a FAILED/BLOCKED row stays decisive until a LATER row of the same gate (by anyone) passes
    const lastFail = gRows.map(r => outcome(r.result)).lastIndexOf('FAILED');
    if (lastFail >= 0 && !gRows.slice(lastFail + 1).some(r => outcome(r.result) === 'PASSED')) {
      const f = gRows[lastFail];
      if (!cur.includes(f)) problems.push(`${g}: ${f.result} by ${f.by} (${f.label}) has no later passing row`);
    }
    const listed = task ? task.gateList.includes(g) : false;
    if (!cur.length) { gates[g] = 'MISSING'; if (listed) problems.push(`${g}: listed for ${id} in the registry but no result recorded`); continue; }
    const outs = cur.map(r => outcome(r.result));
    gates[g] = outs.includes('FAILED') ? 'FAILED' : outs.includes('INVALID') ? 'INVALID' : outs.every(o => o === 'NA') ? 'NOT APPLICABLE' : 'PASSED';
    for (const r of cur) {
      const o = outcome(r.result);
      const who = byNames(r.by);
      if (o === 'INVALID') problems.push(`${g}: invalid result "${r.result}" (${r.label})`);
      if (o === 'FAILED') problems.push(`${g}: ${r.result} by ${r.by} (${r.label})`);
      if (o === 'NA' && listed) problems.push(`${g}: NOT APPLICABLE although the registry lists ${g} for ${id}`);
      if (o === 'PASSED') {
        // G3 M-6: open conditions are not releasable; record a later PASSED row once they are closed
        if (/WITH CONDITIONS/.test(r.result)) problems.push(`${g}: ${r.result.slice(0, 120)} by ${r.by} — conditions still open; close them and record a plain PASSED row`);
        // 4. evidence
        if (PLACEHOLDER.test(r.evidence.trim())) problems.push(`${g}: PASSED by ${r.by} without evidence`);
        else {
          const paths = evidencePaths(r.evidence, root);
          const shas = commitTokens(r.evidence);
          const shaOk = shas.filter(s => commitExists(root, s) !== false);
          for (const s of shas) { const e = commitExists(root, s); if (e === false) problems.push(`${g}: evidence commit ${s} not found in the repository`); else if (e === null) warnings.push(`${g}: commit ${s} not verified (no .git)`); }
          if (!paths.length && !shaOk.length) problems.push(`${g}: evidence "${r.evidence.slice(0, 80)}" names no existing file or commit`);
          for (const p of paths) if (!pathExists(root, p)) problems.push(`${g}: evidence file not found, outside the repo, or an empty directory: ${p}`);
        }
        // 5. verifier
        const okWho = who.filter(w => VERIFIERS[g].includes(w));
        if (!okWho.length) problems.push(`${g}: recorded by "${r.by}", who is not a verifier for ${g} (${VERIFIERS[g].join(', ')})`);
        if (INDEPENDENT.includes(g) && task && who.includes(task.agent)) problems.push(`${g}: recorded by ${task.agent}, the task's accountable agent — review must be independent`);
        if (INDEPENDENT.includes(g)) for (const w of okWho) {
          if (!delegations.some(d => d.subagent_type === w)) problems.push(`${g}: no recorded invocation of ${w} with "Task ID: ${id}" (delegations.jsonl) — the review cannot be shown to have run`);
        }
      }
    }
    if (REQUIRED_VERIFIER[g] && gates[g] === 'PASSED' && !cur.some(r => outcome(r.result) === 'PASSED' && byNames(r.by).includes(REQUIRED_VERIFIER[g]))) {
      problems.push(`${g}: no passing result from the required verifier ${REQUIRED_VERIFIER[g]}`);
    }
    if (g === 'G6' && gates[g] === 'PASSED' && !cur.some(r => byNames(r.by).includes('user'))) {
      problems.push('G6: no row by the user — release needs the user\'s authorization');
    }
  }
  // 7. risks
  const accepted = new Set();
  for (const r of rows.filter(r => r.gate === 'G6' && byNames(r.by).includes('user'))) {
    const m = r.evidence.match(/Accepted risks?:\s*([^;]+)/i);
    if (m && !/\b(reject|not accepted|declined)/i.test(m[1])) (m[1].match(/\bR-\d{3}(?!\d)/g) || []).forEach(x => accepted.add(x));
  }
  const risks = R.openRisks(root).filter(r => HIGH_IMPACT.test(r.impact || ''));
  for (const r of risks) {
    if (accepted.has(r.id)) warnings.push(`risk ${r.id} (impact ${r.impact}) OPEN — accepted by the user in G6`);
    else problems.push(`risk ${r.id} is OPEN with impact ${r.impact}: "${(r.description || '').slice(0, 90)}" — mitigate, close, or have the user accept it in the G6 row ("Accepted risks: ${r.id}")`);
  }
  return { ok: problems.length === 0, task: id, status: task ? task.status : null, gates, problems, warnings,
    note: 'Records are complete and backed by files. This is not proof that the reviews were correct (SKILL.md "Assurance limits").' };
}

module.exports = { releaseReady, gateRowsFor, evidencePaths, VERIFIERS };
