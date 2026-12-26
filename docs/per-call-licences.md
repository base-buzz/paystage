# Per-call vendor licences (R856, #1956)

Read from each vendor's own terms on **2026-12-24** (R856). The credit-bureau verdict is from
**R708 (2026-12-21)** and was not re-read in R856. The machine-readable copy is
`apps/console/src/lib/per-call-market.json` (`licenceVerdicts`), rendered on `/pricing` beside the
per-call market band. Every row carries the vendor, verdict, quoted clause, source URL and read
date; `gapsForLicenceVerdict()` fails a row missing any of them or marking a closed vendor
wrappable.

**Only open-upstream vendors can be wrapped.** None of the vendors below is one.

| vendor | verdict | quoted clause (read 2026-12-24 unless noted) | source |
|---|---|---|---|
| Lob | forbids | "Customer must not (and must not allow any third party to): rent, lease, copy, transfer, resell, sublicense, lease, time-share, or otherwise provide access to the Lob Service to a third party (except Authorized Users or as permitted under the Service Specific Terms)" | https://www.lob.com/terms |
| Google Maps | forbids | §3.2.1: "Customer will not: … (b) sell, resell, sublicense, transfer, or distribute the Services", where "Customer will not" includes "will not permit a third party to" | https://cloud.google.com/maps-platform/terms |
| Twilio | no blanket ban | §3.4: "If you are purchasing the Services through a third-party fulfillment reseller … you will pay all fees due for your use of the Services directly to the Fulfillment Reseller" | https://www.twilio.com/en-us/legal/tos |
| Telnyx | no blanket ban | §18.1: "Customer shall ensure that every downstream reseller, integrator or end user complies with this section"; §11.14: "If Customer resells Termination service to a telecom service provider (whether or not such resale is permitted under Section 11.19) …" | https://telnyx.com/terms |
| Credit bureaus | not re-read (R708) | FCRA §1681b(f): "A person shall not use or obtain a consumer report for any purpose unless…"; R708 recorded that the credit bureaus restrict resale, quote read 2026-12-14 | https://www.law.cornell.edu/uscode/text/15/1681b |
| USPS | no clause | No resale clause found on the page read 2026-12-24; R708 found R371's "Reselling the Service is strictly prohibited." sentence is not on the page read today | https://developers.usps.com/addressesv3 |

Twilio has no blanket resale prohibition in its ToS or AUP and §3.4 addresses a Fulfillment
Reseller, but General Terms §2.2(b) still bars offering the Services on a standalone basis.
Telnyx contemplates resale and places compliance on downstream resellers; neither is an open
upstream. Lob and Google Maps forbid resale word for word. No clause on the USPS page is not a
licence to resell.
