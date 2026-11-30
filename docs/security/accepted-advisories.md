# Dependency advisory triage — 2026-11-30

Source: `gh api "repos/base-buzz/paystage/dependabot/alerts?state=open&per_page=100"`, read on
2026-11-30. **30 open alerts: 3 critical · 9 high · 17 medium · 1 low**, by manifest:
root `package-lock.json` 4, `apps/console` 6, `apps/hosted` 16, `apps/vouchguard` 4.

This file is the record the row's "done when" points at: every critical and high is either
upgraded to a fixed version or written here with the reason it cannot be closed and a
re-check date; medium and low are triaged in the same table.

**Result of this pass: 26 of 30 closed by upgrade. 4 accepted in writing** (1 high, 2 medium,
plus the second decode-uri-component advisory) — see "Accepted" below. `npm audit` now reports
0 vulnerabilities in `apps/console` and `apps/vouchguard`, and only the transitive `zod`
chain in `apps/hosted` and root.

**Decision key**
`upgraded` — the lockfile now resolves a fixed version, and the named tests/build ran green.
`accepted` — cannot move for a stated reason; the reason and a re-check date are recorded.

Upgrade order used: `zod`, `postcss` (both reachable in a request path) → the rest →
`tinypool` last, because a broken test runner is cheaper to defer than a broken request path.
`zod` could not move and was accepted; `postcss` was fixed by override (see row 5); `tinypool`
went last, inside the `vitest` 5 upgrade.

## Table

