# Gates and Release

Six gates. Their conditions and independent verifiers are defined authoritatively in `project-management/RELEASE_GATES.md` ("Gate definitions"); which tasks need which gates is in TASK_REGISTRY.md. This file is the procedure. Each result is one of `PASSED`, `FAILED`, `BLOCKED`, `NOT APPLICABLE`. A `NOT APPLICABLE` always carries a written justification.

| Gate | Owner of evidence | Checks |
|---|---|---|
| G1 ARCHITECTURE | orchestrator (+ developer, security, ui/ux as needed) | Architecture fit, dependencies, security implications, accessibility, regulatory implications, scalability. Decision recorded as an ADR. |
| G2 IMPLEMENTATION | orchestrator reviewing developer output | Code quality, component ownership respected, compatibility, consistency with conventions, docs updated, tests exist and run, `code-health.js` passes on the changed source tree (or every flagged item is justified). |
| G3 SECURITY | security-engineer | Applicable controls present, no open Critical/High findings, secrets clean, dependencies checked, remediation done or accepted. |
| G4 QA | qa-engineer, with accessibility-compliance (and seo-specialist for public pages) | Functional correctness, regression, accessibility (WCAG 2.2 AA tested by QA; Israeli SI 5568 conformity — WCAG 2.0 AA plus 4.1.1 — decided by accessibility-compliance, manual + automated), responsive across the viewport set, browsers, visual consistency; for public pages also titles/descriptions, headings, indexability, schema validity and Core Web Vitals; **performance** at integration and release gates per `docs/quality/performance-test-standard.md` (criteria approved by QA before the run; optimizer profiles, never accepts). |
| G5 REGULATORY | regulatory-compliance, with accessibility-compliance | Applicable Israeli obligations identified and met, or open items documented; accessibility legal duties (accessibility statement, documents, video, exemptions) confirmed by accessibility-compliance; counsel-review items listed. |
| G6 RELEASE READINESS | orchestrator | All of the above consolidated; open risks listed; no capacity statement without a passed test on production-representative infrastructure (ADR-008); user authorization for deployment obtained. |

## When each gate applies

- G1 applies when the task adds or changes a component, data model, dependency, integration or shared pattern. Pure copy/style fixes: `NOT APPLICABLE — no architectural change`.
- G2 applies whenever code changed.
- G3 applies whenever code, config, dependencies or infrastructure changed in a way that touches data, auth, input handling, secrets or network exposure. Justify N/A otherwise.
- G4 applies to anything a user can see or use. Backend-only changes still need functional/regression evidence. The performance part applies at integration gates (data-heavy or sensitive slices, foundation baseline) and release gates — not to every minor change.
- G5 applies when the change touches personal data, payments, messaging, marketing claims, legal texts, cookies/tracking, accessibility obligations, or third-party data sharing.
- G6 applies to anything going to production.

## Recording

Append a row to `project-management/RELEASE_GATES.md`, one per gate per task. The evidence states what was tested, what was NOT tested, and what is risk-accepted (by whom); conditions name owner and closing task. The verifier is never the task's accountable agent:

```
| T-0007 | G3 | PASSED | 2026-11-24 | security-engineer | No Critical/High; see SECURITY_STATUS 2026-11-24 entry |
| T-0007 | G1 | NOT APPLICABLE | 2026-11-24 | orchestrator | Justification: text-only change, no new component |
```

A later row for the same task and gate supersedes the earlier one (history stays). Then run:

```
node .claude/skills/devsecops-orchestrator/scripts/pm.js release-check T-0007
```

It fails unless all six gates have a latest result of `PASSED` or `NOT APPLICABLE` with a justification. A failing check means no release approval.

## Release decision

1. Consolidate gate results, open findings by severity, open blockers, residual risks (RISK_REGISTER).
2. Any open QA / SECURITY / LEGAL COMPLIANCE BLOCKER → not ready. Tell the user exactly what blocks it.
3. Critical unresolved findings block release unless an authorized human explicitly accepts the documented risk, in writing in the chat, where legally and operationally permissible. Record the acceptance (who, when, what risk, why) in RISK_REGISTER and AGENT_COMMUNICATION. Mandatory legal obligations cannot be accepted away.
4. Ready → ask the user to authorize the production deployment, naming what will be deployed and where. Only after a clear yes does `operations-engineer` deploy.
5. After deployment: record in CHANGELOG, PROJECT_STATUS, and mark the task `COMPLETED` once post-deploy checks pass.

### Strict release check (T-0059)

`pm.js release-ready <TASK-ID>` must pass in addition to `release-check` before step 4. Gate verifiers it accepts: G1 orchestrator (+ security-engineer), G2 orchestrator, G3 security-engineer, G4 qa-engineer (required) + accessibility-compliance / seo-specialist, G5 regulatory-compliance (required) + accessibility-compliance, G6 orchestrator + the user (required). For G3–G5 the verifier must not be the task's accountable agent and must have a recorded Agent invocation with the Task ID. Evidence cells must name a file in the repo or a commit; named files must exist. To accept an open High/Critical risk, the user's G6 row says `Accepted risks: R-xxx, R-yyy` (and the acceptance is recorded per step 3). `PASSED WITH CONDITIONS` is not releasable (G3 M-6): close the conditions and record a plain `PASSED` row.

Gate row convention (G3 M-5): a row counts for the whole task only when its Task cell is the bare ID (`T-0022`) or `T-0022 (whole task)`. Rows for a part (`T-0022 (increment E)`, `T-0022 (F01 auth pages)`) are kept as history and shown as warnings but never satisfy a gate. A FAILED or BLOCKED row stays decisive until a later row of the same gate passes.

### Release readiness statement

When you report a release as ready, state the limits of the assurance (SKILL.md "Assurance limits"):
- Records: `release-ready` result (it shows records are complete and backed by files — not that the reviews were correct).
- Deterministic checks: which CI jobs ran on the released commit and their result; tests that ran only in an agent session say so.
- Security: AI review only, or also an external test / penetration test; if not, why the risk does not justify one.
- Legal and accessibility: whether qualified Israeli counsel or a certified accessibility auditor reviewed the items that need interpretation; if not, list those items as open.
- Residual risks the user accepted (risk IDs).
