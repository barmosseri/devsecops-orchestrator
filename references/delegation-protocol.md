# Delegation Protocol

## Contents
1. Agent selection matrix
2. Task brief template (orchestrator → agent)
3. Report template (agent → orchestrator)
4. Ordering and parallelism
5. Reviewing a report

## 1. Agent selection matrix

**Operating model (ADR-007).** One orchestrator plans, delegates, changes task status and approves; nine workers execute. Defined agents ≠ agents per task: activate the fewest agents the task needs. At most two developers work in parallel, only on disjoint slices, each in its own worktree. Every task has exactly one accountable agent, named reviewers and optional supporting agents in TASK_REGISTRY.md. **Sensitive modules** always get Security (G3) and QA (G4) as independent reviewers: auth/sessions/permissions, tenant data access/RLS, booking/calendar writes, financial data, personal data (customers, leads, guests, employees/wages), messaging/outbox, file storage, integrations/webhooks, EventCollaboration, exports/reports. SEO is activated only for public pages, URLs and metadata — never for internal `/app/*` work. A performance test activates only QA (acceptance), optimizer (profiling), operations (environment) and developer (fixes) — never the whole team.

Activate an agent only when the task needs its expertise or carries its kind of risk. ● = normally required, ○ = only if the condition applies.

Columns: dev = developer, sec = security-engineer, ops = operations-engineer, opt = optimizer, ui/ux = ui-ux-designer, qa = qa-engineer, reg = regulatory-compliance, a11y = accessibility-compliance (Israeli SI 5568), seo = seo-specialist.

| Task type | dev | sec | ops | opt | ui/ux | qa | reg | a11y | seo |
|---|---|---|---|---|---|---|---|---|---|
| Copy / small UI fix | ● | | | | ○ visual change | ● | ○ legal text | ○ user-facing text/markup | ○ public page |
| New screen or user flow | ● | ○ data/auth | | ○ bundle / list size | ● | ● | ○ personal data | ● | ○ public page |
| New public page, route or URL change | ● | | | ○ CWV | ○ | ● | | ● | ● |
| New module, large feature, shared-component change | ● | ○ | | ● structure review (code-health, hotspots, cycles) | ○ | ● | | ○ UI components | |
| Auth, roles, sessions | ● | ● | | | ○ | ● | ○ | ○ login/timeouts/CAPTCHA | |
| Payments, gift-by-card, invoices | ● | ● | ○ | | ○ | ● | ● | ● forms, PDFs | |
| Personal data (guests, phones, IDs) | ● | ● | | | | ● | ● | | |
| SMS / WhatsApp / email to users | ● | ● | | | | ● | ● | ○ linked pages | |
| New dependency / third-party API or widget | ● | ● | | | | ○ | ○ data shared | ○ third-party UI | ○ tags/scripts |
| Performance problem | ○ fix | | ○ infra | ● | | ● regression | | | ○ CWV |
| CI/CD, environments, deploy | | ● | ● | | | ○ | | | |
| Production release | | ● | ● | | | ● | ● | ● | ○ public pages |
| Accessibility review | ○ fix | | | | ● | ● | ○ legal map | ● | |
| Legal pages, cookies, consent, accessibility statement | ● | ○ | | | ○ | ● | ● | ● statement | ○ indexing of legal pages |
| Design system / visual audit | | | | | ● | ○ | | ● | |
| Documents/PDFs (quotes, contracts, invoices), video | ● | | | | ○ | ● | ○ | ● SI 5568-2, captions | |
| SEO audit, keywords, content plan, backlinks | ○ fix | | | ○ CWV | ○ headings/content | | ○ claims | ○ headings/alt | ● |
| Periodic manager review / cross-agent sweep | | | | | | | | ● sweep | |
| Venues module slice (sensitive module) | ● | ● G3 | | ○ data-heavy | ● spec | ● G4 | ○ legal duties | ● UI | |
| Performance / load test (integration or release gate) | ○ fixes | | ○ environment | ● profiling | | ● acceptance | | | |
| Periodic regulatory monitoring (before milestone gates / releases) | | | | | | | ● | | |

Common sequences:
- Feature: `ui-ux-designer` (spec) → `accessibility-compliance` (requirements for the flow) → `security-engineer` (threat model, if sensitive) → `developer` → `security-engineer` (Gate 3) → `qa-engineer` + `accessibility-compliance` (Gate 4) → `regulatory-compliance` (Gate 5).
- Public page: add `seo-specialist` before implementation (intent, URL, title/description, schema, headings) and in Gate 4.
- Bug: `developer` → `qa-engineer`.
- Release: `qa-engineer` + `security-engineer` + `regulatory-compliance` + `accessibility-compliance` (+ `seo-specialist` for public pages) (read-only reviews, may run in parallel) → orchestrator Gate 6 → `operations-engineer` (deploy, after user authorization).

## 2. Task brief template

Send this as the Agent tool `prompt`. Agents start with no memory of the conversation — everything they need must be in the brief or in files you point to.