| # | Sev | Package | Manifest | Advisory | Vulnerable | Installed then → now | Fixed in | Exposure | Decision | Re-check |
|---|-----|---------|----------|----------|-----------|----------------------|----------|----------|----------|----------|
| 1 | critical | tinypool | hosted | GHSA-5gmw-xhrv-c9v3 | ≤ 2.1.0 | 1.1.1 → not in tree | 2.1.1 | test-runner worker pool; devDependency, never in the deployed Worker bundle | upgraded with vitest 5.1.2, which no longer depends on tinypool | — |
| 2 | critical | tinypool | hosted | GHSA-85c8-ppgw-ccpr | < 2.1.2 | 1.1.1 → not in tree | 2.1.2 | same | upgraded with vitest 5.1.2 | — |
| 3 | critical | vitest | hosted | GHSA-5xrq-8626-4rwp | < 3.2.6 | 2.1.9 → 5.1.2 | 3.2.6 | Vitest UI server arbitrary file read/execute; devDependency, UI server not exposed | upgraded 2.1.9 → 5.1.2 | — |
| 4 | high | glob | console | GHSA-5j98-mcp5-4vw2 | ≥ 10.2.0, < 10.5.0 | 10.3.3 → 14.0.7 | 10.5.0 | CLI `-c/--cmd` injection; build tooling only | upgraded via `@opennextjs/cloudflare` 1.20.15 → 1.20.19 (`@node-minify/core` 9.0.2 → 10.5.0) | — |
| 5 | high | postcss | console | GHSA-6g55-p6wh-862q | ≤ 8.5.11 | 8.4.31 → 8.5.33 | 8.5.12 | `sourceMappingURL` arbitrary file read; reachable wherever CSS is processed — highest priority with zod | upgraded by `overrides: postcss 8.5.33`; the vulnerable copy was next 15.5.29's exact pin, and next has no 15.x release that moves it | — |
| 6 | high | postcss | console | GHSA-r28c-9q8g-f849 | ≤ 8.5.17 | 8.4.31 → 8.5.33 | 8.5.18 | previous-source-map path traversal; same CSS path | upgraded (same override) | — |
| 7 | high | vite | hosted | GHSA-587h-7wmj-h5pm | ≤ 6.4.3 | 5.4.21 → 7.3.8 | 6.4.4 | launch-editor existence check; dev server only | upgraded with vitest 5.1.2 (vite 7.3.8) | — |
| 8 | high | zod | hosted | GHSA-mrhx-c7xc-m3w5 | < 4.6.6 | 3.25.76 → 3.25.76 | 4.6.6 | validation runs per request (`src/routes/guard-verdict.ts`); the vulnerable copy is transitive, the top-level request-path zod is already 4.6.7 | **accepted** — no fixed version in the major the consumers declare | 2026-12-31 |
| 9 | high | decode-uri-component | root | GHSA-qr28-fpjm-wq7f | ≤ 0.5.0 | 0.2.2 → 0.2.2 | 0.5.1 | quadratic percent-decoding DoS; transitive under the wallet/x402 chain, not on a served path | **accepted** — the fix is ESM-only and breaks its only consumer | 2026-12-31 |
| 10 | high | ws | root | GHSA-96hv-2xvq-fx4p | ≥ 8.0.0, < 8.21.0 | 8.18.0 → 8.21.0 | 8.21.0 | memory-exhaustion DoS from tiny fragments; wallet client websocket, no served socket | upgraded 8.18.0 → 8.21.0 (scoped override + re-resolution) | — |
| 11 | high | postcss | vouchguard | GHSA-6g55-p6wh-862q | ≤ 8.5.11 | 8.4.31 → 8.5.33 | 8.5.12 | `sourceMappingURL` arbitrary read; reachable in a request path | upgraded by `overrides: postcss 8.5.33` | — |
| 12 | high | postcss | vouchguard | GHSA-r28c-9q8g-f849 | ≤ 8.5.17 | 8.4.31 → 8.5.33 | 8.5.18 | previous-source-map path traversal; same CSS path | upgraded (same override) | — |
| 13 | medium | minimatch | console | GHSA-g3hv-75wg-m249 | ≥ 7.0.0, < 11.0.1 | 9.0.9 → 11.0.9 | 11.0.1 | globparts amplification DoS; build tooling only | upgraded via `@node-minify/core` 10.5.0 | — |
| 14 | medium | postcss | console | GHSA-fxqj-rqcc-2cmp | ≤ 8.5.22 | 8.4.31 → 8.5.33 | 8.5.23 | incomplete fix of GHSA-6g55; same CSS request path | upgraded | — |
| 15 | medium | postcss | console | GHSA-qx2v-qp2m-jg93 | < 8.5.10 | 8.4.31 → 8.5.33 | 8.5.10 | unescaped `</style>` in stringify output | upgraded | — |
| 16 | medium | @vitest/mocker | hosted | GHSA-82fw-gwwq-j7x9 | ≥ 2.1.0, < 4.1.11 | 2.1.9 → 5.1.2 | 4.1.11 | redirect-mock path traversal; test-time only | upgraded with vitest 5.1.2 | — |
| 17 | medium | @vitest/mocker | hosted | GHSA-qxg6-89mg-rqv8 | ≥ 2.1.0-beta.7, < 4.1.12 | 2.1.9 → 5.1.2 | 4.1.12 | manual mock registration code injection; test-time only | upgraded | — |
| 18 | medium | esbuild | hosted | GHSA-67mh-4wv8-2f99 | ≤ 0.24.2 | 0.21.5 → 0.28.2 | 0.25.0 | dev-server request reflection; the vulnerable copy was nested under vite 5 | upgraded with vitest 5.1.2 (vite 7 → esbuild 0.28.2) | — |
| 19 | medium | vite | hosted | GHSA-4w7w-66w2-5vf9 | ≤ 6.4.1 | 5.4.21 → 7.3.8 | 6.4.2 | optimized-deps `.map` path traversal; dev server | upgraded | — |
| 20 | medium | vite | hosted | GHSA-698v-4r3x-3vcv | ≤ 6.4.3 | 5.4.21 → 7.3.8 | 6.4.4 | launch-editor flag misinterpretation; dev server | upgraded | — |
| 21 | medium | vite | hosted | GHSA-fx2h-pf6j-xcff | ≤ 6.4.2 | 5.4.21 → 7.3.8 | 6.4.3 | `server.fs.deny` bypass on Windows; dev server | upgraded | — |
| 22 | medium | vite | hosted | GHSA-r825-w8mm-5pxw | ≤ 6.4.3 | 5.4.21 → 7.3.8 | 6.4.4 | launch-editor arbitrary command execution; dev server | upgraded | — |
| 23 | medium | vite | hosted | GHSA-rq7h-c2jc-7f22 | ≤ 6.4.3 | 5.4.21 → 7.3.8 | 6.4.4 | files outside `server.fs.allow` served; dev server | upgraded | — |
| 24 | medium | vite | hosted | GHSA-v6wh-96g9-6wx3 | ≤ 6.4.2 | 5.4.21 → 7.3.8 | 6.4.3 | NTLMv2 hash disclosure via UNC path; dev server | upgraded | — |
| 25 | medium | vitest | hosted | GHSA-82fw-gwwq-j7x9 | ≥ 2.1.0, < 4.1.11 | 2.1.9 → 5.1.2 | 4.1.11 | redirect-mock path traversal; test-time only | upgraded | — |
| 26 | medium | decode-uri-component | root | GHSA-vcc3-ghjq-m6fr | ≤ 0.4.2 | 0.2.2 → 0.2.2 | 0.5.0 | exponential decoding DoS; transitive, not on a request path | **accepted** — same ESM-only fix, same CJS consumer (row 9) | 2026-12-31 |
| 27 | medium | uuid | root | GHSA-w5hq-g745-h8pq | < 11.1.1 | 9.0.1 / 8.3.2 → unchanged | 11.1.1 | missing buffer bounds check in v3/v5/v6 **when `buf` is passed**; the @metamask consumers use `validate` and `uuidv4`, which take no `buf` | **accepted** — every consumer declares a major below 11 | 2026-12-31 |
| 28 | medium | postcss | vouchguard | GHSA-fxqj-rqcc-2cmp | ≤ 8.5.22 | 8.4.31 → 8.5.33 | 8.5.23 | incomplete fix of GHSA-6g55; same CSS request path | upgraded | — |
| 29 | medium | postcss | vouchguard | GHSA-qx2v-qp2m-jg93 | < 8.5.10 | 8.4.31 → 8.5.33 | 8.5.10 | unescaped `</style>` in stringify output | upgraded | — |
| 30 | low | vite | hosted | GHSA-9jrq-w75r-8gcw | ≤ 6.4.3 | 5.4.21 → 7.3.8 | 6.4.4 | cross-origin script execution via custom middleware; dev server | upgraded | — |

