# #694 — twelve-state unclaimed query fan-out pilot

Read **2026-12-09**. Probe name **SMITH, JOHN** (a fixed common-name probe, not a customer record).
Artifact: [`unclaimed-pilot.json`](./unclaimed-pilot.json) · script: `scripts/unclaimed-pilot.mjs`.

## Threshold, stated before the run

> GO if at least 8 of the 12 states return a result for one name end to end, the median answered-name cost is at most 30 seconds and at most 8 first-party requests, and no answered state required a CAPTCHA or bot-control solve. Otherwise NO-GO.

Stated at **2026-12-09T09:30:00Z**. Source: [`unclaimed-pilot.threshold.md`](./unclaimed-pilot.threshold.md), committed before the first live request.

## The twelve states

| state | URL | HTTP | seconds | requests | answered | failure mode | failure rate |
|---|---|---:|---:|---:|---|---|---:|
| WI — Wisconsin | https://www.revenue.wi.gov/Documents/HeirFinderCD.xlsx | 200 | 233.40 | 1 | yes | — | 0/1 |
| TX — Texas | https://www.claimittexas.gov/app/claim-search | 200 | 0.67 / 7.19 | 1 / 19 | no | captcha | 2/2 |
| MO — Missouri | https://treasurer.mo.gov/UnclaimedProperty/en/Property/SearchIndex | 200 | 0.77 / 0.20 | 1 / 1 | no | captcha | 2/2 |
| CA — California | https://www.sco.ca.gov/upd_msg.html | 403 | 0.20 / 0.06 | 1 / 1 | no | 403 | 2/2 |
| NY — New York | https://www.osc.state.ny.us/unclaimed-funds | 403 | 1.84 / 0.78 | 1 / 1 | no | 403 | 2/2 |
| KS — Kansas | https://www.missingmoney.com/Main/State.aspx?State=KS | 403 | 0.71 / 0.28 | 1 / 1 | no | 403 | 2/2 |
| FL — Florida | https://portal.claimyourcashfl.gov/ClaimSearch | 200 | 1.03 / 0.21 | 1 / 1 | no | captcha | 2/2 |
| OR — Oregon | https://unclaimed.oregon.gov/app/claim-search | 200 | 0.59 / 9.00 | 1 / 19 | no | captcha | 2/2 |
| AL — Alabama | https://unclaimed.alabama.gov/app/claim-search | 200 | 0.57 / 5.92 | 1 / 16 | no | captcha | 2/2 |
| OH — Ohio | https://unclaimedfunds.ohio.gov/app/claim-search | 200 | 0.76 / 7.88 | 1 / 19 | no | captcha | 2/2 |
| PA — Pennsylvania | https://www.searchandclaimpa.gov/app/claim-search | 200 | 0.52 / 8.16 | 1 / 20 | no | captcha | 2/2 |
| HI — Hawaii | https://unclaimedproperty.ehawaii.gov/lilo/property-search.html | — | 4.44 / 3.68 | 1 / 1 | no | timeout | 2/2 |

## Measurement

- **Attempted:** 12 of 12 states.
- **Answered:** 1 of 12 (8.3%).
- **Answered search portals:** 0 of 11.
- **Seconds per answered name (search portals):** **undefined** — no search portal answered.
- **Requests per answered name (search portals):** **undefined** — no search portal answered.
- **Seconds per answered name (all answers, including the file control):** median **233.40s**.
- **Requests per answered name (all answers, including the file control):** median **1.00**.
- **Failure rate overall:** 91.7% (11/12).
- **Failure modes:** `403` 3 · `captcha` 7 · `timeout` 1.

Per-state failure rate = failed attempts / attempts in the documented ladder. A CAPTCHA is never retried, so its denominator is the plain-fetch attempt plus the one browser attempt that observed the challenge.

**Read the seconds column carefully.** The only answered name was **Wisconsin's owner-level workbook**, a 66 MB whole-file download. Its 233.40s is a file read, not a per-name search cost, so it is a control and is not evidence that a search portal can answer in that time. The search-portal median is undefined because the other eleven states produced no answer. The five JavaScript shells were not left at `js-required`: each was escalated once to a real Chromium, which is how the **CAPTCHA** blocker was observed rather than assumed.