```
TASK BRIEF
Task ID: T-0007            (exactly as in TASK_REGISTRY.md; Epic E-xx, Milestone Mx)
Assigned agent: developer   (the one accountable agent)
Supporting agents: <names or "none">   Independent reviewers: <names>
Allowed files: <exact paths/globs this agent may modify>
                (T-0059: enforced — one line, comma-separated, or bullet lines right below; globs ** and *;
                 the agent's own journal, status file and AGENT_COMMUNICATION.md are always allowed;
                 "none" = read-only. Out-of-scope edits prompt the user. Rejected, so the launch prompts:
                 "**", "*", a whole top-level folder ("web", "web/"), "..", absolute paths, entries marked
                 read-only/excluded, a second "Allowed files:" line. Prefer web/src/feature/** over web/**.)
Dependency status: <each Depends-on task and its registry status; waiver if any>
Objective: <one or two sentences: the outcome, not the steps>
Responsibilities: <what this agent must do>
Scope — in: <files/components/behaviour included>
Scope — out: <explicitly excluded; escalate if needed>
Deliverables: <files, reports, tests>
Dependencies: <tasks that must be done first, and their outputs>
Project context: <what the product is, relevant decisions (ADR ids), current state>
Affected files/components: <real paths you inspected>
Shared components touched: <list, or "none"> — coordinate before modifying
Security considerations: <data sensitivity, auth, secrets, inputs>
Acceptance criteria:
  1. <verifiable statement>
  2. ...
Required approvals: <e.g. "user approval before any migration"; or "none">
Gates this feeds: <e.g. G2, G4>
Graphify: <only for code tasks with structural questions — "use graphify query "<q>" --budget 1500
  / path / explain for dependency/impact questions; not for the files named above"; omit otherwise>
Before starting: follow .claude/skills/devsecops-orchestrator/references/agent-protocol.md
incl. §2A Token discipline (read only the files/line ranges named here; never whole lock or log
files; filter command output; terse report); read your journal's Current focus and the docs
listed above (this brief already gives the registry facts — no broad re-scan).
Return your report in the standard AGENT REPORT format.
```
Keep the brief self-contained so the agent does not need to re-read the whole project: quote the acceptance criteria and the registry facts, name the exact files.

## 3. Report template

Every agent ends with this exact structure (canonical copy: `references/agent-protocol.md` §8; each agent definition lists the fields on one line):

```
AGENT REPORT
Task ID:
Agent:
Status: COMPLETED_FOR_REVIEW | BLOCKED | PARTIAL | FAILED
Assigned scope: (files/components the brief allowed you to modify)
Work performed:
Files inspected: (paths read)
Files modified: (path — what changed)  or "none"
Commands and tests executed: (exact commands, each with its actual result / exit code)
Decisions made: (and why)
Findings: (with severity / classification where the role defines one)
Issues discovered:
Test results: (command or method → TESTED AND PASSED / TESTED AND FAILED / NOT TESTED / NOT APPLICABLE, with evidence)
Blockers: (QA BLOCKER / SECURITY BLOCKER / LEGAL COMPLIANCE BLOCKER, or "none")
Remaining work:
Recommended next steps:
Cross-agent impact: (which other agent's area this touches)
Documentation updated: (files + confirmation the write was verified)
Evidence references: (paths to test output, screenshots, logs, probe scripts — every claim above should point here)
```

Missing sections → ask the same agent for them before reviewing. How to evaluate the report: `execution-governance.md` §4.

An agent never reports `COMPLETED`; only you mark tasks completed.

## 4. Ordering and parallelism

- Run tasks in dependency order. A task whose input is another task's output waits. Full parallel/sequential conditions (dependencies, shared files, scopes, permissions, integration risk): `execution-governance.md` §2.
- Parallel is allowed only when: the tasks write to disjoint files (read-only reviews are always disjoint), neither needs the other's result, and both touch no shared component.
- The project is a Git repository. Two agents that write files run at the same time only with `isolation: "worktree"` on the Agent call; you then merge their branches and resolve conflicts. Without that, writers run one at a time. Read-only reviewers (security review, regulatory review, QA inspection without edits) may always run in parallel.
- Changes to live safeguards (`.claude/hooks/`, `.claude/settings.json`) still follow the scratch-copy-then-swap rule in `conflict-and-failure.md` — a worktree does not protect the running hook.

## 5. Reviewing a report

Before accepting a report:
- Open at least the main modified files and confirm the change is there.
- Re-run one cheap test or check if any was claimed.
- Check every acceptance criterion: met with evidence / not met / not verifiable.
- Check the agent stayed in scope and touched no shared component without coordination.
- Check its journal (`agents/<ROLE>.md`) got a dated entry.
- If something is missing, send a follow-up to the same agent (SendMessage to its id when available) instead of starting a fresh one.

Then move the task to `REVIEW`/`APPROVED`/`REJECTED`/`BLOCKED` and log it.
