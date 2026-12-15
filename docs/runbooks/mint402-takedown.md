# Runbook — reactive takedown for one mint402 wrapped endpoint (#1243)

**A complaint about one endpoint is one entry in a register that already exists.** The register is
`public.mint_takedowns` (`apps/console/sql/mint_takedowns.sql`), applied **before** the first complaint. The row is
the suspension: `/api/hosted/<slug>` looks up the active row for that slug, so suspending one endpoint never alters
another endpoint's row, price, payee or handler.

**This is not a moderation queue, a pre-listing review, or a judgement about provenance.** Quality is the market's
job. A takedown is reactive and specific to a named endpoint. The removable artefact is **ours** — the hosted 402
endpoint, its listing entry and its receipt challenge. The seller's source URL and data are never removed by us.

## Before the first complaint (one-time)

1. Apply `apps/console/sql/mint_takedowns.sql` to the Supabase project. Verify `public.mint_takedowns` exists; an
   empty table is the ready register. If it does not exist, **do not deploy code that reads it** — the hosted route
   and `/operators` fail closed (503 / unavailable) rather than pretend there is no suspension.
2. Confirm the escalation contacts and owners in
   [`docs/mint402-escalation-contacts.md`](../mint402-escalation-contacts.md).
3. The operator has a signed-in SIWE session cookie (`PAYSTAGE_SIWE_SESSION`) and `SIFT_OPERATOR_ADDRESSES` contains
   their wallet. The admin routes are under `/api/admin`, which the middleware already gates; the route repeats the
   same `authorizeSiftRequest` check.

## When a complaint arrives

**Clock:** act within the intermediary's stated deadline. If no deadline is stated, suspend immediately and record
the time you were asked; the default first move is the same hour. Do not wait for the seller's response or for a
second opinion before taking the one endpoint down; the record is how the seller and the intermediary get the full
account afterwards.

1. **Identify the one endpoint slug.** A complaint names a URL `/api/hosted/<slug>` or a receipt `/mint/<id>`; the
   receipt row maps the id to `endpoint_slug`. Never suspend by host pattern or a list.
2. **Enter the record and suspend in one call:**

   ```bash
   curl -sS -X POST https://admin.paystage.xyz/api/admin/mint/takedowns \
     -H 'content-type: application/json' \
     -H "cookie: paystage_siwe_session=$PAYSTAGE_SIWE_SESSION" \
     -d '{
       "endpointSlug": "mint-16d26ba8",
       "requestedBy": "Cloudflare Trust & Safety",
       "requesterContact": "abuse form case #…",
       "requestChannel": "host",
       "receivedAt": "2026-12-15T06:00:00Z",
       "deadlineAt": "2026-12-15T12:00:00Z",
       "demand": "remove the endpoint that resells <source>",
       "action": "suspended",
       "reason": "complaint identified this endpoint as reselling <source> without authorisation",
       "removed": "hosted 402 endpoint /api/hosted/mint-16d26ba8, its /operators listing entry and its receipt challenge",
       "sellerNotice": "Your endpoint mint-16d26ba8 was suspended after a complaint. Reply with evidence of your rights to the source; the suspension will be lifted if the complaint is resolved.",
       "sellerNotifiedVia": "receipt_page",
       "notes": "operator kept the complaint copy under the record id"
     }'
   ```

   Required fields: `endpointSlug`, `requestedBy`, `requestChannel` (`host`, `payment_processor`, `registrar`,
   `complainant`, `other`), `receivedAt`, `demand`, `action` (`suspended`, `declined`), `reason`, `removed`, and for
   `suspended` a `sellerNotice` (default `sellerNotifiedVia: receipt_page`). `deadlineAt`, `requesterContact` and
   `notes` are optional. The response is `201` with the record (`record.id` is the takedown record id).

   **If the complaint is not actionable**, record it with `"action": "declined"` and
   `"removed": "none — complaint declined; no endpoint or listing removed"`; nothing is suspended and the record still
   exists for the next reader.
3. **What happens automatically, for that slug only:**
   - `GET`/`POST /api/hosted/<slug>` returns **HTTP 451** (`error: "endpoint_suspended"`, `notice_id`,
     `requested_by`, `request_channel`, `received_at`, `deadline_at`, `reason`, `removed`, `seller_notice`). A
     `PAYMENT-SIGNATURE` header is checked after this and cannot buy an answer.
   - `/operators` omits the suspended row; other rows keep answering 402 and stay listed, byte-for-byte unchanged.
   - `/mint/<id>` prints the seller notice and issues no receipt; `/api/mint/<id>/notice` returns the same notice as
     JSON. `mint402` collects no seller email, so the receipt URL is the notification channel and
     `seller_notified_at`/`seller_notified_via` record that fact. If the seller did give a reply address in the
     complaint thread, send the notice there too and record `sellerNotifiedVia: "email"` in `notes`.
   - A second suspension for an already-suspended slug is refused with **409** by the partial unique index; restore
     the first row before recording another suspension.
4. **Reply to the intermediary** with the takedown record id, the slug, what was removed and when. Do not include
   the seller's source data or requester contact details in public copy.
5. **Check the estate is otherwise untouched** (optional, 30 seconds):

   ```bash
   curl -sS -o /dev/null -w '%{http_code}\n' https://mint402.xyz/api/hosted/mint-16d26ba8   # 451
   curl -sS -D - -o /dev/null https://mint402.xyz/api/hosted/<another-slug> | head -1        # 402
   ```

## Lifting a suspension

Only when the complaint is resolved or withdrawn. Restoring records who/when/why on the same row; the original
complaint is never deleted.

```bash
curl -sS -X POST https://admin.paystage.xyz/api/admin/mint/takedowns/<record-id>/restore \
  -H 'content-type: application/json' \
  -H "cookie: paystage_siwe_session=$PAYSTAGE_SIWE_SESSION" \
  -d '{"reason":"complainant withdrew; seller provided licence evidence"}'
```

After restore, the endpoint answers 402 and returns to `/operators`; the row remains in the register with
`restored_at` set. To read the record back (operator only):

```bash
curl -sS "https://admin.paystage.xyz/api/admin/mint/takedowns?endpoint=mint-16d26ba8" \
  -H "cookie: paystage_siwe_session=$PAYSTAGE_SIWE_SESSION"
```

## Escalation order

If the intermediary demands action before you can enter the record, **suspend first** (insert the row is the
fastest action — there is no deploy), then complete the notes. Contacts and owners for host, payment processor and
registrar are in [`docs/mint402-escalation-contacts.md`](../mint402-escalation-contacts.md). Escalate to the operator
(the account/key holder) for any host/processor/registrar account contact; the record is the handover.

## What this is not

- Not a pre-listing review, a queue, or a provenance judgement.
- Not a seller-data deletion; the row names the artefact we host (the endpoint, listing entry, receipt challenge).
- Not a pattern or wildcard ban. One row names one slug.
