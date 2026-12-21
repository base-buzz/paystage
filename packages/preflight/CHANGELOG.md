## 0.6.3 — 2026-12-18

- **Seller-declared category attestation (#1325, K-01).** `evaluatePayment` accepts a `category` attestation with its provenance (`attested_by`, declaration date) and matches it against `policy.allowed_categories`. An absent or unattested category is `review` or `do_not_pay` per `category_action`, and a wallet's observed facts are never substituted for the seller's declaration. The category is labelled `seller-declared`, never `verified`.
- **Zero-address payee test:** a non-receivable denial is pinned for `accepts` entries paying `0x000…000` (#1404).
- Version bump because `dist/` changed after 0.6.2 was published (category module added), so the published artifact now matches this commit again.

## 0.6.2 — 2026-12-10

**Security: `policy_path` no longer leaves the working directory, and policy errors no longer echo file content.**

Reported 2026-12-10 against 0.2.3 and 0.6.1 (CWE-22, CVSS 5.3): `evaluate_mcp_payment` passed a caller-supplied `policy_path`
straight to `loadPolicy()`, and the tool's catch-all returned the parser's message verbatim — which in Node includes a preview of
the file's leading content. Two independent halves, both fixed:

- **contain the path**: the resolved path must stay inside the working directory, checked before and after `realpath` so neither a
  non-existent path nor a symlink escapes;
- **never return a parser message**: read/parse failures become `policy_path could not be read` / `policy_path is not a valid
  policy file`, with no file content and no parser preview.

Tests: `tests/policy-path.test.ts` (4 cases, one of which caught an ENOENT bypass in the first version of the check).

Credit: reported by Tongzhao Liu, with a working PoC against 0.2.3 and 0.6.1.

# Changelog

## 2026-11-20 — @paystage/preflight 0.5.3

- `evaluatePayment` accepts `{ paymentIdentifier }`. When the same identifier has already produced a `pay` verdict inside the window (ten minutes by default, overridable), the second verdict
  is `review` with a reason that says so: an agent that times out after `pay` and retries the same logical purchase no longer gets a second approval (#187, issue #228). In-memory and
  per process — see docs/LIMITS.md 6b for the bounds.
- `@paystage/mcp`: `evaluate_mcp_payment` gains the optional `payment_identifier` argument.

## @paystage/preflight 0.2.2 — 2026-11-10

- `evaluatePayment` accepts `{ agentId }`. When a policy declares `agents`, the
  payment is judged against that agent's narrowed ceiling, and an unknown or missing
  agent id is `do_not_pay` rather than falling back to the global policy.
- README: supply-chain disclosure section.

## @paystage/preflight 0.2.1 — 2026-11-09

- Nothing functional; published to bring the package in line with the umbrella after
  the Trusted Publishing setup.

## @paystage/preflight 0.1.1 — 2026-11-02

- Refresh curated known-drainer hard-deny list (+7 Base/EVM addresses from 0xCERT, Matcha/SwapNet advisory, Chainabuse; citations in KNOWN_DRAINERS.md).
