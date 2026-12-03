# Italian judicial auctions — pilot #666

Probe date: **2026-12-03** (UTC). Court chosen: **Tribunale di Milano**
(`codiceTribunale = 0151460094`). All requests below were plain HTTP with a
desktop user-agent; no cookie, login, subscription or card was used.

## Verdict

A free route exists and it is official: the **Portale delle Vendite Pubbliche**
(PVP, Ministero della Giustizia) exposes unauthenticated JSON endpoints that
back its own search and detail pages. Build the parser on those endpoints for
one court.

The court's own site and the commercial aggregator are documented below; the
court site delegates its property listings to the aggregator, and the
aggregator's terms forbid extraction and reuse of its database. Neither is the
route.

## 1. Official portal — `pvp.giustizia.it`

| Attempt | URL | Result |
|---|---|---|
| Home | `https://pvp.giustizia.it/pvp/` | 200, `text/html`, 7,596 B — Entando/Angular shell, no lots in HTML |
| Search page | `https://pvp.giustizia.it/pvp/it/lista_annunci.page?searchType=1` | 200, `text/html`, 13,562 B — JS app; lots arrive over XHR |
| Search API (no court) | `POST https://pvp.giustizia.it/ric-496b258c-986a1b71/ric-ms/ricerca/vendite?language=it&page=0&size=3&sort=dataOraVendita,asc&sort=citta,asc` body `{"categoriaBene":[],"flagRicerca":1,"localita":"","indirizzo":""}` | 200, `application/json` — lots with court, procedure, lot no., address, base price, sale date |
| Search API (one court) | same, body `{"flagRicerca":1,"codiceTribunale":"0151460094"}` | 200, `application/json`, `totalElements = 9262` for Tribunale di MILANO |
| Court list | `GET https://pvp.giustizia.it/ve-3f723b85-986a1b71/ve-ms/tribunali` | 200, `application/json`, 14,309 B — `codUfficio` / `nomeUfficio` |
| Sale detail | `GET https://pvp.giustizia.it/ve-3f723b85-986a1b71/ve-ms/vendite/2244214` | 200, `application/json`, 6,469 B — RGE, cadastral data, attachments, documents |
| Prior sales | `GET https://pvp.giustizia.it/ve-3f723b85-986a1b71/ve-ms/vendite/lotti/1817033/vendite-precedenti` | 200, `application/json` — earlier sale(s) with date, base price, minimum offer |
| Attachment | `https://resource-pvp.giustizia.it/allegati/...` | 200, `application/octet-stream` (PDF) |
| Legacy route | `https://pvp.giustizia.it/pvp/it/ricerca_avvisi.page` | 400, Entando login page ("Cookie not found") — not needed |

The `/ve-ms/` and `/ric-ms/` roots are the public microservices named in the
portal's own widget config (`fe-config/lista-annunci` → `msUrl.vendite`,
`msUrl.ricerca`). They answer without a session; the Entando login page seen on
some `.page` routes is not a gate on these endpoints.

**Answer rate:** search, detail and prior-sale endpoints all answered on the
first request. The only JS-only artefact is the HTML page that wraps them.

**Licence / reuse.** No reuse licence, attribution line or terms-of-use
statement was found on the portal pages checked on 2026-12-03: home,
`amministrazione.page`, `guida.page`, `consent_cookie.page`, `normativa.page`.
The only published statement is a privacy notice, quoted verbatim in the JSON
output's metadata block with its URL and the date read. Reuse terms are
therefore **unconfirmed** — the pilot records facts and links, and does not
claim a redistribution right.

## 2. Court's own site — Rome / Milan / Turin

| Attempt | URL | Result |
|---|---|---|
| Rome | `https://www.tribunale.roma.it/` | 200, `text/html`, 47,876 B, ~3.4 s |
| Rome sales calendar | `https://www.tribunale.roma.it/astegiudiziarie/calendario.aspx` | 200, `text/html` — "IMMOBILI [LINK ESTERNO AD ASTEGIUDIZIARIE]" |
| Rome Esecuzioni Immobiliari | `https://www.tribunale.roma.it/esecuzioni_immobiliari_giudici.aspx` | 200, `text/html` — site "realizzato da Aste Giudiziarie Inlinea S.p.A." |
| Milan | `https://www.tribunale.milano.it/` | connection timeout (000) after 25 s |
| Turin | `https://www.tribunale.torino.it/` | connection timeout (000) after 12 s |

