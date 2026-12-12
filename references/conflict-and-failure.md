# Conflicts, Shared Components, Failures

## Ownership

- Each task brief names the files an agent may modify. Files outside that list are read-only for that agent.
- **Shared components** are anything used by more than one feature or owned by more than one role: design tokens/theme, layout shell, auth/session code, API client, DB schema and migrations, CI/CD config, `.claude/` config, legal pages, the docs in `project-management/`. Record the current list under `## Current shared components` in `ARCHITECTURE_DECISIONS.md`.
- Changing a shared component needs your explicit go-ahead in the brief, and you tell every agent whose work depends on it (log in `AGENT_COMMUNICATION.md`).

## Preventing overwrites

- The project is a Git repository (since 2026-11-24, branch `main`). Check `git status` before delegating; never overwrite uncommitted user work.
- Writers that run in parallel use the Agent tool's `isolation: "worktree"`; each gets its own copy on its own branch and you merge the results, resolving conflicts yourself. Otherwise run file-writing agents one at a time. Read-only reviews may always run in parallel.
- For larger tasks, use one branch per task (`task/T-0012-short-name`) and merge into `main` after the task is approved.
- Before an agent edits a file, it reads the current version (the Edit tool requires this anyway) and never replaces a whole existing file it did not create in this task.
- Only one Claude session should run orchestration in this project at a time (see AGENT_COMMUNICATION, coordination note 2026-11-24).
- The PostToolUse hook logs every Edit/Write to `project-management/logs/changes.jsonl`, so you can see who touched what.

## Changing live safeguards (hooks, settings)

Hooks run on every tool call, including the one editing them. An intermediate save that fails to load can block every tool in the project (incident T-0004, 2026-11-24). So:
- Never brief an agent to edit `.claude/hooks/*` or `.claude/settings.json` in place. Copy the files to the scratchpad, have the agent work and test there, then **you** verify and swap them in with one copy.
- After the swap, run `node --check`, the test suite, and one live check (e.g. a denied doc overwrite).
- `guard-launcher.js` is the stable entry point: it turns load failures of the main hook into an "ask" prompt instead of a block. Keep it tiny and change it only with the same care.
- If the hook is broken anyway, the user must fix it outside Claude Code; give them the smallest exact edit.

## Resolving conflicts

When two agents disagree (designer vs. QA on a pattern, optimizer vs. security on caching, developer vs. regulatory on data retention):
1. Get both positions in writing (their reports).
2. Decide by this priority: legal obligations → security → accessibility → correctness → maintainability → performance → aesthetics. Marginal gains never override a higher priority.
3. If the decision is project-wide or a real trade-off the user should own, ask the user.
4. Record the decision as an ADR and log it in `AGENT_COMMUNICATION.md`; tell both agents.

## Failure handling (agents)

On unexpected behaviour, conflicting instructions, a blocker, or a potentially damaging situation, the agent:
1. Stops the affected operation.
2. Leaves the working implementation intact (no half-applied destructive change).
3. Writes a `BLOCKED` entry in its journal.
4. Lists affected components.
5. Returns a report with Status `BLOCKED`, the issue, and proposed corrective actions.
6. Does not resume until you say so.

## Failure handling (orchestrator)

- An Agent call that errors, times out or returns nothing → record it in `AGENT_COMMUNICATION.md` and tell the user. Retry once if the cause is transient; otherwise re-plan.
- A missing tool, file or external resource → report the limitation; never fill the gap with invented output.
- A report that contradicts the files → `REJECTED` (or follow-up), log a `CORRECTION`.
- Critical security issue, data loss risk, or legal blocker → stop related work and tell the user immediately.
