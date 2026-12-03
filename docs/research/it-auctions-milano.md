# One Italian court's judicial auctions, normalised — method note (#666)

**Court:** Tribunale di Milano (`codiceTribunale 0151460094`).
**Snapshot:** 2026-12-03T12:20Z. **Source:** Portale delle Vendite Pubbliche
(PVP), Ministero della Giustizia — the official portal, not an aggregator.
**Output:** [`data/it-auctions/milano-lots.json`](../../data/it-auctions/milano-lots.json).
**Code:** [`scripts/lib/it-auctions.mjs`](../../scripts/lib/it-auctions.mjs) (pure
normaliser) + [`scripts/it-auctions-pvp.mjs`](../../scripts/it-auctions-pvp.mjs)
(fetch and write). **Test:** [`scripts/it-auctions-pvp.test.mjs`](../../scripts/it-auctions-pvp.test.mjs),
against saved fixtures, no network.

## Route

The PVP search page is an Angular app, but its data is plain JSON on public
microservice roots that need no cookie or login:

- `POST https://pvp.giustizia.it/ric-496b258c-986a1b71/ric-ms/ricerca/vendite`
  with `{"flagRicerca":1,"codiceTribunale":"0151460094"}` → the court's lot rows
  (9,262 records published for Milan at snapshot time, all sale dates).
- `GET https://pvp.giustizia.it/ve-3f723b85-986a1b71/ve-ms/vendite/{idVendita}`
  → RGE, cadastral data, sale dates, attachment list.
- `GET https://pvp.giustizia.it/ve-3f723b85-986a1b71/ve-ms/vendite/lotti/{idLotto}/vendite-precedenti`
  → earlier sale records for the same lot.
- Attachments resolve at `https://resource-pvp.giustizia.it/allegati/...` (PDFs).

`GET .../tribunali` names the court; the parser reads the name and code from the
payload rather than hard-coding them, so a second court is a different
`codiceTribunale`, not a second parser.

## Scope

All **459** lots the API returns for Milan with a sale date on or after the
snapshot date (2026-12-03 → 2027-07-11). The court's 9,262-record index also
contains past sales; they are not listed here, but the same search API exposes
them for a future widening. Every lot detail and prior-sale list was fetched
(no per-record failures).

## Shape

One record per lot (`schemaVersion: 1`):

| Field | Contents |
|---|---|
| `court` | `name`, `code` |
| `procedure` | `number` (RGE), `year`, `type`, `register` |
| `lot` | `number`, `saleId`, `lotId`, `kind`, `category`, `description`, `address` (street/number/postalCode/city/province/region/country), `cadastral[]` (foglio/particella/subalterno/sezione), `basePriceEur`, `saleDate`, `saleTime`, `saleType`, `saleMode`, `publishedAt` |
| `document` | the court PDF that states the lot/price/date: `kind`, `url`, `publishedAt` |
| `documents[]` | every attachment (`AVEND`, `ORDIN`, `PERIZ`, `STIMA`, `ALTRO`) with absolute URL |
| `source` | `detailUrl` (the PVP page for this sale) and `retrievedAt` |
| `history[]` | prior sale `saleDate`, `basePriceEur`, `minimumOfferEur`, `saleId`, `lotId`, `detailUrl` |

The top-level file also carries `metadata.licence` (see below), `attribution`,
`scope`, `counts`, and `historyExamples`.

Traceability at the snapshot:

- **459/459** records have a dated `source.detailUrl`.
- **459/459** have a dated `document`; **338** of those are the avviso di
  vendita (264 filed under `AVEND`, 74 filed under `ORDIN` with "avviso" in the
  filename), **121** fall back to the ordinanza or another document because no
  avviso was attached to that sale.
- **148/459** are real-estate lots with cadastral identity (the rest are mobili
  or lacked cadastral data in the source); **459/459** have an address.
- The document `publishedAt` is PVP's `dataDiPubblicazione` for the sale. The
  API does not expose a separate drafting date for each PDF, so this is recorded
  as the publication date, not the document's signature date.

## History — and its honest limit

`history[]` is the normalised `vendite-precedenti` response. **No lot in the
upcoming window (sale date ≥ 2026-12-03) had a prior sale**, so
`counts.withHistory` is `0` for the 459-record list.

The field is proven on the court's most recent documented re-offer, included as
`historyExamples[0]` (sale `1995726`, lot `1817033`, procedure RGE 510/2022):
the 2023-09-26 sale followed a 2023-05-09 sale of the same lot at a base of
**€396,000** (minimum offer €297,000), i.e. the lot was offered again at the
lower base of **€316,800**. The record is marked `note: "Outside the ingest
window…"` so it cannot be mistaken for an upcoming lot.

The endpoint sometimes returns the sale being viewed inside its own
"precedenti" list (observed on 2026-12-03 for sale 4589134). The normaliser
drops the current `saleId` and anything not strictly earlier, and a fixture pins
that rule; otherwise the file would show a lot "failing" against itself.

## Licence, attribution, personal data

No reuse licence or attribution line was published on the PVP pages checked on
2026-12-03 (`/pvp/`, `amministrazione.page`, `guida.page`, `consent_cookie.page`,
`normativa.page`). The only statement found is the privacy notice, stored
verbatim in `metadata.licence.privacyNotice` with its URL and the date read.
`metadata.licence.statementFound` is `false` and the note says reuse is
unconfirmed. This is a finding, not a clearance: any redistribution or paid
surface still needs a reuse basis confirmed and the row's `personal-data` gate
answered.

The output keeps property and procedure facts only. The source's `soggetti`
block (sale agent, custode) and `codFiscaleCustode` are not copied; the test
asserts known source values never reach the output.

`astegiudiziarie.it` was checked and rejected: its terms (Art. 6) forbid
extraction and reuse of its database. No subscription, trial or card was used.

## Reproduce

```bash
node scripts/it-auctions-pvp.mjs \
  --codice 0151460094 --from 2026-12-03 \
  --history-example 1995726 \
  --out data/it-auctions/milano-lots.json
node --test scripts/it-auctions-pvp.test.mjs
```

The ingest is a snapshot: re-running later picks up new lots and republished
sale dates. The test never touches the network.

## What this opens

The same two endpoints cover every tribunale; widening to a second court is a
new `--codice`, and the `history` shape is already the "this lot failed twice at
€X" sentence. The next useful step is a daily diff of one court's list
(new lots, changed sale dates, price cuts) rather than more courts.
