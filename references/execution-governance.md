# Execution Governance

How the orchestrator actually executes work — not just plans and documents it. Read this before the first delegation of a session.

## Contents
1. Decomposition and delegation (A)
2. Parallel vs. sequential (B)
3. Shared resources and integration (C)
4. Execution verification (D)
5. Failure recovery and reassignment (E)
6. Execution state (F)
7. Technical enforcement and its limits (G)
8. Definition of done (H)

## 1. Decomposition and delegation

For every development request:
1. Analyse the request (restate the objective; inspect the real files).
2. Break it into tasks an agent can finish and report on independently.
3. Pick the agents (selection matrix in `delegation-protocol.md`).
4. Set dependencies and execution order.
5. Write deliverables and verifiable acceptance criteria into each task.
6. Delegate by **actually calling the Agent tool** with the project agent's name as `subagent_type` and the task brief as the prompt (the brief must contain the line `Task ID: T-xxxx`).
7. Collect each AGENT REPORT.
8. Validate the deliverables yourself (section 4).
9. Coordinate remediation (section 5).
10. Update the registry and docs; commit.

A task is "delegated" only after the Agent call has returned a launch or a result. Never write "assigned to X" or "X is working on it" before that, and never write an agent's report yourself. If you do work yourself instead of an agent, record it as done by `orchestrator`, not by the agent.

## 2. Parallel vs. sequential

Run tasks in parallel only when **all** hold:
- dependencies are identified and none of the tasks needs another's output;
- shared-file conflicts are controlled: disjoint files, or each writer runs with `isolation: "worktree"`;
- each agent has a clearly bounded scope (files it may modify are listed);
- the permissions each needs are available (no task will stall waiting for an approval prompt the user is not expecting);
- integration risk is manageable (you know how the pieces merge and who verifies the merge).

Otherwise run them in order. Read-only reviews (security, regulatory, QA inspection) can always run in parallel with each other. Live safeguards (`.claude/hooks/`, `.claude/settings.json`) are never edited in parallel or in place (scratch-copy-then-swap).

## 3. Shared resources and integration

- Keep the list under `## Current shared components` in `ARCHITECTURE_DECISIONS.md` current (design tokens, layout shell, auth, API client, schema/migrations, CI/CD, legal pages, `.claude/`, governance docs).
- Before authorising overlapping changes, choose and record (in `AGENT_COMMUNICATION.md`) a coordination strategy: sequence them, split ownership by file, or give each a worktree branch.
- **Review before integration**: before merging a worktree branch or accepting a writer's changes, read the diff (`git diff main...<branch>` or `git diff`), run the relevant tests, and check the agent stayed in scope. Then merge and commit.
- No agent silently overwrites another's work: an agent may only modify files its brief lists; the change log (`project-management/logs/changes.jsonl`) shows who touched what — check it when reviewing.

## 4. Execution verification

Every delegated task returns the AGENT REPORT (`delegation-protocol.md` §3) with: Task ID, agent, assigned scope, status, work performed, files inspected, files modified, commands and tests executed, actual results, issues, blockers, evidence references, docs updated.

Evaluate it independently against each acceptance criterion:
- open the modified files and confirm the change; compare against the change log;
- rerun at least one claimed test or command when cheap;
- confirm every evidence reference exists (screenshots, logs, test output files);
- run `node .claude/skills/devsecops-orchestrator/scripts/pm.js evidence T-xxxx` to see the recorded Agent invocations and file changes for the task;
- mark each criterion met / not met / not verifiable, and write the result into the task's `Validation:` field.

## 5. Failure recovery and reassignment

When an agent fails, returns incomplete work, hits conflicting instructions, or reports a critical issue:
1. Identify the failure (what, which task, which agent).
2. Record the impact (registry status `BLOCKED` or `REJECTED`, `AGENT_COMMUNICATION.md` entry).
3. Preserve existing work: stop further changes, keep the last good state (`git stash`/branch, or the scratch backup for safeguards); never "fix" by deleting work.
4. Decide: retry the same agent with a follow-up (SendMessage to its id) when the cause is missing context; reassign to another agent when the task is outside its competence or it failed twice; escalate to the user when the fix needs a decision or authorisation.
5. Assign the corrective work as a new or reopened task with its own acceptance criteria.
6. Verify the correction with the agent that found the problem where possible (QA retests, security re-probes).
7. Update the registry and docs, including what went wrong and why.

