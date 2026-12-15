# Runbook — mint402 reports and the illegal-content path (#1258)

**Every report goes to one named queue, `mint402-abuse`, stored as rows in `public.mint_reports`.** The public form is
`/report` on mint402.xyz (`/mint/report` on every host) and the published policy is `/policy`
(`/mint/policy`). The queue name, response windows and decision owner are constants in
`apps/console/src/lib/mint/report.ts`, so the page, the form and this runbook cannot drift apart without a test failing.

## Before the first report (one-time)

1. Apply `apps/console/sql/mint_reports.sql` to the Supabase project (the private migration stream, like the other
   `apps/console/sql/*.sql` files). Apply the additive columns in `mint_requests.sql` and `hosted_endpoints.sql` before
   deploying the code that writes them:
   - `mint_requests`: `wallet_address`, `terms_hash`, `terms_version`, `terms_accepted_at`
   - `hosted_endpoints`: `source_url`, `source_provenance`
2. Confirm the project mailbox named as fallback on the policy page reaches an operator.
3. The operator has a signed-in SIWE session cookie (`paystage_siwe_session`) and is on `SIFT_OPERATOR_ADDRESSES`.

If the tables or the service key are missing, the report route returns 503 and names the fallback mailbox; it never
returns 201 for a row it did not write.

## Published response windows

| category | first response | decision owner |
|---|---|---|
| `illegal-content` | **4 hours** | an allowlisted operator on the project team |
| `copyright` | **3 days** | an allowlisted operator on the project team |
| `other` | **3 days** | an allowlisted operator on the project team |

The row records the deadline it was written with (`response_due_at`), not just a sentence on a page.

## When a report arrives

1. **Read the open queue** (operator-only; `/api/admin` is gated by the same SIWE session and allowlist as the rest of
   the admin routes):

   ```bash
   curl -sS https://admin.paystage.xyz/api/admin/mint/reports \
     -H "cookie: paystage_siwe_session=$PAYSTAGE_SIWE_SESSION"
   ```

   Rows are oldest first and include `queue`, `category`, `endpoint_ref`, `endpoint_slug`, `detail`,
   `reporter_contact`, `content_hash`, `response_due_at` and `status`.

2. **Act within the category's window.** For `illegal-content`, the named operator reviews the report and decides
   within **4 hours**. Known abuse material is matched by content hash (`content_hash`, SHA-256), never by asking a
   model to judge the content. Do not paste illegal material into a ticket, commit, chat message or database row.
3. **Record the decision on the report row** (`status`, `decision`, `decided_by`, `decided_at`). A suspension or
   takedown of the one endpoint is the reactive takedown lane's record (`docs/runbooks/mint402-takedown.md`); this row
   is the complaint and the decision, not a second takedown register.
4. **Do not touch any other endpoint.** A report names one hosted endpoint. It is not a host-pattern ban, a review
   queue, or a data-quality gate.

## What this path is not

- Not a review step before listing: mints still go live with no approval (`POST /api/mint` writes the row and the 402).
- Not a quality judgement: quality is the market's job, and a complaint about stale or thin data is declined from this
  queue.
- Not a model verdict: no model is asked whether content is illegal; a hash match or a named human decides.