Rome is the only one of the three that answers, and it does not publish the
`avviso di vendita` PDFs itself: the property links are explicitly external
links to `astegiudiziarie.it`. Its own pages therefore cannot be the document
trail for a full lot list.

## 3. Aggregator — `astegiudiziarie.it`

| Attempt | URL | Result |
|---|---|---|
| Home | `https://www.astegiudiziarie.it/` | 200, `text/html`, 231,788 B |
| Immobili | `https://www.astegiudiziarie.it/immobili` | 200 — JS app; listings fetched at runtime |
| Guessed listing paths | `/aste-giudiziarie`, `/ricerca?tribunale=Milano`, `/annunci`, `/sitemap.xml` | 404 each |
| Home data payload | `https://www.astegiudiziarie.it/JSHomePageData` | 200, `application/x-javascript`, ~4.7 MB (home-page data) |
| Panoramica vendite | `https://www.astegiudiziarie.it/panoramica-vendite` | 200 — page shows "Accedi o registrati" prompts |
| Terms | `https://www.astegiudiziarie.it/condizioni-generali` | 200 — Art. 5–6 claim copyright and a proprietary database |

The terms state, under **Art. 6 – Protezione della banca dati**:

> "L'estrazione e il riutilizzo della banca dati o parti di essa, come ad
> esempio documenti e foto con filigrana, potrebbero costituire un'illecita
> violazione della stessa e configurare un'ipotesi di concorrenza sleale."

That is an explicit prohibition on extraction/reuse, so the aggregator is
recorded as **not usable**, not merely inconvenient. No subscription, trial or
card was attempted.

## What the pilot builds

- **Court:** Tribunale di Milano only (`0151460094`).
- **Scope:** every lot the PVP search API returns for that court with a sale
  date on or after the ingest date (the complete upcoming list), normalised to
  one record per lot; the court's historical records (9,262 at probe time) are
  the source for prior-sale history.
- **Per record:** court, RGE (number + year), lot number, address, cadastral
  identity, `base d'asta`, sale date(s), the sale's PVP detail URL and the
  attached `AVEND` (avviso di vendita) document URL with its publication date.
- **History:** the `/vendite-precedenti` response, normalised to prior sale
  dates and the price at each (`base d'asta` and minimum offer).
- **Licence metadata:** the privacy notice verbatim, the URLs checked, and the
  fact that no reuse licence was published; personal names from the source are
  not copied into the output.
- **Tests:** parser runs against a committed fixture; no network.

### What the build found

The completed pilot (see [`docs/research/it-auctions-milano.md`](../research/it-auctions-milano.md))
kept the scope above and added one honest qualification: **no lot in the
upcoming window had a prior sale**, so `history` is empty for all 459 listed
lots. The same court's most recent documented re-offer (sale 1995726, offered
2023-05-09 at €396,000 and again 2023-09-26 at €316,800) is included as
`historyExamples[0]`, marked as outside the window, to prove the history shape
against real data. Every listed record still traces to a dated PVP page and an
attached court PDF.

## Reuse and privacy notes for the record

- The source publishes debtor/counterparty names in documents and in the
  `soggetti` block; the parser keeps property/procedure fields and drops
  natural-person data.
- The PVP privacy notice is the only reuse-adjacent statement found. It says the
  Ministry processes personal data under GDPR and the Garante's 2011 guidelines
  for data in administrative documents published on the web
  (`consent_cookie.page`, read 2026-12-03).
- Before any redistribution or paid surface, the reuse question in
  `docs/legal-gates.json` row 666 (tag `personal-data`) must be answered and a
  reuse basis confirmed with the Ministry.
