# Decisions and dead ends

> One entry per decision, newest first, with the alternative, the reason, and the reversal cost.
> Row #436 starts this file; older decisions live in the operations tree.

## 2026-12-13 — a count field names its window, or records why it cannot (#1118)

**Decided:** every committed artefact key named exactly `transfers`, `payers`, `income`, `uptime` or `calls` names its window (`transfers7d`, `transfers24h`, `payers10d`, `income7dUsd`, `transfers1h`), taken from the artefact's own `window`/`window.days`/`from`–`to` metadata, never guessed. A new bare key fails `scripts/check-window-fields.mjs` (exit 1). The one field that keeps a bare name — `facilitator-disclosure.json`'s `rows[].uptime`, a disclosure status (`published` / `not published` / `unknown`), not a measurement — records why in a root-level `windowless` map **inside the artefact**, keyed by path pattern (`rows[].uptime`). The block is also the machine-readable form the check reads, so the exception sits beside the field it explains.

**Alternative:** a central allowlist file next to the check, or extending `check-provider-resources.mjs`. Rejected: a central list can be appended to without the artefact's context, and no existing check reads all fourteen artefacts — extending one would have made that check red on files it does not own. `income7dUsd` was chosen over `income7d` because it matches the row's example and the existing scalar `income7dUsd` fields in the same data family.

**Reversal cost:** renaming back is a find-and-replace plus regenerating four offline artefacts (around an hour); the guard and its tests are three files to delete. Under a day, so it was decided here rather than raised.

## 2026-12-12 — a signed mandate is replaced, never edited (#436)

**Decided:** a change to the limit, the payees or the expiry is a **mint with replacement**: the issuer signs a new envelope carrying the changed terms, records it through the existing `POST /v1/mandate`, and the mint's new serial supersedes the old one. No edit route is added. The old mandate is **not** revoked automatically — revocation is a separate signed statement sent to `POST /v1/mandate/:serial/revoke`, gated by a service token and destructive, so the page says so rather than performing it.

**Alternative:** an `PATCH /v1/mandate/:serial` route that rewrites the stored `scope` and `expires_at`. Rejected because the terms are inside the ES256 signature: an edit that is not re-signed makes `verify()` answer `tampered`, and re-signing server-side would hand the record service the principal's authority. On a public page an "edit" control would therefore be a false affordance, which is the defect this row names.

**Why the page does not mint it itself:** `POST /v1/mandate` needs a signed envelope (`envelope.signature`, made with the issuer's `RECEIPT_SIGNING_KEY_PKCS8`) and `Authorization: Bearer <MANDATE_MINT_TOKEN>`. The public `/m/[serial]` page holds neither, and the read it renders omits `agent`, `kid` and `scope.allowed_payees`, so it cannot assemble the replacement envelope. The exact blocker is recorded in [`BLOCKED.md`](../BLOCKED.md); the page hands the replacement to the issuer backend and says why.

**Reversal cost:** keeping replacement costs nothing. An edit route later would cost a new signing-authority design and a schema that distinguishes signed from edited state — more than a day. Showing the supersession on the page later is roughly half a day: one signed `superseded_by` field, one read-projection change and one migration.
