# Dependency advisory triage — 2026-11-30

Source: `gh api "repos/base-buzz/paystage/dependabot/alerts?state=open&per_page=100"`, read on
2026-11-30. **30 open alerts: 3 critical · 9 high · 17 medium · 1 low**, by manifest:
root `package-lock.json` 4, `apps/console` 6, `apps/hosted` 16, `apps/vouchguard` 4.

This file is the record the row's "done when" points at: every critical and high is either
upgraded to a fixed version or written here with the reason it cannot be closed and a
re-check date; medium and low are triaged in the same table.

**Decision key**
`upgraded` — the lockfile now resolves a fixed version, tests run.
`accepted` — cannot move for a stated reason; the reason and a re-check date are in the row.
`to fix` — open, no reason to accept yet.

Upgrade order for this pass: `zod`, `postcss` (both reachable in a request path) → the rest
→ `tinypool` last, because a broken test runner is cheaper to defer than a broken request path.

## Table

| # | Sev | Package | Manifest | Advisory | Vulnerable | Installed | Fixed in | Exposure | Decision | Re-check |
|---|-----|---------|----------|----------|-----------|-----------|----------|----------|----------|----------|
| 1 | critical | tinypool | hosted | GHSA-5gmw-xhrv-c9v3 | ≤ 2.1.0 | 1.1.1 | 2.1.1 | test runner worker pool; devDependency, never in the deployed Worker bundle | to fix | 2026-12-31 |
| 2 | critical | tinypool | hosted | GHSA-85c8-ppgw-ccpr | < 2.1.2 | 1.1.1 | 2.1.2 | test runner worker pool; devDependency, never in the deployed Worker bundle | to fix | 2026-12-31 |
| 3 | critical | vitest | hosted | GHSA-5xrq-8626-4rwp | < 3.2.6 | 2.1.9 | 3.2.6 | Vitest UI server arbitrary file read/execute; devDependency, UI server not exposed | to fix | 2026-12-31 |
| 4 | high | glob | console | GHSA-5j98-mcp5-4vw2 | ≥ 10.2.0, < 10.5.0 | 10.3.3 (nested, `@node-minify/core`) | 10.5.0 | CLI `-c/--cmd` injection; build tooling only, no request path | to fix | 2026-12-31 |
| 5 | high | postcss | console | GHSA-6g55-p6wh-862q | ≤ 8.5.11 | 8.4.31 (nested, `next`) | 8.5.12 | CSS processing; `sourceMappingURL` read — reachable in a request path (CSS pipeline), highest priority with zod | to fix | 2026-12-31 |
| 6 | high | postcss | console | GHSA-r28c-9q8g-f849 | ≤ 8.5.17 | 8.4.31 (nested, `next`) | 8.5.18 | CSS processing; previous-source-map auto-load path traversal, reachable in a request path | to fix | 2026-12-31 |
| 7 | high | vite | hosted | GHSA-587h-7wmj-h5pm | ≤ 6.4.3 | 5.4.21 | 6.4.4 | launch-editor existence check (Windows); dev server only | to fix | 2026-12-31 |
| 8 | high | zod | hosted | GHSA-mrhx-c7xc-m3w5 | < 4.6.6 | 3.25.76 (nested, `@coinbase/x402`/`@coinbase/cdp-sdk`); top-level zod 4.6.7 already fixed | 4.6.6 | validation runs per request (`src/routes/guard-verdict.ts`); memory exhaustion on oversized constrained collections, highest priority with postcss | to fix | 2026-12-31 |
| 9 | high | decode-uri-component | root | GHSA-qr28-fpjm-wq7f | ≤ 0.5.0 | 0.2.2 | 0.5.1 | quadratic percent-decoding DoS; transitive under the wallet/x402 chain, not called on a request path | to fix | 2026-12-31 |
| 10 | high | ws | root | GHSA-96hv-2xvq-fx4p | ≥ 8.0.0, < 8.21.0 | 8.18.0 (nested, `@reown/*`); top-level ws 8.21.0 already fixed | 8.21.0 | memory-exhaustion DoS from tiny fragments; wallet client websocket, no served socket | to fix | 2026-12-31 |
| 11 | high | postcss | vouchguard | GHSA-6g55-p6wh-862q | ≤ 8.5.11 | 8.4.31 (nested, `next`) | 8.5.12 | CSS processing; `sourceMappingURL` arbitrary read, reachable in a request path | to fix | 2026-12-31 |
| 12 | high | postcss | vouchguard | GHSA-r28c-9q8g-f849 | ≤ 8.5.17 | 8.4.31 (nested, `next`) | 8.5.18 | CSS processing; previous-source-map path traversal, reachable in a request path | to fix | 2026-12-31 |
| 13 | medium | minimatch | console | GHSA-g3hv-75wg-m249 | ≥ 7.0.0, < 11.0.1 | 9.0.9 (nested, `@node-minify/core`) | 11.0.1 | globparts amplification DoS; build tooling only | to fix | 2026-12-31 |
| 14 | medium | postcss | console | GHSA-fxqj-rqcc-2cmp | ≤ 8.5.22 | 8.4.31 (nested, `next`) | 8.5.23 | incomplete fix of GHSA-6g55; same CSS request path | to fix | 2026-12-31 |
| 15 | medium | postcss | console | GHSA-qx2v-qp2m-jg93 | < 8.5.10 | 8.4.31 (nested, `next`) | 8.5.10 | unescaped `</style>` in stringify output; needs attacker-controlled CSS to be stringified | to fix | 2026-12-31 |
| 16 | medium | @vitest/mocker | hosted | GHSA-82fw-gwwq-j7x9 | ≥ 2.1.0, < 4.1.11 | 2.1.9 | 4.1.11 | redirect-mock path traversal; test-time only | to fix | 2026-12-31 |
| 17 | medium | @vitest/mocker | hosted | GHSA-qxg6-89mg-rqv8 | ≥ 2.1.0-beta.7, < 4.1.12 | 2.1.9 | 4.1.12 | manual mock registration code injection; test-time only | to fix | 2026-12-31 |
| 18 | medium | esbuild | hosted | GHSA-67mh-4wv8-2f99 | ≤ 0.24.2 | 0.25.12 | 0.25.0 | dev-server request reflection; devDependency | to fix | 2026-12-31 |
| 19 | medium | vite | hosted | GHSA-4w7w-66w2-5vf9 | ≤ 6.4.1 | 5.4.21 | 6.4.2 | optimized-deps `.map` path traversal; dev server | to fix | 2026-12-31 |
| 20 | medium | vite | hosted | GHSA-698v-4r3x-3vcv | ≤ 6.4.3 | 5.4.21 | 6.4.4 | launch-editor flag misinterpretation (Windows); dev server | to fix | 2026-12-31 |
| 21 | medium | vite | hosted | GHSA-fx2h-pf6j-xcff | ≤ 6.4.2 | 5.4.21 | 6.4.3 | `server.fs.deny` bypass on Windows alternate paths; dev server | to fix | 2026-12-31 |
| 22 | medium | vite | hosted | GHSA-r825-w8mm-5pxw | ≤ 6.4.3 | 5.4.21 | 6.4.4 | launch-editor arbitrary command execution; dev server | to fix | 2026-12-31 |
| 23 | medium | vite | hosted | GHSA-rq7h-c2jc-7f22 | ≤ 6.4.3 | 5.4.21 | 6.4.4 | files outside `server.fs.allow` served; dev server | to fix | 2026-12-31 |
| 24 | medium | vite | hosted | GHSA-v6wh-96g9-6wx3 | ≤ 6.4.2 | 5.4.21 | 6.4.3 | NTLMv2 hash disclosure via UNC path (Windows); dev server | to fix | 2026-12-31 |
| 25 | medium | vitest | hosted | GHSA-82fw-gwwq-j7x9 | ≥ 2.1.0, < 4.1.11 | 2.1.9 | 4.1.11 | redirect-mock path traversal; test-time only | to fix | 2026-12-31 |
| 26 | medium | decode-uri-component | root | GHSA-vcc3-ghjq-m6fr | ≤ 0.4.2 | 0.2.2 | 0.5.0 | exponential decoding DoS; transitive, not on a request path | to fix | 2026-12-31 |
| 27 | medium | uuid | root | GHSA-w5hq-g745-h8pq | < 11.1.1 | 9.0.1 / 8.3.2 (transitive) | 11.1.1 | missing buffer bounds check in v3/v5/v6 when `buf` is passed; no call site passes `buf` | to fix | 2026-12-31 |
| 28 | medium | postcss | vouchguard | GHSA-fxqj-rqcc-2cmp | ≤ 8.5.22 | 8.4.31 (nested, `next`) | 8.5.23 | incomplete fix of GHSA-6g55; same CSS request path | to fix | 2026-12-31 |
| 29 | medium | postcss | vouchguard | GHSA-qx2v-qp2m-jg93 | < 8.5.10 | 8.4.31 (nested, `next`) | 8.5.10 | unescaped `</style>` in stringify output; needs attacker-controlled CSS | to fix | 2026-12-31 |
| 30 | low | vite | hosted | GHSA-9jrq-w75r-8gcw | ≤ 6.4.3 | 5.4.21 | 6.4.4 | cross-origin script execution via custom middleware; dev server | to fix | 2026-12-31 |

## Notes

- No alert is rated **critical** outside `apps/hosted`'s test toolchain (`tinypool` ×2, `vitest`).
  Those three are developer-machine risk, not a served request: `tinypool` and `vitest` are
  devDependencies of `apps/hosted` and are absent from the wrangler bundle.
- The two reachable-in-a-request-path families are `zod` (row 8) and `postcss` (rows 5, 6, 11,
  12, 14, 15, 28, 29). Both are worked first; see "Upgrade log" below for what actually moved.
- No `npm audit fix --force` was run: it rewrites major versions blind, which is the failure
  mode this file exists to avoid.

## Upgrade log

Filled in by the upgrade pass; each entry names the commit, the before→after version, and the
test command that ran against it.

_(pending first upgrade)_