## Accepted, with the reason each cannot be closed

### Row 8 — `zod` 3.25.76, GHSA-mrhx-c7xc-m3w5 (high)

- **No fixed version exists in the major its consumers declare.** The advisory's patched
  versions start at 4.6.6; the newest `zod` 3.x published is **3.25.76 — the vulnerable
  version itself** (`npm view zod versions`, 2026-11-30). There is no 3.x patch to move to.
- **No parent upgrade reaches it.** The vulnerable copy is a dependency of two packages, and
  both are already at their newest release: `@coinbase/x402@2.1.0` (latest) declares
  `zod: ^3.24.2`, and `@coinbase/cdp-sdk@1.62.0` (latest) declares `zod: ^3.25.76`. Bumping
  the parents cannot produce `zod >= 4.6.6`.
- **Forcing it would be a blind cross-major rewrite inside a payment SDK.** A `3 → 4`
  override in the Coinbase facilitator client is exactly what this row forbids
  (`npm audit fix --force` behaviour), and no test we have exercises that SDK's internal
  schemas — a green suite would not be evidence.
- **The request path we own is already fixed.** `apps/hosted/src/routes/guard-verdict.ts`
  imports the top-level `zod`, which resolves to **4.6.7**; the 3.25.76 copies are inside the
  facilitator client.
- **Re-check 2026-12-31**, or as soon as `@coinbase/x402` or `@coinbase/cdp-sdk` declares
  `zod >= 4.6.6` — then the parent bump closes this with no override.

### Rows 9 and 26 — `decode-uri-component` 0.2.2, GHSA-qr28-fpjm-wq7f (high) and GHSA-vcc3-ghjq-m6fr (medium)

- **The fixed version is ESM-only.** `decode-uri-component@0.5.1` is `"type": "module"` with
  `exports: { default: "./index.js" }` and no `require` condition; the installed 0.2.2 is CJS
  and exports the function as `module.exports`.
