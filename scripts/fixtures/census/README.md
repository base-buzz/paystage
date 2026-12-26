# Registry census fallback (#1063)

`latest.json.gz` is the gzipped byte copy of the ops census the `/state-of-x402` registry half derives from:

- source: `/work/.wt/ops-run/docs/state/census/latest.json` (the ops volume's `docs/state/census/latest.json`)
- measured: `2026-12-01T17:28:46.173Z`
- census URL: `https://facilitator.payai.network/discovery/resources`
- uncompressed SHA-256: `9b4838a7fac8624d27382e616851df330c9c1ad016669f1482660eab160ed2cf`
- rows: 18,706; remote: 1,868; networks: 14; operators: 235; safety vocabulary: 726

It exists because the file the page used to name, `ops/docs/state/census/2026-11.json`, is not in the ops tree or its
git history. `latest.json` is the surviving census and is what `scripts/gen-registry-census.mjs` reads when the ops
volume is unavailable, so the generated manifest stays reproducible in CI from the raw rows rather than from a
hand-written summary of totals.

Verify:

```sh
gzip -dc scripts/fixtures/census/latest.json.gz | sha256sum
node scripts/gen-registry-census.mjs --check
```
