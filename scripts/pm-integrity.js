'use strict';
// Hook integrity (T-0059): the enforcement layer exists, loads, is registered, and still decides.
// Prevents governance configuration drift: records can pass `pm.js check` while the hooks are missing,
// broken, unregistered or disabled. Run as `pm.js integrity`; `pm.js check` runs it in a git checkout.
// Checks: required hook files exist and parse; .claude/settings.json registers every expected
// event / matcher / command; no settings file disables hooks; the launcher and the policy hook return
// the expected decision for known-bad inputs (run in a child process against a throw-away project dir,
// so the smoke tests never write to the real logs). No dependencies.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK_DIR = '.claude/hooks';
const REQUIRED_FILES = [
  'guard-launcher.js', 'devsecops-hooks.js', 'policy-hooks.js', 'mcp-action-policy.json',
  'lib/pre-tool.js', 'lib/post-tool.js', 'lib/edit-guard.js', 'lib/edit-decision.js', 'lib/shell-rules.js',
  'lib/shell-checks.js', 'lib/mcp.js', 'lib/decision.js', 'lib/log-store.js', 'lib/session-start.js',
  'lib/subagent-stop.js', 'lib/stop.js', 'lib/scope-guard.js', 'lib/mcp-policy.js',
].map(f => HOOK_DIR + '/' + f);
// event → [{ script, sub, mustMatch: tool names the matcher must cover }]
const EXPECTED = {
  SessionStart: [{ script: 'guard-launcher.js', sub: 'session-start' }],
  PreToolUse: [
    { script: 'guard-launcher.js', sub: 'pre-tool', mustMatch: ['Bash', 'PowerShell', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'mcp__x__send_message'] },
    { script: 'policy-hooks.js', sub: 'agent-pre', mustMatch: ['Agent', 'Task'] },
    { script: 'policy-hooks.js', sub: 'edit-pre', mustMatch: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] },
    { script: 'policy-hooks.js', sub: 'mcp-pre', mustMatch: ['mcp__x__create_issue'] },
  ],
  PostToolUse: [
    { script: 'guard-launcher.js', sub: 'post-tool', mustMatch: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Agent', 'Task'] },
    { script: 'policy-hooks.js', sub: 'agent-post', mustMatch: ['Agent', 'Task'] },
  ],
  SubagentStop: [{ script: 'guard-launcher.js', sub: 'subagent-stop' }],
  Stop: [{ script: 'guard-launcher.js', sub: 'stop' }],
};

function readJson(file) {
  try { return { value: JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) }; }
  catch (e) { return { error: e.code === 'ENOENT' ? 'missing' : 'invalid JSON (' + e.message.slice(0, 80) + ')' }; }
}
function matcherCovers(matcher, tool) {
  if (matcher === undefined || matcher === '' || matcher === '*') return true;
  try { return new RegExp('^(?:' + matcher + ')$').test(tool); } catch { return false; }
}

function smoke(root, script, event, input) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-integrity-'));
  try {
    const r = spawnSync(process.execPath, [path.join(root, HOOK_DIR, script), event], {
      input: JSON.stringify({ cwd: tmp, session_id: 'integrity-smoke', ...input }), encoding: 'utf8', timeout: 15000,
      env: { ...process.env, CLAUDE_PROJECT_DIR: tmp },
    });
    let out = null; try { out = JSON.parse(r.stdout || 'null'); } catch {}
    const hso = out && out.hookSpecificOutput;
    return { status: r.status, decision: hso ? hso.permissionDecision : null, reason: hso ? String(hso.permissionDecisionReason || '') : '' };
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
}

