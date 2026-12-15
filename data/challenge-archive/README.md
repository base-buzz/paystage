# Raw 402 challenge archive

Every probe that receives a 402 stores the challenge verbatim in a dated, append-only directory
(#1200): the 402 status line, the `PAYMENT-REQUIRED` header verbatim, the JSON body when it parses
(capped at 64 KiB), and a SHA-256 of the body. A page's HTML is never stored, and no header outside
the challenge allowlist is retained.

```
data/challenge-archive/
  manifest.json                 # per day: count, bytes, oldestEntry; totals
  YYYY-MM-DD/
    manifest.json               # count, bytes, oldestEntry and the entry list for that day
    <host>/<readAt-compact>-<sha8>.json
```

Query by host and date:

```
node scripts/query-challenge-archive.mjs --host example.com --date 2026-12-15
```

Old entries are pruned after 90 days by `node scripts/query-challenge-archive.mjs --prune`.
`node scripts/check-challenge-archive.mjs` audits the entries and manifests and refuses a probe
artefact that records a 402 without storing its challenge.