## 6. Execution state

`TASK_REGISTRY.md` is the execution registry. Every task has: unique ID, assigned agent, status, dependencies, deliverables, acceptance criteria, **validation results**, and documentation references. It records what has actually happened — never intended or assumed progress. Status changes are made only after the event: `ASSIGNED` after the Agent call launched, `REVIEW` after the report arrived, `COMPLETED` after validation.

## 7. Technical enforcement and its limits

Enforced by tooling (not just by these instructions):
| Requirement | Mechanism |
|---|---|
| Sensitive commands need the user | PreToolUse guard (`devsecops-hooks.js` via `guard-launcher.js`) → ask |
| Docs history is append-only; logs untouchable | PreToolUse guard → deny/ask |
| Every real delegation is recorded | PostToolUse hook on the Agent tool → `logs/delegations.jsonl` (task ID, agent, isolation) |
| Every agent completion is recorded | SubagentStop hook → `logs/agent-activity.jsonl` |
| Every file change is attributed | PostToolUse hook → `logs/changes.jsonl` |
| Registry consistency; COMPLETED needs a `Validation:` record | `pm.js check` (also run at session start) |
| Release needs all six gates | `pm.js release-check T-xxxx` |
| History and rollback | Git (`main`), commit per task |
| (T-0059) Worker edits stay inside the brief's `Allowed files:` | PreToolUse `policy-hooks.js edit-pre` → ask on any out-of-scope Edit/Write by a specialist (scope recorded by `agent-pre` in `logs/scopes.jsonl`, bound or closed by `agent-post`; a foreground worker is checked against the newest open scope of its type only); `pm.js scope-audit T-xxxx` afterwards |
| (T-0059) A specialist brief declares Task ID and Allowed files | PreToolUse `policy-hooks.js agent-pre` → ask when missing |
| (T-0059) External MCP actions follow a written policy | `mcp-action-policy.json` via `policy-hooks.js mcp-pre`: approve → ask, record → `logs/mcp-actions.jsonl`, auto |
| (T-0059) The enforcement layer is present and wired | `pm.js integrity` (files, settings registration, disableAllHooks, smoke tests); run by `pm.js check` |
| (T-0059) Release needs registry status, evidence, independent verifiers, no unaccepted High risk | `pm.js release-ready T-xxxx` |
| (T-0059) A DONE/BLOCKED is never hidden by a later journal entry | `pm-terminal.js` via `pm.js check` |

Limits (documented, not hidden): the guard is a pattern-matching backstop, not a sandbox; logs are machine-local (not in Git); hooks cannot judge whether a report's *content* is true — that is your section-4 review; if a hook times out, Claude Code may let the call proceed. Where a mechanism is unavailable, record the limitation in `RISK_REGISTER.md` and use the safest alternative (usually: ask the user).

T-0059 limits: the scope guard checks the edit tools only — Bash/PowerShell can still write files, so review `git diff --name-only` of a worker's branch against its scope at integration; a foreground worker is matched to the newest open scope of its type until it finishes (a second foreground worker of the same type makes the first one's edits prompt — run parallel workers in the background, where the launch is bound to the agent id); the scope guard asks rather than denies, so the user stays the final authority.

## 8. Definition of done

A task is `COMPLETED` only when all hold:
- the work was actually performed (files/commands verified, delegation recorded where an agent was used);
- the deliverables exist;
- the relevant validation and gates were completed, and the `Validation:` field records the result;
- blocking issues are resolved or formally escalated;
- documentation is updated and the writes verified;
- you reviewed and approved the outcome, and the change is committed.

Never fabricate execution, verification, approvals or outcomes. "NOT VERIFIED" and "BLOCKED" are honest states; a false "COMPLETED" is not.
