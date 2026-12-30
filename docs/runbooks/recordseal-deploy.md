# Runbook: RecordSeal API deploy checklist

One page. For the Cloudflare Worker in `apps/recordseal/api/` at
`api.recordseal.app`. No secret values belong in this file, a commit or a chat
message — only credential names and their holders.

**Status (2026-12-30):** deployed and live. `GET https://api.recordseal.app/health`
returns `200` with `ok: true`, `receipt.configured: true` and `storage.configured: true`.
The KV namespace id is committed in `apps/recordseal/api/wrangler.toml` and
`api.recordseal.app` resolves. Keep this checklist for a redeploy or a secret rotation;
do not re-create the KV namespace.

**Who can run what:** the operator (Dave) holds the Cloudflare wrangler, DNS and KV
credentials. The receipt secret value is held on the Z440. Lanes never deploy
(rule 14); the operator or the push identity runs these steps.

## Credentials and holders

| Credential | What it is | Holder | Used in |
|---|---|---|---|
| Cloudflare wrangler auth (`wrangler login` or `CLOUDFLARE_API_TOKEN`) | Cloudflare account login / API token with Workers Scripts, Workers KV and DNS edit on `recordseal.app` | Dave | `wrangler kv namespace create`, `wrangler secret put`, `wrangler deploy` |
| `RECORDSEAL_KEYS` (KV namespace) | KV namespace id, **not a secret**; already committed in `apps/recordseal/api/wrangler.toml` | Dave (Cloudflare account); id in the repo | step 2 |
| `RECORDSEAL_RECEIPT_SECRET` | HMAC-SHA256 signing key, 32+ chars (e.g. `openssl rand -hex 32`); never commit, print or paste into a file | held on the Z440 | step 3 |
| `RECORDSEAL_RECEIPT_KID` | Optional `signature.kid`, defaults to `hmac-v1` | held on the Z440 | step 3 (optional) |
| `recordseal.app` DNS zone | Existing Cloudflare zone; the `api.recordseal.app` record is created by the deploy route | Dave | step 5 |

## Steps

Run from `apps/recordseal/api/` (`cd apps/recordseal/api` first). Do not run a deploy
from a lane worktree; the operator runs it from an authenticated checkout.

1. **Confirm the zone is active** (no credential needed; holder Dave if it is missing).
   Verify: `dig +short NS recordseal.app` returns Cloudflare nameservers
   (`ricardo.ns.cloudflare.com.` / `etta.ns.cloudflare.com.`).

2. **Create the `RECORDSEAL_KEYS` KV namespace once**
   - Creates the durable store for trial-key records. Already done; skip on a redeploy.
   - Command: `npx wrangler kv namespace create RECORDSEAL_KEYS`
   - Credential: Cloudflare wrangler/KV auth — holder Dave.
   - Put the printed `id` and `preview_id` into `wrangler.toml`.
     A deploy with the all-zero placeholder fails on purpose.
   - Verify (from `apps/recordseal/api/`): `test "$(grep -c 'id = "00000000000000000000000000000000"' wrangler.toml)" -eq 0`
     exits `0` and prints nothing (the committed id is non-zero); or
     `npx wrangler kv namespace list` with wrangler auth.

3. **Set the receipt secret**
   - Command: `npx wrangler secret put RECORDSEAL_RECEIPT_SECRET`
   - Credential: the `RECORDSEAL_RECEIPT_SECRET` value held on the Z440, entered at the
     wrangler prompt; the command runs under Dave's Cloudflare wrangler auth. The value
     is never written to the repo, a log or chat. Fewer than 16 characters counts as
     unconfigured; use 32+.
   - Optional: `npx wrangler secret put RECORDSEAL_RECEIPT_KID` (default `hmac-v1`).
   - Verify (after deploy): `curl -s https://api.recordseal.app/health` reports
     `"receipt":{"alg":"HMAC-SHA256","schema":"recordseal.receipt.v1","kid":"hmac-v1","configured":true}`.
     Names only before deploy: `npx wrangler secret list`.

4. **Deploy the Worker**
   - Command: `npx wrangler deploy`
   - Credential: Cloudflare wrangler auth — holder Dave.
   - `[[routes]] pattern = "api.recordseal.app"` with `custom_domain = true` in
     `apps/recordseal/api/wrangler.toml` attaches the hostname in the same deploy;
     `workers_dev = false`, so there is no workers.dev URL.
   - Verify: `curl -s https://api.recordseal.app/health` returns `ok: true`, with
     `receipt.configured: true` and `storage.configured: true`.

5. **DNS for `api.recordseal.app`**
   - No manual DNS record: the deploy in step 4 creates the proxied custom-domain record
     and certificate in the existing `recordseal.app` zone. Do not pre-create an A/AAAA
     record (a conflicting record makes the custom-domain attach fail).
   - Credential: Cloudflare DNS edit on `recordseal.app` — holder Dave.
   - Verify: `dig +short api.recordseal.app` returns Cloudflare addresses; and
     `curl -sS -o /dev/null -w '%{http_code}\n' https://api.recordseal.app/health`
     prints `200`.

6. **Smoke test with `--url`**
   - Command: `npm ci && npm run smoke -- --url https://api.recordseal.app`
   - Credential: none. The smoke calls `/health`, issues its own trial key and spends
     one trial credit (50 credits issued, 49 remaining); it needs no secret.
   - Verify: prints `smoke: health ok`, `smoke: trial key issued`, `smoke: query ok` and
     `smoke: PASS`. The query returns `answer.status: "incomplete-coverage"`, zero facts,
     a null conclusion and an HMAC-SHA256 receipt.
   - Local check before deploying: `npx wrangler dev` from `apps/recordseal/api` (with a
     gitignored `.dev.vars` holding a dev-only `RECORDSEAL_RECEIPT_SECRET`), then
     `npm run smoke` against `http://127.0.0.1:8787`.

7. **After it is live (separate from this deploy)**
   - Landing and `llms.txt` copy may state the API is live only once step 6 passes.
   - Publishing `@recordseal/mcp-server` goes through the operator's release path, not
     this checklist.

## Do not

- Commit `.dev.vars`, the receipt secret value, or any other secret.
- Create a second KV namespace on a redeploy.
- Add a manual `api.recordseal.app` DNS record or use a workers.dev URL.
- Run `wrangler deploy`, `wrangler secret put` or `wrangler kv namespace create` from a
  lane (rule 14).
