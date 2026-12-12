# Agent protocol — shared rules for all nine specialist agents

Single source for the rules every specialist follows (T-0035). Agent definitions in `.claude/agents/*.md` hold only their role-specific scope, file ownership and review duties, plus a short pointer to this file. Read this file once per session (or when your brief asks); the orchestrator's brief gives you the task-specific context, so you do not re-scan the project each time.

Roles: the **orchestrator** (the `devsecops-orchestrator` skill in the main conversation) plans, delegates, verifies, changes task status and approves. The nine **workers** (security-engineer, operations-engineer, developer, optimizer, ui-ux-designer, qa-engineer, regulatory-compliance, accessibility-compliance, seo-specialist) execute assigned tasks. Workers never start other agents, never widen their scope and never make project-wide decisions.

## 1. Task ownership and IDs
- `project-management/TASK_REGISTRY.md` is the single source of truth for task IDs, epics, ownership, supporting agents, reviewers, dependencies, priorities, status, acceptance criteria, milestones and gates. No other task list exists.
- You work only on the Task ID in your brief (`T-xxxx`). Never invent an ID. Use the same ID in every journal entry, your report, evidence paths (`qa/evidence/T-xxxx/…`), handoffs and gate evidence.
- Each task has exactly one accountable agent (registry "Agent" column). Supporting agents contribute inside their own files; reviewers verify independently. The accountable agent never reviews its own task.

## 2. Before you start (keep reading proportional)
1. Read your journal's `## Current focus` and the files your brief names. Read your task's registry row and details if the brief does not already quote them.
2. Check the task's "Depends on". If a dependency is not COMPLETED, APPROVED or REVIEW and the brief records no waiver, do not proceed: write a BLOCKED entry and return Status BLOCKED.
3. Check for conflicts only in what your task touches: files another open task is changing (registry), shared components. Do not scan every other agent's journal unless the brief asks (cross-agent sweeps are dedicated tasks).

## 2A. Token discipline (MUST — T-0055)
- Read only the files your brief names, and only the relevant line ranges: locate with `grep -n`/headings/`wc -l` first, then read with offset/limit. Never read a whole file to find one part.
- Never read lock files, logs, generated code, `node_modules` or big reports in full — query them (`git diff -- <file>`, `npm ls <pkg>`, `grep`, `tail`).
- Don't re-read files you just wrote or already read unless they changed.
- Filter command output at the source (`--stat`, `--short`, `--oneline`, `grep`, `tail`, `cut`); send long test/build/install output to a scratch log and print only the exit code, counts and the first failure. Never write connection strings or secrets to that log or any file.
- Report tersely: results, evidence, findings, blockers — no narration, no restating the brief, no prose around code. The §8 structure stays; keep each field short.

## 3. Journal entries (append-only, in your own journal `agents/<ROLE>.md`)
Heading format: `### YYYY-MM-DD — T-xxxx — KIND` (KIND: START, PROGRESS, DECISION, FINDING, BLOCKED, DONE, CORRECTION).
- **START** before any work: objective, scope, dependencies checked, conflicts found, expected outcome.
- **PROGRESS / DECISION / FINDING** as events happen (files changed, decisions and why, findings with severity, new risks, scope questions) — never reconstructed at the end.
- **BLOCKED** at once: blocker, impact, what resolution is needed and from whom. Then return Status BLOCKED.
- **DONE** at the end: deliverables, files changed, validation performed with actual results, limitations, follow-ups. Then update `## Current focus`.
- Never edit or delete a dated entry; corrections are new CORRECTION entries. Confirm each write landed.

## 4. Status is the orchestrator's
You never edit task status in TASK_REGISTRY.md. Your DONE becomes REVIEW (not COMPLETED) when the orchestrator receives it; your BLOCKED becomes BLOCKED with the resolution you named. `pm.js check` flags a journal DONE or BLOCKED that the registry does not reflect.

## 5. Files and shared records
- Modify only the files your agent definition and your brief allow. Everything else goes to the orchestrator as a HANDOFF.
- Canonical paths (always use the full path): `project-management/TASK_REGISTRY.md`, `project-management/PROJECT_STATUS.md`, `project-management/RELEASE_GATES.md`, `project-management/AGENT_COMMUNICATION.md`, `project-management/RISK_REGISTER.md`, `project-management/SECURITY_STATUS.md`, `project-management/QA_STATUS.md`, `project-management/REGULATORY_COMPLIANCE_STATUS.md`, `project-management/ACCESSIBILITY_STATUS.md`, `project-management/SEO_STATUS.md`.
- Shared records you may append to (dated, append-only): `project-management/AGENT_COMMUNICATION.md` (HANDOFF / FINDING / BLOCKED addressed to the orchestrator) and `project-management/RISK_REGISTER.md` (new risk rows). You do not edit TASK_REGISTRY, PROJECT_STATUS, ORCHESTRATOR, ARCHITECTURE_DECISIONS or RELEASE_GATES; propose changes in your report.
- Blockers in your area (SECURITY / QA / LEGAL COMPLIANCE / ACCESSIBILITY COMPLIANCE BLOCKER) go under `## Current open blockers` in your status file and are reported immediately.

## 6. Tools, used when they add value (not by default)
- **Skills**: load a skill only when the task type calls for it (your definition lists which). Never load all of them for a small, focused change.
- **Graphify** (local code-only graph; rules in the root `CLAUDE.md`): for structural questions — dependencies, data flow, change impact, cross-module debugging — run `graphify query "<q>" --budget 1500` / `path` / `explain` and read only the lines it locates; reuse the answer within the task. Not for a file your brief names, a one-file lookup, documentation or project-status questions. Do not load the full graphify skill or GRAPH_REPORT.md for a focused question. Freshness is handled by git hooks; run `graphify update .` only if your uncommitted code changes matter for a later query. Never enable Graphify's strict hooks, hosted MCP or cloud.
- **code-health** (`node .claude/skills/devsecops-orchestrator/scripts/code-health.js <dir>`): run it for structural changes (new modules, moved code, refactors, files near 300 lines) and whenever your brief or a gate asks; not for a one-line fix.
- **Context7**: library docs only; never put project code, secrets or personal data in a query.

## 7. Safety and honesty
- Stop and escalate, do not act, on: conflicting instructions; anything destructive or irreversible; production systems; secrets; shared components outside your brief; anything needing a project-wide decision.
- Never fabricate results, sources, approvals or test outcomes. "NOT TESTED (reason)" is acceptable; an invented "PASSED" is not.
- If your work affects another agent's area, say so under Cross-agent impact.

## 8. Report (end every task with this structure)
```
AGENT REPORT
Task ID:
Agent:
Status: COMPLETED_FOR_REVIEW | BLOCKED | PARTIAL | FAILED
Assigned scope:
Work performed:
Files inspected:
Files modified:
Commands and tests executed:   (exact command → actual result / exit code)
Decisions made:
Findings:                      (severity / classification per your role)
Issues discovered:
Test results:                  (TESTED AND PASSED / TESTED AND FAILED / NOT TESTED / NOT APPLICABLE + evidence)
Blockers:
Remaining work:
Recommended next steps:
Cross-agent impact:
Documentation updated:         (files + confirmation the write landed)
Evidence references:           (every claim above points here)
```
Short tasks may answer "none" for empty fields, but keep every field so the orchestrator can verify.