- **Its only consumer is CJS and calls it as a function.** `query-string@7.1.3` is CJS and
  does `require('decode-uri-component')`. Forcing `0.5.1` in a throwaway tree and calling
  `query-string` fails at require time: `TypeError: qs is not a function` (tested 2026-11-30).
  So the "upgrade" is a break, not a fix.
- **No upgrade path for the consumer either.** `@walletconnect/utils@2.21.1` pins
  `query-string@7.1.3` exactly; the ESM cutover only arrives with a walletconnect release that
  moves to query-string ≥ 9.
- **Exposure.** Reached from `packages/x402-guard`'s devDependency `x402-fetch`, not from a
  served request; the DoS needs attacker-controlled percent-encoding passed to that decoder.
- **Re-check 2026-12-31**, or when `@walletconnect/utils` ships a query-string ≥ 9.

### Row 27 — `uuid` 9.0.1 / 8.3.2, GHSA-w5hq-g745-h8pq (medium)

- Fixed at **11.1.1**, a major above everything in the tree: `@metamask/utils` declares
  `uuid: ^9.0.1`, `@metamask/sdk` and `@metamask/sdk-communication-layer` declare `^8.3.2`.
  Closing it means a cross-major override inside the wallet stack.
- The advisory needs a caller-supplied `buf` passed to v3/v5/v6. The call sites in these
  packages are `validate()` and `uuidv4()`, which take no `buf` (read from the shipped
  `@metamask/sdk-communication-layer` bundle), so the vulnerable signature is not exercised.
- Medium, and the same `x402-guard` devDependency chain. **Re-check 2026-12-31**, or when
  `@metamask/utils` moves to uuid ≥ 11.

## Notes

- No alert is rated **critical** outside `apps/hosted`'s test toolchain (`tinypool` ×2,
  `vitest`). Those three were developer-machine risk, not a served request: `tinypool` and
  `vitest` are devDependencies of `apps/hosted` and were absent from the wrangler bundle; they
  are now absent from the tree too.
- No `npm audit fix --force` was run: it rewrites major versions blind, which is the failure
  mode this file exists to avoid. Every move here is a named version with a test behind it.
- `npm audit` in `apps/hosted` still lists `@coinbase/x402`, `@coinbase/cdp-sdk` and `abitype`
  as high. They are not separate advisories: all three chains resolve to the same transitive
  `zod` 3.25.76 covered by row 8, which is why dependabot reports a single `zod` alert.
- The root manifest carries the same `zod` 3.25.76 transitively (via `x402` / `x402-fetch`).
  Dependabot did not open a separate root alert for it; it is accepted under row 8's reasoning.
- Nothing was pushed. These commits are on `lane-570` only.

## Upgrade log

| Commit | Change | Verification |
|---|---|---|
| `756c944` | triage table for all 30 alerts | — |
| `6f368d9` | console + vouchguard `postcss` 8.4.31 → 8.5.33 (override); console `@opennextjs/cloudflare` 1.20.15 → 1.20.19 (`@node-minify/core` 10.5.0, `glob` 14.0.7, `minimatch` 11.0.9) | console: 414 tests pass, `next build` green, `npm audit` 0 · vouchguard: 43 tests pass, `next build` green, `npm audit` 0 |
| `3f99e6c` | root `ws` 8.18.0 (exact pin in viem 2.23.2 under `@walletconnect/utils`) → 8.21.0 | root `npm run build` + `npm test` (all packages) pass, `npm audit` ws clean |
| `c8f2438` | hosted `vitest` 2.1.9 → 5.1.2, which brings `vite` 7.3.8, `@vitest/mocker` 5.1.2, `esbuild` 0.28.2 and removes `tinypool`; `vite` and `@types/node` ^22 declared to satisfy vitest 5's peers; `@cloudflare/workers-types` ^4 → ^5.20261104.1 to match wrangler 4.158's optional peer | hosted: 354 tests pass, `tsc --noEmit` clean, `npm audit` reduced to the zod chain |
| final doc commit | decisions above | `node scripts/ci-local.mjs` (see below) |

**ci-local:** run once at the end of this pass on commit `9551d34` (the commit that adds this
line is docs-only). Last line:

```
ci-local: clean install, build, tests and checks all pass — CI should go green.
```
