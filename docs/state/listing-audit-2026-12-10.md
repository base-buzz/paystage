# Listing audit — mcp.so and mcp.directory (2026-12-10)

Row #953. Audits the **published fields** of each third-party listing against the package we
actually publish: version, tool count, and install/config (transport, command, args).

No logins, no edits, no posts. Every listing value below is quoted from a page fetched on the
**read date**, and every package value is read from this tree (or the npm registry where noted).

## Expected values (the package truth)

<!-- listing-audit:expected
{
  "package": "@paystage/mcp",
  "version": "0.8.19",
  "toolCount": 10,
  "toolsFile": "packages/mcp/src/tools.ts",
  "toolsExport": "TOOL_NAMES"
}
-->

| Truth | Value | Source |
|---|---|---|
| Package version | `0.8.19` | [`packages/mcp/package.json:3`](../../packages/mcp/package.json#L3); npm `latest` was also `0.8.19` on 2026-12-10 (`https://registry.npmjs.org/@paystage%2Fmcp/latest`) |
| Tool count | `10` | `TOOL_NAMES`, [`packages/mcp/src/tools.ts:37-48`](../../packages/mcp/src/tools.ts#L37-L48) |
| Transport | `stdio` | [`packages/mcp/README.md:61`](../../packages/mcp/README.md#L61) — “The package exposes a `stdio` MCP server (bin: `paystage-mcp`).” |
| Command | `npx` | [`packages/mcp/README.md:69`](../../packages/mcp/README.md#L69) |
| Args | `["-y", "-p", "@paystage/mcp", "paystage-mcp"]` | [`packages/mcp/README.md:70`](../../packages/mcp/README.md#L70); same command at [`README.md:50`](../../packages/mcp/README.md#L50) |
| Env keys | `PAYSTAGE_POLICY_PATH`, `PAYSTAGE_RPC_URL` (both optional) | [`packages/mcp/README.md:72`](../../packages/mcp/README.md#L72), [`README.md:81-82`](../../packages/mcp/README.md#L81-L82) |

`TOOL_NAMES` entries counted at the line above: `evaluate_mcp_payment`,
`list_outstanding_auths`, `evaluate_outstanding_auths`, `evaluate_hip3_trade`,
`evaluate_velocity`, `verify_receipt`, `decode_payment_required`, `validate_policy`,
`evaluate_batch`, `request_testnet_funds` — **10**.

## URLs and read dates

| URL | Outcome | Read |
|---|---|---|
| `https://mcp.so/servers/paystage-6d8a8f` | HTTP 200, page read | 2026-12-10 (NZDT) |
| `https://mcp.directory/servers/paystage` | HTTP 404 — no such listing | 2026-12-10 (NZDT) |
| `https://mcp.directory/servers?q=paystage` | HTTP 200, but the unfiltered browse page (query not handled); no PayStage result | 2026-12-10 (NZDT) |
| `https://mcp.directory/sitemap.xml` | HTTP 200; 13,327 `<loc>` entries, **0** containing “paystage” | 2026-12-10 (NZDT) |
| `https://mcp.directory/servers?page=1..50` | all 50 browse pages scanned; no “paystage” | 2026-12-10 (NZDT) |

## Comparison table

One row per listing-field. “Not shown” means the page did not publish the field; nothing is
inferred from adjacent prose.

| Listing | Field | Listing value (quoted) | Package truth | Verdict |
|---|---|---|---|---|
| mcp.so | version | “Current release: **@paystage/mcp 0.8.19** — ten tools.” (page also says “Last updated 2026-12-08”) | `0.8.19` | **match** |
| mcp.so | tool count | “ten tools”, and the “The ten tools” section lists 10 items | 10 | **match** |
| mcp.so | tool list (names/machine-readable) | “Tool list not available yet … This listing does not currently have a tool list to display.” | 10 named tools | **not shown** |
| mcp.so | transport | No transport field. Prose only: “runs locally over MCP”. | `stdio` | **not shown** |
| mcp.so | command | `"command": "npx"` | `npx` | **match** |
| mcp.so | args | `"args": ["-y", "@paystage/mcp"]` | `["-y", "-p", "@paystage/mcp", "paystage-mcp"]` | **mismatch** — omits `-p` and the explicit `paystage-mcp` bin; `npx` falls back to the bin named `mcp` (defined in `package.json`), so it can resolve, but it is not the documented invocation and depends on npx’s bin-name heuristic |
| mcp.so | env | Two config blocks on the same page: `PAYSTAGE_POLICY_PATH` + `PAYSTAGE_RPC_URL`, with RPC `https://mainnet.base.org` in one and `https://base.publicnode.com` in the other | Both keys documented; README config shows `PAYSTAGE_POLICY_PATH` only (`PAYSTAGE_RPC_URL` documented as optional) | **match (keys) / inconsistent example** — both keys are ours; the two blocks disagree with each other on the RPC URL |
| mcp.directory | listing | No listing exists (see URLs above: 404 page; absent from sitemap) | — | **not shown** |
| mcp.directory | version | — no listing | `0.8.19` | **not shown** |
| mcp.directory | tool count | — no listing | 10 | **not shown** |
| mcp.directory | transport | — no listing | `stdio` | **not shown** |
| mcp.directory | command | — no listing | `npx` | **not shown** |
| mcp.directory | args | — no listing | `["-y", "-p", "@paystage/mcp", "paystage-mcp"]` | **not shown** |

### Verdict summary

- **mcp.so: 4 match, 1 mismatch (args), 2 not shown (tool list, transport).** Version and the
  human-readable tool count are current.
- **mcp.directory: no listing, so every field is not shown.** This is a submission gap, not a
  stale field.

Noted outside the three audited fields: mcp.so still describes the product as “a read-only
spend gate” while the full `/mcp` surface includes `request_testnet_funds`
(`readOnlyHint: false`). That copy is not a version/tool-count/config field, so it is not scored
here, but it should be corrected in the same listing edit.

## What changes, and who changes it

Everything below needs an account on the third-party site, so it is an **operator action**.
Nothing here can be fixed by a commit in this repository.

| # | Change | Where | Who |
|---|---|---|---|
| 1 | Update args from `["-y", "@paystage/mcp"]` to `["-y", "-p", "@paystage/mcp", "paystage-mcp"]` (match `packages/mcp/README.md:70`) | mcp.so listing edit / submission form | **Operator** — requires an mcp.so account; we must not log in |
| 2 | Make the two mcp.so config blocks agree on `PAYSTAGE_RPC_URL` (currently `mainnet.base.org` vs `base.publicnode.com`) | mcp.so listing body | **Operator** — same account/edit |
| 3 | Populate the structured tool list (currently “Tool list not available yet”), or accept the crawl-populated state if mcp.so does not expose an editor field for it | mcp.so listing | **Operator** — account-gated; ask mcp.so support/editor if the field is not editable |
| 4 | Create the listing at `https://mcp.directory/submit` (version, 10 tools, stdio, `npx`, README args) | mcp.directory | **Operator** — submission requires an account/identity |
| 5 | Add `mcp.directory` to the distribution inventory `/work/ops/docs/state/distribution.json` so `scripts/check-listings.mjs` can see it | `/work/ops` (not writable from this worktree) | **Ops/parent** — the surface is absent from the inventory today, which is why the absence went unnoticed |

No field here is changeable by us without an account; the repo-side deliverable is this audit
plus `scripts/check-listing-audit.mjs`, which goes red when the expected version or tool count
drifts from the package.