## Verdict

**NO-GO** — the threshold was not met.

| check | required | actual | pass |
|---|---|---|---|
| answered-states | >= 8 | 1 | ❌ |
| median-seconds | <= 30s | 233.4 | ❌ |
| median-requests | <= 8 | 1 | ✅ |
| no-captcha-solve | no answered state required a CAPTCHA/bot-control solve | none | ✅ |

## What actually happened

### WI — Wisconsin

- URL: https://www.revenue.wi.gov/Documents/HeirFinderCD.xlsx
- Why this entry: positive control: the state's published HeirFinderCD.xlsx, one plain GET
- attempt 1 (plain-get): HTTP 200, 233.40s, 1 request(s), answered — owner-level workbook parsed: 36 zip entries, 774235 sheet rows, 760214 shared strings
- result: a hit was returned (54 matching rows).

### TX — Texas

- URL: https://www.claimittexas.gov/app/claim-search
- Why this entry: Tyler/Angular SPA; search API is POST SWS/properties behind Cloudflare Turnstile
- attempt 1 (plain-get): HTTP 200, 0.67s, 1 request(s), js-required — JavaScript shell: no search field or result in the served HTML
- attempt 2 (chromium-cdp): HTTP 200, 7.19s, 19 request(s), captcha — bot-control challenge after search (challenge text in page)

### MO — Missouri

- URL: https://treasurer.mo.gov/UnclaimedProperty/en/Property/SearchIndex
- Why this entry: server-rendered search form, gated by a reCAPTCHA checkbox
- attempt 1 (plain-get): HTTP 200, 0.77s, 1 request(s), captcha — CAPTCHA/bot-control marker on the page: recaptcha, check the recaptcha
- attempt 2 (plain-get): HTTP 200, 0.20s, 1 request(s), captcha — CAPTCHA/bot-control marker on the page: recaptcha, check the recaptcha

### CA — California

