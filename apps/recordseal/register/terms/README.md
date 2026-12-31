# Terms files — RecordSeal staging

Read 2026-12-30 NZDT (2026-12-29 ~19:53–20:04 UTC). Each file is a verbatim copy of the page/PDF fetched.

| file | source URL | what it is | exact quote | date read |
|---|---|---|---|---|
| `open-ny-terms-of-use.pdf` | https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52 | OPEN-NY Terms of Use PDF, LAST MODIFIED March 8, 2013 | "So long as you are not doing anything malicious with NYS data, you may use it as you wish, subject to no other requirements." | 2026-12-30 NZDT |
| `open-ny-terms-of-use.txt` | extracted from the PDF above | clean text layer for searching | same | 2026-12-30 NZDT |
| `chicago-data-terms-of-use.html` | https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html | City of Chicago Data Terms of Use | "The City makes this data available on an “as is” basis and explicitly disclaims any representations and warranties, including, without limitation, the implied warranties of merchantability and fitness for a particular purpose." | 2026-12-30 NZDT |
| `courtlistener-bulk-data.html` | https://wiki.free.law/c/courtlistener/help/api/bulk-data/bulk-legal-data | Free Law Project bulk-data page | "Our bulk data files are free of known copyright restrictions." | 2026-12-30 NZDT |

Note: the OPEN-NY PDF was fetched from
`https://data.ny.gov/api/views/77gx-ii52/files/ef0c1840-ad54-4240-92fd-6397c49fde46` (the blob file link for
the "OPEN-NY Terms Of Use" file asset at https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52).

Flags (case-by-case decisions before production use):

- OPEN-NY Terms of Use — under "Public Participation": "You must not create accounts with OPEN-NY or access
  the site through unauthorized means, including but not limited to, by using an automated device, script, bot,
  spider, crawler or scraper." Our slice used the documented Socrata resource API (`data.ny.gov/resource/...`),
  not a scraper; still flagged as an automated-access clause.
- City of Chicago Data Terms of Use — an application using the data must display the City's disclaimer
  (quote in `manifest.md`). No automated-access or commercial-reuse prohibition found.
- CourtListener bulk data — Public Domain Mark 1.0; no restriction found.


## Added 2026-12-30 NZDT (2026-12-29 ~23:57 UTC) by #2177

| file | source URL | what it is | exact quote | date read |
|---|---|---|---|---|
| `openfda-terms.html` | https://open.fda.gov/terms/ | openFDA Terms of Service | "Unless otherwise noted, the content, data, documentation, code, and related materials on openFDA are public domain and made available with a Creative Commons CC0 1.0 Universal dedication." | 2026-12-30 NZDT |
| `sec-developer-resources.html` | https://www.sec.gov/about/developer-resources | SEC developer resources / Fair Access | "Current guidelines limit each user to a total of no more than 10 requests per second, regardless of the number of machines used to submit requests." | 2026-12-30 NZDT |
| `sec-webmaster-faq.html` | https://www.sec.gov/os/webmaster-faq | SEC EDGAR developer FAQ | "We allow scripted access to sec.gov content ... Please declare your user agent in request headers" | 2026-12-30 NZDT |
| `ofac-sanctions-list-service.html` | https://ofac.treasury.gov/sanctions-list-service | OFAC Sanctions List Service page | "OFAC's Sanctions List Service (SLS) provides users with easy access to the most up-to-date Sanctions Lists and Sanctions list data ready for immediate download." | 2026-12-30 NZDT |
| `17usc105-govinfo.html` | https://www.govinfo.gov/content/pkg/USCODE-2023-title17/html/USCODE-2023-title17-chap1-sec105.htm | 17 USC 105, U.S. Government works (GovInfo) | "Copyright protection under this title is not available for any work of the United States Government" | 2026-12-30 NZDT |
| `brla-terms-of-service.html` | https://data.brla.gov/terms-of-service | data.brla.gov Terms of Service | "You are granted a limited, non-sublicensable license to access and use the Site and electronically copy, (except where prohibited without a license) and print to hard copy portions of the Site Materials for your informational, non-commercial and personal use only." | 2026-12-30 NZDT |

Additional flags for the new sources:

- openFDA — public domain / CC0 1.0; some data may not be public domain when marked by a warning (not present on the staged enforcement records).
- SEC EDGAR — declared User-Agent, <=10 requests/second, no unclassified bots; structured SEC metadata is a U.S. Government work under 17 USC 105.
- OFAC SDN — public domain U.S. Government work under 17 USC 105; no attribution required.
- data.brla.gov EBRP Tax Roll — **skipped**: terms forbid automated access/data mining/robots and commercial use/redistribution; Socrata metadata "Public Domain" conflicts with the site terms. No sample staged.
