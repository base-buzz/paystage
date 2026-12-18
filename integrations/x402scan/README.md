# x402scan × PayStage — preserve unknown x402 extensions

`Merit-Systems/x402scan` parses a v2 `402 Payment Required` response through
`apps/scan/src/lib/x402/v2/schema.ts`. Its `extensionsSchemaV2` declares only `bazaar`, and Zod strips
unknown keys, so every other extension in the challenge — including the Bazaar's own `builder-code`
and PayStage's `paystage.provenance` — is dropped before the resource is stored or served. The resource
upsert in `apps/scan/src/lib/resources.ts` also only kept `pricingMode`, `price` and `description` in
metadata.

The patch in this directory preserves unknown extension keys, exposes the non-bazaar payloads through
`getCustomExtensions()`, and retains them in `Resources.metadata.extensions` (returned by the existing
resource APIs, no migration). The full upstream PR description and proof are in
[`docs/state/x402scan-extensions.md`](../../docs/state/x402scan-extensions.md).

## Files

| File | Purpose |
|---|---|
| `x402scan-extensions.patch` | Upstream-ready diff against `Merit-Systems/x402scan` commit `306ec17`: catchall extensions schema, metadata retention, vitest regression test. |

## Verify it

```sh
git clone --depth 1 https://github.com/Merit-Systems/x402scan /tmp/x402scan
cd /tmp/x402scan
git fetch --depth 1 origin 306ec1717e8d6ece0eee479a5a99dda40ab1bb1b && git checkout 306ec1717e8d6ece0eee479a5a99dda40ab1bb1b
git apply /work/.wt/paystage-1527/integrations/x402scan/x402scan-extensions.patch
pnpm install --ignore-scripts --frozen-lockfile --filter @x402scan/app...
cd apps/scan && ./node_modules/.bin/vitest run src/lib/x402/v2/schema.test.ts src/lib/x402/schema.test.ts
```

Expected: `2 passed` test files, `24 passed` tests (the new test covers `bazaar`, `builder-code` and
`paystage.provenance` together).

## Current output (2026-12-17, patched clone)

```
✓ src/lib/x402/schema.test.ts (5 tests)
✓ src/lib/x402/v2/schema.test.ts (19 tests)

Test Files  2 passed (2)
     Tests  24 passed (24)
```

The upstream PR itself is not opened from a lane (rule 14: one push identity); the patch and PR body
are ready for that identity.
