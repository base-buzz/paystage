/**
 * Offline test for the PVP auction normaliser. Fixtures are real responses saved on
 * 2026-12-03; the test makes no network call.
 *
 * Run with `node --test scripts/it-auctions-pvp.test.mjs` (wired into `ci-local`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SCHEMA,
  attachmentUrl,
  isoDate,
  isoTime,
  normaliseLot,
  outputMetadata,
} from "./lib/it-auctions.mjs";

const HERE = import.meta.dirname;
const RETRIEVED = "2026-12-03T00:00:00.000Z";

function fixture(name) {
  return JSON.parse(readFileSync(join(HERE, "fixtures/it-auctions", `${name}.json`), "utf8"));
}

/** A real-estate lot with cadastral data and an avviso di vendita (`AVEND`). */
function realEstate() {
  return normaliseLot(fixture("sale-4666429").body, fixture("prior-2517120").body, RETRIEVED);
}

/** A lot that failed a first sale and is offered again: one prior sale at a higher base price. */
function reoffered() {
  return normaliseLot(fixture("sale-1995726").body, fixture("prior-1817033").body, RETRIEVED);
}

test("a lot normalises to the single-court record shape", () => {
  const lot = realEstate();
  assert.equal(lot.schemaVersion, 1);
  assert.deepEqual(lot.court, { name: "Tribunale di MILANO", code: "0151460094" });
  assert.equal(lot.procedure.number, "729");
  assert.equal(lot.procedure.year, 2025);
  assert.equal(lot.lot.number, "LOTTO UNICO");
  assert.equal(lot.lot.saleId, 4666429);
  assert.equal(lot.lot.lotId, 2517120);
  assert.equal(lot.lot.basePriceEur, 93000);
  assert.equal(lot.lot.saleDate, "2027-04-07");
  assert.equal(lot.lot.saleTime, "15:00");
  assert.ok(lot.lot.description.includes("Limbiate"));
});

test("cadastral identity is kept where the court publishes it", () => {
  assert.deepEqual(realEstate().lot.cadastral, [
    { foglio: "36", particella: "283", subalterno: "9", sezione: null },
  ]);
});

test("the primary document is the sale notice, with the publish date and an absolute URL", () => {
  const lot = realEstate();
  assert.equal(lot.document.kind, "AVEND");
  assert.equal(lot.document.publishedAt, "2026-11-25");
  assert.match(lot.document.url, /^https:\/\/resource-pvp\.giustizia\.it\/allegati\/4666429\//);
  assert.ok(lot.documents.some((document) => document.kind === "AVEND" && document.saleNotice));
  assert.equal(lot.documents.filter((document) => document.saleNotice).length, 1);
});

test("every record carries a dated source URL and a dated document", () => {
  for (const lot of [realEstate(), reoffered()]) {
    assert.match(lot.source.detailUrl, /^https:\/\/pvp\.giustizia\.it\/pvp\/it\/detail_annuncio\.page\?idAnnuncio=\d+$/);
    assert.equal(lot.source.retrievedAt, RETRIEVED);
    assert.match(lot.document.url, /^https:/);
    assert.match(lot.document.publishedAt, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("history carries the prior sale date and the price at each attempt", () => {
  const lot = reoffered();
  assert.equal(lot.history.length, 1);
  const [prior] = lot.history;
  assert.equal(prior.saleDate, "2023-05-09");
  assert.equal(prior.basePriceEur, 396000);
  assert.equal(prior.minimumOfferEur, 297000);
  assert.equal(prior.saleId, 1902375);
  assert.equal(prior.detailUrl, "https://pvp.giustizia.it/pvp/it/detail_annuncio.page?idAnnuncio=1902375");
  // The current sale is not repeated inside its own history.
  assert.ok(lot.history.every((sale) => sale.saleDate !== lot.lot.saleDate));
});

test("a lot with no prior sale has an empty history, not a fabricated one", () => {
  assert.deepEqual(realEstate().history, []);
});

test("dates and times from either PVP format become ISO", () => {
  assert.equal(isoDate("11/07/2027"), "2027-07-11");
  assert.equal(isoDate("2026-12-03"), "2026-12-03");
  assert.equal(isoDate(""), null);
  assert.equal(isoDate("not a date"), null);
  assert.equal(isoTime("9:00"), "09:00");
  assert.equal(isoTime("15:00:00"), "15:00");
  assert.equal(isoTime(null), null);
});

test("attachment paths become absolute URLs with spaces encoded", () => {
  assert.equal(
    attachmentUrl("/allegati/1/AVVISO DI VENDITA.pdf?versionId=x"),
    "https://resource-pvp.giustizia.it/allegati/1/AVVISO%20DI%20VENDITA.pdf?versionId=x",
  );
  assert.equal(attachmentUrl("https://example.test/a.pdf"), "https://example.test/a.pdf");
  assert.equal(attachmentUrl(null), null);
});

test("natural-person and custode fields from the source do not reach the output", () => {
  const serialised = JSON.stringify([realEstate(), reoffered()]);
  // These strings are present in the raw fixtures (custode CF and the sale agent's name/email).
  assert.doesNotMatch(serialised, /BRTLBN49H03B450J/);
  assert.doesNotMatch(serialised, /info@sivag\.com/);
  assert.doesNotMatch(serialised, /Sivag/);
});

test("metadata states the reuse finding and quotes the only published statement verbatim", () => {
  const metadata = outputMetadata({
    courtCode: "0151460094",
    courtName: "Tribunale di MILANO",
    from: "2026-12-03",
    retrievedAt: RETRIEVED,
  });
  assert.equal(metadata.licence.statementFound, false);
  assert.ok(metadata.licence.checkedUrls.includes("https://pvp.giustizia.it/pvp/it/consent_cookie.page"));
  assert.equal(metadata.licence.privacyNotice.readAt, "2026-12-03");
  assert.ok(metadata.licence.privacyNotice.text.includes("Portale delle Vendite Pubbliche"));
  assert.ok(metadata.licence.note.includes("reuse terms are unconfirmed"));
  assert.match(metadata.attribution, /Ministero della Giustizia/);
  assert.equal(SCHEMA, "paystage.it-auctions.pilot/1");
});

test("a sale the API returns inside its own prior-sales list is not counted as history", () => {
  // Real payload from 2026-12-03: PVP listed sale 4589134 as its own "vendite-precedenti".
  const lot = normaliseLot(fixture("sale-4589134").body, fixture("prior-2495899").body, RETRIEVED);
  assert.equal(fixture("prior-2495899").body.length, 1);
  assert.equal(fixture("prior-2495899").body[0].idVendita, lot.lot.saleId);
  assert.deepEqual(lot.history, []);
});

test("an avviso filed under ORDIN is still recognised as the sale notice", () => {
  // Court practice varies: sale 4589134 files "…Avviso di vendita…" under codiceTipoAllegato ORDIN.
  const lot = normaliseLot(fixture("sale-4589134").body, [], RETRIEVED);
  assert.equal(lot.document.kind, "ORDIN");
  assert.equal(lot.document.isSaleNotice, true);
  assert.match(lot.document.filename, /Avviso di vendita/i);
});