function integrity(root, opts = {}) {
  const problems = [], warnings = [];
  for (const f of REQUIRED_FILES) {
    const abs = path.join(root, f);
    if (!fs.existsSync(abs)) { problems.push(`hook file missing: ${f}`); continue; }
    if (f.endsWith('.js')) {
      const r = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
      if (r.status !== 0) problems.push(`hook file does not parse: ${f}`);
    } else if (readJson(abs).error) problems.push(`hook file is not valid JSON: ${f}`);
  }
  const s = readJson(path.join(root, '.claude/settings.json'));
  if (s.error) problems.push(`.claude/settings.json ${s.error} — no hooks are registered`);
  else {
    const hooks = s.value.hooks || {};
    if (s.value.disableAllHooks === true) problems.push('.claude/settings.json sets disableAllHooks');
    for (const [event, specs] of Object.entries(EXPECTED)) {
      const groups = Array.isArray(hooks[event]) ? hooks[event] : [];
      for (const spec of specs) {
        // G3 M-4: the exact command form, not a substring (an "echo policy-hooks.js edit-pre" must not count)
        const want = `node "\${CLAUDE_PROJECT_DIR}/.claude/hooks/${spec.script}" ${spec.sub}`;
        const found = groups.filter(g => (g.hooks || []).some(h => h.type === 'command' && typeof h.command === 'string' && h.command.trim() === want));
        if (!found.length) { problems.push(`settings: ${event} does not run ${spec.script} ${spec.sub}`); continue; }
        for (const tool of spec.mustMatch || []) {
          if (!found.some(g => matcherCovers(g.matcher, tool))) problems.push(`settings: ${event} ${spec.script} ${spec.sub} matcher does not cover ${tool}`);
        }
      }
    }
    const deny = ((s.value.permissions || {}).deny || []).join(' ');
    if (!/\.env/.test(deny)) warnings.push('settings: permissions.deny has no .env read rule');
    if ((s.value.permissions || {}).disableBypassPermissionsMode !== 'disable') warnings.push('settings: bypassPermissions mode is not disabled');
  }
  for (const f of ['.claude/settings.local.json', path.join(os.homedir(), '.claude', 'settings.json'), path.join(os.homedir(), '.claude', 'settings.local.json')]) {
    const abs = path.isAbsolute(f) ? f : path.join(root, f);
    const j = readJson(abs);
    if (j.value && j.value.disableAllHooks === true) problems.push(`${path.isAbsolute(f) ? '~/.claude/' + path.basename(f) : f} sets disableAllHooks — the project hooks do not run`);
  }
  // behavioural smoke tests (skipped with --no-smoke, e.g. on a fixture without hooks)
  if (!opts.noSmoke && !problems.some(p => /hook file (missing|does not parse): .*(guard-launcher|devsecops-hooks|policy-hooks)/.test(p))) {
    // [script, event, input, expected decision, expected reason prefix, why]. The reason prefix tells a real rule
    // decision apart from the fail-closed error path, which also asks (G3 M-4).
    const MCP = 'DevSecOps MCP action policy';
    const cases = [
      ['guard-launcher.js', 'pre-tool', { tool_name: 'Bash', tool_input: { command: 'git push --force origin main' } }, 'ask', 'DevSecOps guard:', 'force-push is not stopped'],
      ['guard-launcher.js', 'pre-tool', { tool_name: 'Write', tool_input: { file_path: 'project-management/logs/delegations.jsonl', content: 'x' } }, 'deny', 'DevSecOps guard:', 'audit-log overwrite is not denied'],
      ['policy-hooks.js', 'edit-pre', { tool_name: 'Edit', agent_type: 'developer', agent_id: 'smoke', tool_input: { file_path: 'src/x.ts', old_string: 'a', new_string: 'b' } }, 'ask', 'DevSecOps scope guard:', 'edit by a worker with no declared task scope is not stopped'],
      ['policy-hooks.js', 'agent-pre', { tool_name: 'Agent', tool_input: { subagent_type: 'developer', prompt: 'Task ID: T-0001\nAllowed files: **' } }, 'ask', 'DevSecOps scope guard:', 'a brief with an over-broad scope is not stopped'],
      // canaries: one per approve category of the policy; a policy rewritten to default auto or stripped fails here
      ...['create_pull_request', 'send_message', 'delete_file', 'deploy_service', 'create_payment', 'share_document', 'create_token', 'create_scheduled_task', 'export_data', 'read_and_reply']
        .map(n => ['policy-hooks.js', 'mcp-pre', { tool_name: 'mcp__smoke__' + n, tool_input: {} }, 'ask', MCP, `MCP ${n} is not stopped by the policy`]),
      ['policy-hooks.js', 'mcp-pre', { tool_name: 'mcp__smoke__list_items', tool_input: {} }, null, '', 'MCP read tool is stopped (policy broken)'],
    ];
    for (const [script, ev, input, want, prefix, why] of cases) {
      const r = smoke(root, script, ev, input);
      if (r.status !== 0) problems.push(`smoke: ${script} ${ev} exited ${r.status}`);
      else if (r.decision !== want) problems.push(`smoke: ${script} ${ev} returned ${r.decision || 'no decision'} (expected ${want || 'no decision'}) — ${why}`);
      else if (want && !r.reason.startsWith(prefix)) problems.push(`smoke: ${script} ${ev} asked through its error path, not a rule ("${r.reason.slice(0, 60)}") — ${why}`);
    }
    const pol = readJson(path.join(root, HOOK_DIR, 'mcp-action-policy.json')).value;
    if (pol && pol.default === 'auto') problems.push('mcp-action-policy.json: default tier is auto (unclassified external actions would be neither asked nor recorded)');
  }
  return { ok: problems.length === 0, problems, warnings };
}

module.exports = { integrity, REQUIRED_FILES, EXPECTED };
