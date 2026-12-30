# @recordseal/mcp-server

RecordSeal MCP server (stdio): issue a trial API key and query entity answers with a
signed provenance receipt from the RecordSeal API.

**Status: not published to npm, and the API is not deployed.** The package is staged
(`private: false`, `publishConfig.access: "public"`) so the operator can publish it
after the API is live. Until then it runs against a local `wrangler dev`:

```sh
# terminal 1: the API (see ../api/README.md for the secret)
cd ../api && npx wrangler dev

# terminal 2: this server
RECORDSEAL_API_URL=http://127.0.0.1:8787 node src/cli.js
```

## Tools

| Tool | What it does | Cost |
|---|---|---|
| `get_trial_key` | `POST /v1/keys/trial` — issues a trial key, 50 credits, no card. The key is returned once and written to a local file with mode `0600` (default `~/.recordseal/api_key`); the API stores only its hash. | free |
| `recordseal_trial_key` | The same `POST /v1/keys/trial` under its published 0.1.x name; returns the key once and does not write a file. | free |
| `recordseal_query_entity` | `POST /v1/query/entity` — returns the locked answer/receipt contract for one entity. | 1 credit |

All three tools are `readOnlyHint: false` (two create a key, one spends a credit) and
`destructiveHint: false`, `openWorldHint: true`.

### What a query returns today

No data source is ingested yet, so a query returns:

```json
{
  "schema": "recordseal.answer.v1",
  "answer": {
    "status": "incomplete-coverage",
    "facts": [],
    "conclusion": null,
    "coverage": {
      "checked_sources": [],
      "unchecked_sources": ["property", "court", "traffic", "sanctions", "registry"],
      "limitations": ["No data source is ingested yet; ...", "..."]
    }
  },
  "credits_used": 1,
  "credits_remaining": 49,
  "_provenance": {
    "schema": "recordseal.receipt.v1",
    "rid": "rsr_…",
    "iss": "recordseal.app",
    "iat": "…",
    "exp": "…",
    "subject": { "entity": "parcel", "id": "3924181007", "jurisdiction": "US-CO-Larimer" },
    "answer_sha256": "…",
    "sources": [],
    "coverage": { "checked_sources": [], "unchecked_sources": ["…"], "limitations": ["…"] },
    "licence_check": { "status": "no-sources-checked", "sources": [] },
    "signature": { "alg": "EdDSA", "kid": "recordseal-receipt-v1", "value": "…" },
    "jws": "…"
  }
}
```

That is an honest empty answer, not a finding. The receipt proves the issuer signed
that answer; it does not prove the source data are true or complete, and `conclusion`
is always `null` — RecordSeal reports what was found and which sources were checked,
never a safety, lien-free, credit, eligibility or dispatch verdict.

## Configuration

| Env var | Default | Purpose |
|---|---|---|
| `RECORDSEAL_API_URL` | `https://api.recordseal.app` (live) | API origin. Point at `http://127.0.0.1:8787` for a local `wrangler dev`. |
| `RECORDSEAL_API_KEY` | none | Trial key used by `recordseal_query_entity` when the tool call does not pass `api_key`. |
| `RECORDSEAL_KEY_FILE` | `~/.recordseal/api_key` | Where `get_trial_key` writes the issued key (plain text, mode `0600`; parent directory created `0700`). |

An MCP host entry looks like:

```json
{
  "mcpServers": {
    "recordseal": {
      "command": "node",
      "args": ["/path/to/apps/recordseal/mcp/src/cli.js"],
      "env": { "RECORDSEAL_API_URL": "http://127.0.0.1:8787" }
    }
  }
}
```

After the package is published, `npx @recordseal/mcp-server` is the same entry point
(`bin`: `mcp-server`, `recordseal-mcp`).

## Tests

```sh
npm install
npm test        # node --test tests/*.test.mjs — no network
```

The tests drive the MCP server through the SDK's handler with a fake `fetch`: tool
listing, all three tools, the bearer header, a missing key (no network call), an API 402,
a network failure, the `recordseal_trial_key` alias, and `get_trial_key` writing the key
to a `0600` file. The client never puts the key in an error message.

## What is not done

- Not published. `npm publish` is the operator's step after the API is live.
- The API has no data ingestion and no stored licence checks; its Stripe test-mode
  checkout and per-key credit ledger are API-only (no MCP billing tool yet). See
  [../README.md](../README.md).
- No receipt verifier is shipped here: the API signs receipts with Ed25519 as a compact
  JWS (`alg: EdDSA`) and publishes its public JWKS at
  `/.well-known/recordseal-receipt-key.json`; verification lives with the API
  (`verifyReceipt(receipt, answer, jwks)` in `../api/src/receipt.js`), not in this
  forwarding client.
