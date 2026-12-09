# #694 — threshold, stated before the run

Written **2026-12-09T09:30:00Z**, before the first live request. The same text is a constant in
`scripts/unclaimed-pilot.mjs` (`THRESHOLD`), so the committed script and this note cannot drift
without a reviewer seeing it.

> **GO if at least 8 of the 12 states return a result for one name end to end, the median
> answered-name cost is at most 30 seconds and at most 8 first-party requests, and no answered
> state required a CAPTCHA or bot-control solve. Otherwise NO-GO.**

Why these numbers:

- **8 of 12** — a fan-out that cannot answer two-thirds of the states is not a product; it is a
  pile of per-state exceptions.
- **30 seconds / 8 requests per answered name** — a per-name price of $0.10–0.25 only works if a
  name stays in the seconds band and a handful of requests; a browser minute per state is two
  orders of magnitude over that.
- **no CAPTCHA/bot-control solve** — not a performance target. A result obtained by defeating or
  spoofing a bot-control check is not a result this project may count. If the only way to answer is
  to solve a challenge, the honest verdict is NO-GO.

The probe name is fixed as **SMITH, JOHN** (a common-name probe, not a customer record). A no-hit
still counts as an answer: the question is whether the portal executed a search and returned a
result page, not whether the probe name has property.
