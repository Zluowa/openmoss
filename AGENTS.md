# Moss: rules for agents

Moss is a desktop AI workspace (Electron shell, React web client, local server, Expo phone app).
These rules are the whole process. There is nothing else to read before you start.

## Who

- One lead session plans the architecture, writes work orders and accepts the integrated build.
- Workers are coding sessions, one per work order. No standing roles, no reviewer sessions.
- The owner does not read code and writes Chinese. Anything addressed to him is plain Simplified
  Chinese, conclusion first, no code, no paths, no jargon.

## What "done" means

The owner uses Moss all day the way he uses Codex and Claude desktop. A change is done when it
works in the real Moss window the way he would use it. Passing checks is not done.

- Fix the cause. Never cover a problem with a notice, a fallback or a new setting.
- One logic, one component. Reuse what `apps/web/src/components/ui` has; if it lacks something,
  add it there once.
- No explanatory or decorative UI. Simplified Chinese first.
- Open defaults follow Claude desktop. The brand is Moss everywhere.

## Flow

1. `bun run ws new <name>` in the shared checkout makes your worktree. Work only there. Never
   `bun install` in it.
2. Make the change. Run the checks for what you touched: `bun run fmt:check`, `bun run lint`,
   the typecheck of the package you changed, and its tests.
3. Push, open the pull request against `main`, wait for the `moss-gates` check.
4. Green: squash-merge your own pull request, pinned to the head SHA
   (`gh pr merge --squash --match-head-commit <sha>`). Then `bun run ws release <name>`.
5. One line on the team board in Chinese when you start, one when you finish.

No review session, no sign-off labels, no proof screenshots, no separate merge agent. If the gate
fails for a reason unrelated to your change, fix or delete the broken check in the same pull
request and say so in its body.

## The gate

`.github/workflows/ci.yml`, run free on the public mirror for every pull request: format, lint
(oxlint), typecheck, the tests of the packages the change reaches, build, and the migration
lineage check. The mirror export refuses secrets. Nothing else blocks a merge.

## Tests and checks

- Write a test only when it protects behaviour a user would notice or data that cannot be
  recovered: storage, migrations, sync, protocol and contracts, money, accounts, agent runtime
  orchestration, parsing and document models.
- No tests of class names, copy strings, DOM shape, snapshots, mocks of mocks, or our own tooling.
  A browser test (`*.browser.tsx`) drives a whole user flow on a main surface, or it does not exist.
- A flaky test is fixed or deleted the day it flakes. There is no quarantine list.
- Do not add checks, ratchets, baselines, guards, feature flags, fallbacks or compatibility shims
  "to be safe". If something you are about to add exists only to prevent a mistake nobody has
  made, leave it out.

## Spend tokens like money

- Search first, then read the part you need. Never read a whole status file, an old round, a
  transcript or a large source file end to end.
- Only the newest state matters: the newest lead status, the problem ledger, your work order.
- No subagent fan-out unless the parts are really independent. No polling loops. Reports are ten
  lines or fewer.
- One heavy build or full test run at a time on the shared PC (`bun run ws lane <name> -- ...`).

## Limits that stay (the owner's property)

- Owner only: paying or spending, signing in (passwords, codes, biometrics), deleting user data,
  backups or unmerged work.
- Never touch the owner's own Moss profile, his running Moss, his Codex home or other projects on
  the PC. Real-window checks run in an isolated, off-screen instance (`bun run accept`); stop only
  processes you started, never kill a process tree.
- Never print, log or commit a secret.
- A stable release goes out only after the lead has walked the integrated build with zero known
  problems, Windows, Mac and Android together, and the owner has said yes to that version.