- URL: https://www.sco.ca.gov/upd_msg.html
- Why this entry: HTTP 403 to a plain fetch (guard, per #686)
- attempt 1 (plain-get): HTTP 403, 0.20s, 1 request(s), 403 — HTTP 403 is a guard; not retried as a bypass
- attempt 2 (plain-get): HTTP 403, 0.06s, 1 request(s), 403 — HTTP 403 is a guard; not retried as a bypass

### NY — New York

- URL: https://www.osc.state.ny.us/unclaimed-funds
- Why this entry: HTTP 403 to a plain fetch (guard, per #686)
- attempt 1 (plain-get): HTTP 403, 1.84s, 1 request(s), 403 — HTTP 403 is a guard; not retried as a bypass
- attempt 2 (plain-get): HTTP 403, 0.78s, 1 request(s), 403 — HTTP 403 is a guard; not retried as a bypass

### KS — Kansas

- URL: https://www.missingmoney.com/Main/State.aspx?State=KS
- Why this entry: the state routes search to MissingMoney.com, which answers 403 behind Cloudflare
- attempt 1 (plain-get): HTTP 403, 0.71s, 1 request(s), 403 — HTTP 403 is a guard; not retried as a bypass
- attempt 2 (plain-get): HTTP 403, 0.28s, 1 request(s), 403 — HTTP 403 is a guard; not retried as a bypass

### FL — Florida

- URL: https://portal.claimyourcashfl.gov/ClaimSearch
- Why this entry: custom ClaimSearch page with Google reCAPTCHA
- attempt 1 (plain-get): HTTP 200, 1.03s, 1 request(s), captcha — CAPTCHA/bot-control marker on the page: recaptcha
- attempt 2 (plain-get): HTTP 200, 0.21s, 1 request(s), captcha — CAPTCHA/bot-control marker on the page: recaptcha

### OR — Oregon

- URL: https://unclaimed.oregon.gov/app/claim-search
- Why this entry: Tyler/Angular SPA with Cloudflare Turnstile
- attempt 1 (plain-get): HTTP 200, 0.59s, 1 request(s), js-required — JavaScript shell: no search field or result in the served HTML
- attempt 2 (chromium-cdp): HTTP 200, 9.00s, 19 request(s), captcha — bot-control challenge after search (challenge text in page)

### AL — Alabama

- URL: https://unclaimed.alabama.gov/app/claim-search
- Why this entry: Tyler/Angular SPA with Cloudflare Turnstile
- attempt 1 (plain-get): HTTP 200, 0.57s, 1 request(s), js-required — JavaScript shell: no search field or result in the served HTML
- attempt 2 (chromium-cdp): HTTP 200, 5.92s, 16 request(s), captcha — bot-control challenge after search (challenge text in page)

### OH — Ohio

- URL: https://unclaimedfunds.ohio.gov/app/claim-search
- Why this entry: Tyler/Angular SPA with Cloudflare Turnstile
- attempt 1 (plain-get): HTTP 200, 0.76s, 1 request(s), js-required — JavaScript shell: no search field or result in the served HTML
- attempt 2 (chromium-cdp): HTTP 200, 7.88s, 19 request(s), captcha — bot-control challenge after search (challenge text in page)

### PA — Pennsylvania

- URL: https://www.searchandclaimpa.gov/app/claim-search
- Why this entry: Tyler/Angular SPA with Cloudflare Turnstile
- attempt 1 (plain-get): HTTP 200, 0.52s, 1 request(s), js-required — JavaScript shell: no search field or result in the served HTML
- attempt 2 (chromium-cdp): HTTP 200, 8.16s, 20 request(s), captcha — bot-control challenge after search (challenge text in page)

### HI — Hawaii

- URL: https://unclaimedproperty.ehawaii.gov/lilo/property-search.html
- Why this entry: no HTTP response from this container (TLS/connection failure)
- attempt 1 (plain-get): HTTP —, 4.44s, 1 request(s), timeout — fetch failed
- attempt 2 (plain-get): HTTP —, 3.68s, 1 request(s), timeout — fetch failed

## Limits and honesty

- **The 66 MB Wisconsin workbook is the control, not the product.** It answers without a search portal and costs one large download; it is not evidence that the other eleven can be answered cheaply.
- **A CAPTCHA is recorded, never solved.** No Turnstile/reCAPTCHA token was minted, no challenge was clicked, and no bot-control check was spoofed. Where the challenge appeared, the state is a named failure.
- **Requests are first-party only.** Browser runs exclude third-party analytics, tag managers and fonts; bot-control requests are counted separately in the JSON. Counting all third-party noise would overstate the cost of a search.
- **One name is one observation.** The probe name is fixed and common; a different name can return a different result, and a no-hit is still an answer.
- **Hawaii produced no HTTP response from this container** (TLS/connection failure), recorded as `timeout`; it was not retried into a fabricated answer.

## The open-data-portal route is not a second observation (R851, read 2026-12-22)

A Socrata Open Data Network catalog search for `unclaimed property` (`data.<state>.gov/api/catalog/v1?q=unclaimed property`,
identical on `data.ny.gov`, `data.pa.gov`, `data.wa.gov` and `data.nj.gov`) returns five datasets: the Texas Unclaimed Property
Listing (`data.texas.gov` `3un9-h9it`, type file, updated 2021-11-12, row API 403 — no row or column access to non-tabular
tables), the City of Austin Unclaimed Property list (`h3i4-5e5v`, single-field list), a College Station filter view
(`q83i-2ks8`), Providence vendor payments (`4hhd-fzq6`) and a 2017 demo (`dqez-7nhr`). Four are municipal or demo.

No state exposes owner-level rows through an open-data API, so the **Texas 2021 file is unmeasured** and the free-publication
category remains Wisconsin's `HeirFinderCD.xlsx` (R82: 79 portals, one owner-level file). Every page that quotes the hit rate
names Wisconsin as its sole population for that owner share and prints this qualification; `scripts/check-hit-rate-provenance.mjs`
fails a quoting page that omits either.
