# #1527 — x402scan: preserve unknown x402 `extensions` keys and carry `paystage.provenance`

**Status:** local patch proven against `Merit-Systems/x402scan` at `306ec1717e8d6ece0eee479a5a99dda40ab1bb1b`
(2026-12-01, `improvements`); **no upstream PR opened from this lane** — rule 14 leaves the push/PR to
the one push identity. The patch and exact PR text below are ready for whoever ships it.
**Row:** #1527. **Related:** #1520 (define/publish `paystage.provenance`), R492, R501.

## The problem: Zod strips every extension except `bazaar`

`apps/scan/src/lib/x402/v2/schema.ts` in x402scan has:

```ts
const extensionsSchemaV2 = z3.object({
  bazaar: bazaarDiscoverySchema.optional(),
});
```

Zod objects strip unknown keys by default, so a v2 402 challenge's other extension payloads are
dropped when the body is parsed. R501 measured the x402 Bazaar carrying vendor keys in
`extensions` on 2026-12-17 (`GET https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources?limit=100`,
100 items): `bazaar` 100, `payment-identifier` 13, `builder-code` 11, `eip2612GasSponsoring` 6,
`erc20ApprovalGasSponsoring` 4, `agentkit` 2, and one each of `price_usd`, `xrp_quote`,
`x4o2-free-key`, `sign-in-with-x`, `offer-receipt`. The `ax1` item is
`extensions: ["bazaar","builder-code"]`.

x402scan parses the 402 response through this schema in `apps/scan/src/lib/x402/index.ts`, and
`registerResource()` in `apps/scan/src/lib/resources.ts` only derives `pricingMode`, `price` and
`description` for `Resources.metadata`; it does not retain any extension payload. There is no
extension column in the scan database.

## The patch

`integrations/x402scan/x402scan-extensions.patch` applies to `306ec17` and changes three files:

1. **`apps/scan/src/lib/x402/v2/schema.ts`** — `extensionsSchemaV2` becomes
   `z3.object({ bazaar: ... }).catchall(jsonValueSchema3)`, with an explicit `X402ExtensionsV2`
   output type carrying the index signature. `getCustomExtensions()` returns the non-bazaar
   extension payloads verbatim (the `bazaar` extension is already handled as the input/output
   schema).
2. **`apps/scan/src/lib/resources.ts`** — `registerResource()` stores the non-bazaar extensions
   from a parsed v2 challenge under `Resources.metadata.extensions`, so the existing REST/tRPC
   resource responses carry them with no migration. `bazaar` is not duplicated in metadata: it
   stays in `accepts.outputSchema` and the raw `ResourceResponse`.
3. **`apps/scan/src/lib/x402/v2/schema.test.ts`** — one regression test parses a v2 challenge
   carrying `bazaar`, `builder-code` and `paystage.provenance`
   (`{source, datasetVersion, as_of, snapshotId}`), asserts all three survive, and asserts
   `getCustomExtensions()` returns the two custom payloads.

**Display layer:** no UI badge or column is added. Arbitrary extension objects have no stable
renderer in x402scan, and adding a vendor-specific card for `paystage.provenance` is a product
decision the maintainers should make after accepting the passthrough; the parsed response, the
raw `ResourceResponse`, and the resource API now carry the structured field. The readable
provenance sentence in `description` from #1520 remains the fallback for every directory and any
UI that ignores extensions.

## Local proof (patched clone at `/tmp/x402scan`)

```sh
cd /tmp/x402scan
git apply --check /work/.wt/paystage-1527/integrations/x402scan/x402scan-extensions.patch
git apply /work/.wt/paystage-1527/integrations/x402scan/x402scan-extensions.patch
cd apps/scan
./node_modules/.bin/vitest run src/lib/x402/v2/schema.test.ts src/lib/x402/schema.test.ts
```

Output:

```
✓ src/lib/x402/schema.test.ts (5 tests)
✓ src/lib/x402/v2/schema.test.ts (19 tests)

Test Files  2 passed (2)
     Tests  24 passed (24)
```

Also run on the patched tree:

```sh
cd /tmp/x402scan
./node_modules/.bin/prettier --check \
  apps/scan/src/lib/x402/v2/schema.ts \
  apps/scan/src/lib/x402/v2/schema.test.ts \
  apps/scan/src/lib/resources.ts      # All matched files use Prettier code style!
./node_modules/.bin/oxlint \
  apps/scan/src/lib/x402/v2/schema.ts \
  apps/scan/src/lib/x402/v2/schema.test.ts \
  apps/scan/src/lib/resources.ts      # Found 0 warnings and 0 errors.
cd apps/scan && ./node_modules/.bin/tsc --noEmit
```

`tsc --noEmit` still exits 2 on this fresh clone from pre-existing whole-app errors (missing
`next typegen` `PageProps`/`LayoutProps`, ungenerated workspace package types, local mock data
types); **none of the 123 reported errors is in the three modified files**. The test command in
upstream CI remains the proof that matters.

## Exact PR description

**Title:** `fix(x402): preserve unknown v2 extensions and persist non-bazaar payloads`

**Body:**

> x402 v2 challenges carry an `extensions` map, and the x402 Bazaar already publishes vendor keys
> there beyond `bazaar` — on 2026-12-17, `GET
> https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources?limit=100` returned 100 items
> with `payment-identifier` in 13, `builder-code` in 11, `eip2612GasSponsoring` in 6,
> `erc20ApprovalGasSponsoring` in 4, `agentkit` in 2, and `price_usd`, `xrp_quote`,
> `x4o2-free-key`, `sign-in-with-x`, `offer-receipt` in one each; the `ax1` item is
> `extensions: ["bazaar","builder-code"]`.
>
> `extensionsSchemaV2` in `apps/scan/src/lib/x402/v2/schema.ts` only declares `bazaar`, and Zod
> strips unknown keys by default, so x402scan drops every other extension when it parses a 402
> response. Custom payloads such as `paystage.provenance` never reach the parsed response or the
> resource metadata.
>
> This PR makes `extensionsSchemaV2` a `catchall(jsonValueSchema3)` with a typed index signature,
> adds `getCustomExtensions()` for the non-bazaar payloads, and persists those payloads under
> `Resources.metadata.extensions` in `registerResource()` so the existing REST/tRPC resource
> responses carry them without a migration. The `bazaar` extension is unchanged and is not
> duplicated in metadata. A regression test parses `bazaar`, `builder-code` and
> `paystage.provenance` together and verifies all three survive.
>
> Deliberately out of scope: a UI badge/column for arbitrary extensions. The payloads are
> preserved in the raw response, the parsed response and the resource metadata/API; rendering a
> vendor-specific provenance object is a product decision we would rather the maintainers make
> after the passthrough lands. Human-readable provenance stays in `description`.
>
> Commands: `cd apps/scan && pnpm test -- src/lib/x402/v2/schema.test.ts src/lib/x402/schema.test.ts`
> (and `prettier --check` / `oxlint` on the three files).

## What the push identity still needs

- Open the PR to `Merit-Systems/x402scan` from a branch carrying this patch and the PR body above.
- If maintainers decline the passthrough as an intentional allowlist, record the decline on #1527;
  the `description` provenance line from #1520 remains the fallback for x402scan and vAPI Call.
