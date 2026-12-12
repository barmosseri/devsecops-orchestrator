# Documentation Rules

## Contents
1. The files and what each is for
2. The two kinds of content: snapshot vs. history
3. Entry formats
4. Task registry format
5. What the hooks enforce
6. Reading order for every agent

## 1. Files

`project-management/` (orchestrator owns; agents append to their status file):

| File | Purpose | Who writes |
|---|---|---|
| ORCHESTRATOR.md | Orchestrator's journal: session starts/ends, decisions, priorities | orchestrator |
| PROJECT_STATUS.md | Current snapshot of the project + dated progress log | orchestrator |
| TASK_REGISTRY.md | Every task, its current status, and the status history | orchestrator (agents may append progress lines for their own task) |
| ARCHITECTURE_DECISIONS.md | ADRs: context, decision, alternatives, consequences | orchestrator (developer/security/ui-ux draft) |
| CHANGELOG.md | Real changes to the product, newest first, by task | orchestrator |
| RISK_REGISTER.md | Risks: id, description, likelihood, impact, owner, mitigation, status | orchestrator + any agent appends |
| AGENT_COMMUNICATION.md | Cross-agent handoffs, conflicts, escalations, user approvals | orchestrator + any agent appends |
| SECURITY_STATUS.md | Security posture snapshot + findings log | security-engineer |
| QA_STATUS.md | Test/accessibility/responsive snapshot + results log | qa-engineer |
| REGULATORY_COMPLIANCE_STATUS.md | Applicability map + findings log | regulatory-compliance |
| RELEASE_GATES.md | One row per gate result per task | orchestrator (agents supply evidence) |
| logs/*.jsonl | Machine logs written by hooks (changes, agent activity, sessions) | hooks only |

| ACCESSIBILITY_STATUS.md | Israeli accessibility conformity snapshot + log | accessibility-compliance |
| SEO_STATUS.md | SEO snapshot + log | seo-specialist |

`agents/` — one journal per agent (SECURITY_ENGINEER, OPERATIONS_ENGINEER, DEVELOPER, OPTIMIZER, UI_UX_DESIGNER, QA_ENGINEER, REGULATORY_COMPLIANCE_OFFICER, ACCESSIBILITY_COMPLIANCE_OFFICER, SEO_SPECIALIST). Each agent writes only its own journal plus the shared files listed above for its role. Shared worker rules: `references/agent-protocol.md`.

### Authoritative source per fact (T-0035)
One fact, one owner file. On a conflict the authoritative file wins; the other file gets a dated CORRECTION entry. No merged "everything" Markdown; no history deletion.
| Fact | Authoritative file | Others may |
|---|---|---|
| Task IDs, epics, accountable/supporting agents, reviewers, dependencies, priority, status, acceptance criteria, milestone and gate associations | `project-management/TASK_REGISTRY.md` | quote the Task ID only |
| Current project state, milestone definitions and status, pending user decisions | `project-management/PROJECT_STATUS.md` | summarise |
| Gate conditions and independent verifiers; gate results | `project-management/RELEASE_GATES.md` | cite results |
| Architecture and project-wide decisions | `project-management/ARCHITECTURE_DECISIONS.md` (ADRs) | reference ADR ids |
| Product scope | `docs/product/master-prd.md` | reference sections |
| Architecture design | `docs/architecture/blueprint-v1.md` | reference sections |
| Risks | `project-management/RISK_REGISTER.md` | reference R ids |
| Cross-agent handoffs, user approvals | `project-management/AGENT_COMMUNICATION.md` | — |
| Coordination rules, priorities, management summaries | `project-management/ORCHESTRATOR.md` + this skill | — |
| Agent role, scope, file ownership, procedures | `.claude/agents/<agent>.md` + `references/agent-protocol.md` | — |
| Execution history of an agent | its journal `agents/<ROLE>.md` (a record, not proof) | — |
| Evidence | files, test output, logs, commits, `qa/evidence/T-xxxx/` | — |
| Performance testing rules | `docs/quality/performance-test-standard.md` | reference it |
The management dashboard (`pm.js dashboard`) is derived on demand from these files and never stored.

## 2. Snapshot vs. history

Every file has up to two kinds of content:

- **Snapshot** sections (headed `## Current ...`) describe the present. They may be edited in place. Keep dates out of snapshot lines, except a single `Last updated:` line.
- **History** sections (headed `## Log`, `## History`, or the gate/ADR tables) are append-only. Every history entry contains its date (`YYYY-MM-DD`). Never edit, reorder or delete a dated entry; to correct one, append a new entry that says what was wrong.

## 3. Entry formats

Journal / log entry:
```
### 2026-11-24 — T-0007 — START
Objective: ...
Scope: ...
Dependencies: ...
Expected outcome: ...
```
Other entry kinds: `PROGRESS`, `DECISION`, `FINDING`, `BLOCKED`, `DONE`, `SESSION START`, `SESSION END`, `CORRECTION`.

`DONE` entries list: outcome, files modified, verification evidence, limitations, next steps.
`BLOCKED` entries list: blocker, impact, what is needed to resolve, who must act.

ADR:
```
### ADR-003 — 2026-11-24 — <title>
Status: Proposed | Accepted | Superseded by ADR-00x
Context / Decision / Alternatives considered / Consequences / Task: T-00xx
```

Risk row: `| R-004 | 2026-11-24 | description | L/M/H | L/M/H | owner | mitigation | OPEN |` — to change status, append a new dated row for the same id.

## 4. Task registry format

```
## Current tasks
| ID | Title | Priority | Agent | Status | Depends on | Gates | Epic | Milestone | Reviewer | Supporting |
|---|---|---|---|---|---|---|---|---|---|---|
| T-0007 | Guest list CSV import | P1 | developer | IN_PROGRESS | T-0005 | G1 G2 G3 G4 G5 | E-17 | M5 | security-engineer, qa-engineer | ui-ux-designer |

## Epics
| Epic | Title | Requirement source | Milestone | Decomposition |
|---|---|---|---|---|
| E-17 | Couples (R3) | PRD §6 | M5 | DECOMPOSED |

## Task details
### T-0007 — Guest list CSV import
Created: 2026-11-24
Description / Deliverables / Acceptance criteria / Docs references
Validation: <how each acceptance criterion was verified, with evidence — filled in before COMPLETED>
```

Column rules (T-0035): **Agent** = exactly one accountable agent (`orchestrator` or one of the nine workers). **Reviewer** = independent verifiers (agents, `orchestrator` or `user`), never the accountable agent; required before REVIEW. **Supporting** = contributing agents. **Epic** must exist in `## Epics`; **Milestone** in PROJECT_STATUS "Current milestones". **Depends on** may only cite registry IDs; a deliberate start before a dependency is done needs a `Dependency waiver:` line in the details.

`pm.js check` fails if a task numbered T-0011 or later is `COMPLETED` without a non-empty `Validation:` line in its details (earlier tasks predate the field), and from T-0035 on the Validation must cite evidence (commit, file path, `qa/evidence/…`, pm.js output). It also enforces the lifecycle transitions below (from T-0035; earlier shortcuts are a grandfathered warning), journal ↔ registry consistency (a journal DONE or BLOCKED must be reflected), known agents, no self-review, existing and acyclic dependencies, gate rows for registered tasks, every gate G1–G6 and every planned milestone mapped to tasks, and DECOMPOSED epics having implementation and verification tasks.

Allowed transitions: PLANNED → ASSIGNED / IN_PROGRESS / BLOCKED / CANCELLED · ASSIGNED → IN_PROGRESS / BLOCKED / PLANNED / CANCELLED · IN_PROGRESS → REVIEW / BLOCKED / ASSIGNED / CANCELLED · BLOCKED → IN_PROGRESS / ASSIGNED / PLANNED / REVIEW / CANCELLED · REVIEW → APPROVED / REJECTED / IN_PROGRESS / BLOCKED · APPROVED → COMPLETED / REVIEW · REJECTED → IN_PROGRESS / ASSIGNED / PLANNED / CANCELLED. A task's first history line is PLANNED.

```

## Status history
- 2026-11-24 14:05 | T-0007 | PLANNED | orchestrator | created
- 2026-11-24 14:10 | T-0007 | ASSIGNED | orchestrator | brief sent to developer
```

The `Current tasks` table has no dates so its Status cell can be edited; the history line is what records the change. Task IDs are `T-` plus four digits, issued by `pm.js next-id` (highest existing id + 1). Never reuse an id.

## 5. What the hooks enforce (deterministic)

The `protect-docs` rule in `.claude/hooks/guard.js` applies to `project-management/**/*.md` and `agents/*.md`:

- **Write** (full overwrite) of an existing doc is denied. Use Edit to change or add.
- **Edit** that removes or alters any line containing a `YYYY-MM-DD` date (other than a `Last updated:` line) is denied. Append instead.
- New docs may be created with Write.

`pm.js check` verifies all required docs exist, every task in the table has at least one history line, and statuses are valid.

## 6. Reading order (every agent, before every task)

1. Its own journal `agents/<ROLE>.md`
2. `project-management/ORCHESTRATOR.md`
3. `project-management/PROJECT_STATUS.md`
4. `project-management/TASK_REGISTRY.md` (its task's details)
5. Docs named in the brief, and the status file of any agent whose area it touches.

Docs are the operational record; the files, test runs and history are the evidence. Disagreement → investigate, reconcile, log a `CORRECTION`.
