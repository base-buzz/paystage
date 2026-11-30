# Console vitest baseline (before the v5 upgrade)

Row: #451 — upgrade vitest v2 → v5 in `apps/console`.
Branch: `lane-451`. Recorded: 2026-11-30.

> **Trap: `apps/console` is not an npm workspace.** Root `workspaces` covers
> `packages/*` only, so a root `npm ci` never installs the console's dependencies and
> `npx vitest run --root apps/console` run from the repo root loads a *different* vitest
> binary (the hoisted one). Always `cd apps/console` and run its own `npx vitest`.

## Numbers

| measure | value |
|---|---|
| test files | **35 passed (35)** |
| tests | **414 passed (414)** |
| failed | 0 |
| skipped | 0 |

Unmodified `apps/console` on vitest **3.2.7** (`apps/console/package.json` declares
`"vitest": "^3.2.7"`; it is not v2 as the row title assumed).

## Exact commands

```sh
# root deps
npm ci --ignore-scripts

# apps/console is NOT an npm workspace (root "workspaces" covers packages/* only),
# so its own deps must be installed from its own lockfile:
cd apps/console && npm ci --ignore-scripts

# baseline run — must use the console-local vitest
cd apps/console && npx vitest run
```

Result tail:

```
 Test Files  35 passed (35)
      Tests  414 passed (414)
   Duration  3.51s
```

## Why the first measurement was wrong (do not repeat this)

`npx vitest run --root apps/console` **from the repo root** does not use the console's
runner. It resolves the root `node_modules`, which has vitest **4.1.12** hoisted by a
different package, and `apps/console/node_modules` was empty, so 15 files failed with
`Cannot find package 'react-dom/server'` and one with a missing `/docs/state/...`
absolute path. That produced a misleading `16 failed | 19 passed (35)` /
`172 passed (172)`.

The suite must be run from `apps/console` after installing its own dependencies.
The number to hold constant across the upgrade is **414 passing tests in 35 files**.

## Outcome on vitest 5.1.2

After upgrading to vitest **5.1.2** (vite **7.3.8**), the unmodified suite reported
**35 passed (35) / 414 passed (414)** — identical to the baseline. No test file was
skipped, excluded or rewritten, and `apps/console/vitest.config.ts` needed no change:
it uses no `workspace`/`projects`, no `globals`, no `poolOptions`, no
`environmentMatchGlobs`, and an explicit `include`. The upgrade is therefore a runner
and dependency change, not a config rewrite.

The v5 defaults that could have changed behaviour silently were checked rather than
assumed: `clearMocks: true` (no test depends on mock call history surviving between
tests — the counts are unchanged) and hoisted-mock placement (`vi.mock`/`vi.hoisted`
are already top-level in the two files that use them).

