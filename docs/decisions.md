# Decisions and dead ends

> One entry per decision, newest first, with the alternative, the reason, and the reversal cost.
> Row #436 starts this file; older decisions live in the operations tree.

## 2026-12-12 — a signed mandate is replaced, never edited (#436)

**Decided:** a change to the limit, the payees or the expiry is a **mint with replacement**: the issuer signs a new envelope carrying the changed terms, records it through the existing `POST /v1/mandate`, and the mint's new serial supersedes the old one. No edit route is added. The old mandate is **not** revoked automatically — revocation is a separate signed statement sent to `POST /v1/mandate/:serial/revoke`, gated by a service token and destructive, so the page says so rather than performing it.

**Alternative:** an `PATCH /v1/mandate/:serial` route that rewrites the stored `scope` and `expires_at`. Rejected because the terms are inside the ES256 signature: an edit that is not re-signed makes `verify()` answer `tampered`, and re-signing server-side would hand the record service the principal's authority. On a public page an "edit" control would therefore be a false affordance, which is the defect this row names.

**Why the page does not mint it itself:** `POST /v1/mandate` needs a signed envelope (`envelope.signature`, made with the issuer's `RECEIPT_SIGNING_KEY_PKCS8`) and `Authorization: Bearer <MANDATE_MINT_TOKEN>`. The public `/m/[serial]` page holds neither, and the read it renders omits `agent`, `kid` and `scope.allowed_payees`, so it cannot assemble the replacement envelope. The exact blocker is recorded in [`BLOCKED.md`](../BLOCKED.md); the page hands the replacement to the issuer backend and says why.

**Reversal cost:** keeping replacement costs nothing. An edit route later would cost a new signing-authority design and a schema that distinguishes signed from edited state — more than a day. Showing the supersession on the page later is roughly half a day: one signed `superseded_by` field, one read-projection change and one migration.
