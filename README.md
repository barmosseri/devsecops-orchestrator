# devsecops-orchestrator

A Claude Code skill that runs a project through one orchestrator (the main conversation) and nine specialist
subagents, with a task registry, append-only project records, six release gates, and hooks that turn part of
the written governance into technical checks.

## What is in this folder, and what is not

| Part | Location | In this skill folder |
|---|---|---|
| Orchestrator instructions | `SKILL.md`, `references/*.md` | yes |
| Record tooling (registry, gates, evidence, dashboard, release readiness, integrity, scope audit) | `scripts/pm*.js` | yes |
| Code and graph checks | `scripts/code-health.js`, `scripts/graph-scan.js`, `scripts/graph-scan-safe.js` | yes |
| Nine worker definitions | `.claude/agents/*.md` of the host project | **no** — install separately |
| Governance hooks (guard, scope guard, MCP action policy) | `.claude/hooks/` of the host project | **no** — install separately |
| Hook registration and permissions | `.claude/settings.json` of the host project | **no** |
| Project records | `project-management/`, `agents/` of the host project | **no** — created per project |

Without the hooks the skill still works, but every rule becomes an instruction only. `pm.js integrity`
reports exactly what is missing.

## Install

1. Copy this folder to `<project>/.claude/skills/devsecops-orchestrator/`.
2. Copy the agent definitions to `<project>/.claude/agents/` and the hooks to `<project>/.claude/hooks/`.
3. Register the hooks in `<project>/.claude/settings.json` (events and matchers: `pm-integrity.js`, `EXPECTED`).
4. Create the records listed in `references/documentation-rules.md` (`pm.js check` lists missing ones).
5. Run `node .claude/skills/devsecops-orchestrator/scripts/pm.js integrity` and `pm.js check` — both must pass.

Requirements: Node.js 18+ (no npm dependencies), Git.

## Tests

- `node scripts/t0059.test.js` — self-contained: builds its own fixture; hook tests run only when the hooks are installed next to the skill.
- `node scripts/code-health.test.js`, `node scripts/graph-scan.test.js` — self-contained.
- `node scripts/pm.test.js` — runs against a copy of the host project's records (`PM_TEST_ROOT` to point elsewhere).

## Assurance limits

The checks prove that records are complete, consistent and backed by files. They do not prove that an AI
review was correct. See `SKILL.md` "Assurance limits": AI security review is not an external security test,
AI QA is not deterministic CI, AI regulatory review is not legal advice.

## Not decided here

License, a public package (README for the public repository, CI of its own, generic evaluation scenarios)
are the maintainer's decisions; nothing in this folder assumes one.
