# RecordSeal API deploy checklist

One page. For the Cloudflare Worker in `apps/recordseal/api/` at
`api.recordseal.app`. No secret values belong in this file, a commit or a chat
message — only credential names and their holders.

**Status (checked 2026-12-30):** `GET https://api.recordseal.app/health` returns `200`
with `ok: true`, `receipt.configured: true` and `storage.configured: true`;
`api.recordseal.app` resolves to Cloudflare addresses. The live Worker predates current
main's Stripe health block, so a redeploy from step 4 ships current main. Keep this
checklist for redeploy, rotation or a fresh account; do not create a second key store.

**Who can run what:** the operator (Dave) holds the Cloudflare wrangler, DNS and
KV/Durable Object credentials. The receipt secret value is held on the Z440. Lanes never
deploy (rule 14); the operator or the push identity runs these steps.

## Credentials and holders

| Credential | What it is | Holder | Used in |
|---|---|---|---|
| Cloudflare wrangler auth (`wrangler login` or `CLOUDFLARE_API_TOKEN`) | Cloudflare account login / API token with Workers Scripts, Workers KV and DNS edit on `recordseal.app` | Dave | `wrangler kv namespace create`, `wrangler secret put`, `wrangler deploy` |
| `RECORDSEAL_KEYS` (KV namespace, now Durable Object namespace) | Binding in `wrangler.toml`; not a secret. Current main binds it to Durable Object `KeyStore` (migration `v1`), with no KV id or placeholder in the file. The one-time KV namespace from an earlier deploy was created once and retired from `wrangler.toml` by #2158; do not re-create it or add a KV binding. | Dave (Cloudflare account) | step 2 |
| `RECORDSEAL_RECEIPT_SECRET` | HMAC-SHA256 signing key, 32+ characters (e.g. `openssl rand -hex 32`; fewer than 16 counts as unconfigured); never commit, print or paste into a file | held on the Z440 | step 3 |
| `RECORDSEAL_RECEIPT_KID` | Optional receipt `signature.kid`, defaults to `hmac-v1` | held on the Z440 | step 3 (optional) |
| `recordseal.app` DNS zone | Existing Cloudflare zone; the `api.recordseal.app` record is created by the deploy route | Dave | step 5 |

Optional Stripe billing secrets listed in `wrangler.toml`
(`RECORDSEAL_STRIPE_SECRET_KEY`, `RECORDSEAL_STRIPE_WEBHOOK_SECRET`) are not required
for this deploy and are not configured on the live Worker.

## Steps

Run from `apps/recordseal/api/` (`cd apps/recordseal/api` first) from an authenticated
checkout, **never** from a lane worktree.

1. **Confirm the DNS zone is active** — credential needed: Cloudflare DNS edit on
   `recordseal.app`, holder Dave (only if the zone is missing or inactive).
   Verify: `dig +short NS recordseal.app` returns Cloudflare nameservers
   (`ricardo.ns.cloudflare.com.` and `etta.ns.cloudflare.com.`).

2. **Confirm the `RECORDSEAL_KEYS` key store** — credential needed: Cloudflare
   wrangler/KV auth, holder Dave (only for a fresh account or legacy KV cleanup).
   Current main needs no create command: `wrangler.toml` binds `RECORDSEAL_KEYS` to
   Durable Object `KeyStore` with `[[migrations]] tag = "v1"` and
   `new_sqlite_classes = ["KeyStore"]`, which `wrangler deploy` applies. The original
   one-time KV namespace was created with `npx wrangler kv namespace create RECORDSEAL_KEYS`
   and its id was committed before #2158; that binding is gone, so skip the create on
   a redeploy and never add an all-zero placeholder or a second namespace.
   Verify (exits `0` from `apps/recordseal/api/`):
   `grep -q 'name = "RECORDSEAL_KEYS"' wrangler.toml && grep -q 'class_name = "KeyStore"' wrangler.toml && ! grep -Eq 'id = "0{32}"' wrangler.toml`
   and, after deploy, `curl -s https://api.recordseal.app/health | grep -Eq '"storage":\{"configured":true\}'`.

3. **Set the receipt secret** — credential needed: `RECORDSEAL_RECEIPT_SECRET` value
   held on the Z440, entered at the wrangler prompt; the command runs under Dave's
   Cloudflare wrangler auth. The value is never written to the repo, a log or chat.
   Command: `npx wrangler secret put RECORDSEAL_RECEIPT_SECRET`
   Optional: `npx wrangler secret put RECORDSEAL_RECEIPT_KID` (default `hmac-v1`).
   Verify names only: `npx wrangler secret list` includes `RECORDSEAL_RECEIPT_SECRET`.
   Verify after deploy (exits `0`):
   `curl -s https://api.recordseal.app/health | grep -Eq '"receipt":\{[^}]*"configured":true\}'`.

4. **Deploy the Worker** — credential needed: Cloudflare wrangler auth, holder Dave.
   Command: `npx wrangler deploy`
   `[[routes]] pattern = "api.recordseal.app"` with `custom_domain = true` attaches the
   hostname in the same deploy; `workers_dev = false`, so there is no workers.dev URL.
   Verify: `curl -s https://api.recordseal.app/health | grep -Eq '"ok":true.*"receipt":\{[^}]*"configured":true\}.*"storage":\{"configured":true\}'`
   exits `0`.

5. **DNS for `api.recordseal.app`** — credential needed: Cloudflare DNS edit on
   `recordseal.app`, holder Dave. No manual record: the deploy in step 4 creates the
   proxied custom-domain record and certificate in the existing zone. Do not pre-create
   an A/AAAA record (a conflicting record makes the custom-domain attach fail).
   Verify: `dig +short api.recordseal.app` returns Cloudflare addresses and
   `curl -sS -o /dev/null -w '%{http_code}\n' https://api.recordseal.app/health`
   prints `200`.

6. **Smoke test with `--url`** — credential needed: none. The smoke calls `/health`,
   issues its own trial key and spends one trial credit (50 credits issued, 49
   remaining); it needs no secret.
   Command: `npm ci && npm run smoke -- --url https://api.recordseal.app`
   Verify: prints `smoke: health ok`, `smoke: trial key issued`, `smoke: query ok` and
   `smoke: PASS`. The query returns `answer.status: "incomplete-coverage"`, zero facts,
   a null conclusion and an HMAC-SHA256 receipt.
   Local check before deploying: `npx wrangler dev` from `apps/recordseal/api` (with a
   gitignored `.dev.vars` holding a dev-only `RECORDSEAL_RECEIPT_SECRET`), then
   `npm run smoke` against `http://127.0.0.1:8787`.

7. **After it is live (separate from this deploy)**
   - Landing and `llms.txt` copy may state the API is live only once step 6 passes.
   - Publishing `@recordseal/mcp-server` goes through the operator's release path, not
     this checklist.

## Do not

- Commit `.dev.vars`, the receipt secret value, or any other secret.
- Create a second KV namespace, re-add a KV binding or restore the all-zero placeholder.
- Add a manual `api.recordseal.app` DNS record or use a workers.dev URL.
- Run `wrangler deploy`, `wrangler secret put` or `wrangler kv namespace create` from a
  lane (rule 14).
