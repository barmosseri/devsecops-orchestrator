'use strict';
// Read-only parsers for the project records (T-0035). TASK_REGISTRY.md is the single source of truth
// for tasks; PROJECT_STATUS.md for milestones and pending user decisions; RELEASE_GATES.md for gate
// results; RISK_REGISTER.md for risks; agents/*.md journals for execution history. No dependencies.
const fs = require('fs');
const path = require('path');

const STATUSES = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'APPROVED', 'COMPLETED', 'REJECTED', 'CANCELLED'];
const OPEN = ['PLANNED', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'APPROVED'];
const GATES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
const SPECIALISTS = ['security-engineer', 'operations-engineer', 'developer', 'optimizer', 'ui-ux-designer',
  'qa-engineer', 'regulatory-compliance', 'seo-specialist', 'accessibility-compliance'];
const OWNERS = [...SPECIALISTS, 'orchestrator'];          // may be accountable for a task
const REVIEWERS = [...OWNERS, 'user'];                     // may review or support
// journal file → the agent that owns it (journals are named by role, agents by subagent_type)
const JOURNALS = {
  'agents/SECURITY_ENGINEER.md': 'security-engineer', 'agents/OPERATIONS_ENGINEER.md': 'operations-engineer',
  'agents/DEVELOPER.md': 'developer', 'agents/OPTIMIZER.md': 'optimizer', 'agents/UI_UX_DESIGNER.md': 'ui-ux-designer',
  'agents/QA_ENGINEER.md': 'qa-engineer', 'agents/REGULATORY_COMPLIANCE_OFFICER.md': 'regulatory-compliance',
  'agents/ACCESSIBILITY_COMPLIANCE_OFFICER.md': 'accessibility-compliance', 'agents/SEO_SPECIALIST.md': 'seo-specialist',
};

const read = (root, rel) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch { return null; } };

function section(text, heading) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i++) out.push(lines[i]);
  return out;
}

function tableRows(lines) {
  return lines.filter(l => /^\|/.test(l.trim()) && !/^\|\s*-/.test(l.trim()))
    .map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()))
    .filter(cells => !/^(ID|Task|Epic|Milestone|Gate)$/i.test(cells[0]));
}

const list = cell => (!cell || /^[—-]$/.test(cell.trim())) ? [] : cell.split(',').map(x => x.trim()).filter(Boolean);
const taskIds = cell => (cell || '').match(/T-\d{4}/g) || [];

function parseRegistry(root) {
  const text = read(root, 'project-management/TASK_REGISTRY.md');
  if (text == null) return null;
  const tasks = tableRows(section(text, 'Current tasks'))
    .filter(c => /^T-\d{4}$/.test(c[0]))
    .map(c => ({
      id: c[0], title: c[1], priority: c[2], agent: c[3], status: (c[4] || '').toUpperCase(), depends: c[5], gates: c[6],
      epic: c[7] || '', milestone: c[8] || '', reviewers: list(c[9]), supporting: list(c[10]), columns: c.length,
      dependsOn: taskIds(c[5]), gateList: (c[6] || '').match(/G[1-6]/g) || [],
    }));
  const history = section(text, 'Status history').filter(l => /^- \d{4}-\d{2}-\d{2}/.test(l.trim()));
  const epics = tableRows(section(text, 'Epics')).filter(c => /^E-\d{2}$/.test(c[0]))
    .map(c => ({ id: c[0], title: c[1], source: c[2], milestone: c[3], decomposition: (c[4] || '').toUpperCase() }));
  const allIds = (text.match(/T-\d{4}/g) || []);
  return { text, tasks, history, epics, allIds, hasEpics: section(text, 'Epics').length > 0 };
}

// history line: "- YYYY-MM-DD[ hh:mm] | T-xxxx | STATUS | by | note"
function parseHistory(reg) {
  return reg.history.map(l => {
    const c = l.trim().replace(/^-\s*/, '').split('|').map(x => x.trim());
    return { date: (c[0] || '').slice(0, 10), id: c[1], status: (c[2] || '').toUpperCase(), by: c[3], note: c.slice(4).join('|') };
  }).filter(h => /^T-\d{4}$/.test(h.id || ''));
}

// journal entries: "### YYYY-MM-DD — T-xxxx — KIND ..." (other headings, e.g. SYSTEM, are kept with id null)
function parseJournals(root) {
  const out = [];
  for (const [file, agent] of Object.entries(JOURNALS)) {
    const text = read(root, file);
    if (text == null) continue;
    for (const l of text.split(/\r?\n/)) {
      const m = l.trim().match(/^###\s+(\d{4}-\d{2}-\d{2})\s+—\s+([^—]+?)\s+—\s+(.+)$/);
      if (!m) continue;
      const id = /^T-\d{4}$/.test(m[2].trim()) ? m[2].trim() : null;
      const kind = (m[3].match(/^[A-Z][A-Z_-]+/) || [''])[0];
      out.push({ file, agent, date: m[1], id, kind, heading: l.trim(), ids: l.match(/T-\d{4}/g) || [] });
    }
  }
  return out;
}

function parseMilestones(root) {
  const text = read(root, 'project-management/PROJECT_STATUS.md') || '';
  return tableRows(section(text, 'Current milestones')).filter(c => /^M\d+$/.test(c[0]))
    .map(c => ({ id: c[0], title: c[1], exit: c[2], gates: c[3], status: (c[4] || '').toUpperCase() }));
}

function pendingDecisions(root) {
  const text = read(root, 'project-management/PROJECT_STATUS.md') || '';
  return section(text, 'Current pending user decisions').filter(l => /^\s*[-*]\s+\S/.test(l)).map(l => l.trim().replace(/^[-*]\s+/, ''));
}

function gateRows(root) {
  const text = read(root, 'project-management/RELEASE_GATES.md') || '';
  return tableRows(section(text, 'Log')).filter(c => /^T-\d{4}$/.test(c[0]))
    .map(c => ({ task: c[0], gate: (c[1] || '').toUpperCase(), result: (c[2] || '').toUpperCase(), date: c[3], by: c[4], evidence: c[5] || '' }));
}

function openRisks(root) {
  const text = read(root, 'project-management/RISK_REGISTER.md') || '';
  const latest = {};
  for (const c of tableRows(section(text, 'Log')).filter(c => /^R-\d{3}$/.test(c[0]))) latest[c[0]] = c; // later row supersedes
  return Object.values(latest).filter(c => /^OPEN/i.test(c[7] || ''))
    .map(c => ({ id: c[0], date: c[1], description: c[2], likelihood: c[3], impact: c[4], owner: c[5] }));
}

function taskDetails(text, id) {
  const lines = section(text, 'Task details');
  const start = lines.findIndex(l => new RegExp(`^###\\s+${id}\\b`).test(l.trim()));
  if (start < 0) return null;
  const out = [];
  for (let i = start + 1; i < lines.length && !/^###\s/.test(lines[i].trim()); i++) out.push(lines[i]);
  return out.join('\n');
}

module.exports = {
  taskDetails,
  STATUSES, OPEN, GATES, SPECIALISTS, OWNERS, REVIEWERS, JOURNALS,
  read, section, tableRows, parseRegistry, parseHistory, parseJournals, parseMilestones, pendingDecisions, gateRows, openRisks,
};
