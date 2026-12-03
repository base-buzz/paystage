/**
 * Normalise lots published by Italy's Portale delle Vendite Pubbliche (PVP) for one court.
 *
 * The PVP search page is an Angular app, but the data behind it is plain JSON on public
 * microservice endpoints. This module is the pure half: it takes the raw sale-detail and
 * prior-sale payloads and returns one record per lot, with every field traceable to the
 * sale's PVP page and to the attached court document. The fetching half is
 * `scripts/it-auctions-pvp.mjs`; the offline test is `scripts/it-auctions-pvp.test.mjs`.
 *
 * Nothing here is court-specific: `normaliseLot` takes the court from the payload itself, so
 * another tribunale is a different `codiceTribunale`, not a new parser.
 */

export const SCHEMA = "paystage.it-auctions.pilot/1";
export const PVP = "https://pvp.giustizia.it";
export const DOCUMENT_HOST = "https://resource-pvp.giustizia.it";

/** The pages checked for a reuse statement, and the one privacy statement found. */
export const LICENCE_CHECK = {
  checkedAt: "2026-12-03",
  checkedUrls: [
    "https://pvp.giustizia.it/pvp/",
    "https://pvp.giustizia.it/pvp/it/amministrazione.page",
    "https://pvp.giustizia.it/pvp/it/guida.page",
    "https://pvp.giustizia.it/pvp/it/consent_cookie.page",
    "https://pvp.giustizia.it/pvp/it/normativa.page",
  ],
  statementFound: false,
  note:
    "No reuse licence, attribution line or terms-of-use statement was published on the pages above " +
    "on 2026-12-03. The only statement found is the privacy notice below; reuse terms are unconfirmed.",
  privacyNotice: {
    url: "https://pvp.giustizia.it/pvp/it/consent_cookie.page",
    readAt: "2026-12-03",
    text:
      "Il Trattamento dei dati personali contenuti nel Portale delle Vendite Pubbliche del Ministero " +
      "della Giustizia è effettuato secondo le disposizioni di cui al  Regolamento (UE) 2016/679 del " +
      "Parlamento europeo e del Consiglio del 27 aprile 2016 ed al d.lgs. 196/2003, come modificato dal " +
      "D.lgs 101/2018, e le indicazioni contenute nelle “Linee guida in materia di trattamento di dati " +
      "personali contenuti anche in atti e documenti amministrativi, effettuato da soggetti pubblici per " +
      "finalità di pubblicazione e diffusione su",
  },
};

export const ATTRIBUTION =
  "Ministero della Giustizia — Portale delle Vendite Pubbliche (https://pvp.giustizia.it/pvp/)";

/** PVP sends dates as DD/MM/YYYY in detail payloads and YYYY-MM-DD in search rows. */
export function isoDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();
  const italian = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (italian) {
    const [, day, month, year] = italian;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  return null;
}

/** "9:00" and "09:00:00" both become "09:00"; anything unparseable becomes null. */
export function isoTime(value) {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})/.exec(String(value).trim());
  return match ? `${match[1].padStart(2, "0")}:${match[2]}` : null;
}

function money(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function text(value) {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
}

/** Absolute URL for an attachment; PVP stores a root-relative path and PDFs live on another host. */
export function attachmentUrl(path) {
  const value = text(path);
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return `${DOCUMENT_HOST}${encodeURI(value.startsWith("/") ? value : `/${value}`)}`;
}

export function detailUrl(saleId) {
  return `${PVP}/pvp/it/detail_annuncio.page?idAnnuncio=${saleId}`;
}

function addressFrom(indirizzo) {
  if (!indirizzo) return null;
  const address = {
    street: text(indirizzo.via),
    number: text(indirizzo.numeroCivico),
    postalCode: text(indirizzo.cap),
    city: text(indirizzo.descComune) ?? text(indirizzo.citta),
    province: text(indirizzo.descProvincia) ?? text(indirizzo.provincia),
    region: text(indirizzo.descRegione),
    country: text(indirizzo.descNazione),
  };
  return Object.values(address).some(Boolean) ? address : null;
}

/** Flatten cadastral identities across every bene in the lot. */
function cadastralFrom(beni) {
  const rows = [];
  for (const bene of beni ?? []) {
    for (const row of bene?.datiCatastali ?? []) {
      const identity = {
        foglio: text(row?.textFoglio),
        particella: text(row?.textParticella),
        subalterno: text(row?.textSubalterno),
        sezione: text(row?.textSezione),
      };
      if (Object.values(identity).some(Boolean)) rows.push(identity);
    }
  }
  return rows;
}

function documentsFrom(sale) {
  const publishedAt = isoDate(sale.dataDiPubblicazione);
  return (sale.allegati ?? [])
    .map((allegato) => ({
      kind: text(allegato.codiceTipoAllegato),
      label: text(allegato.tipologia) ?? text(allegato.descrizione),
      filename: text(allegato.nomeFile),
      url: attachmentUrl(allegato.linkAllegato),
      publishedAt,
      // Several courts file the avviso under ORDIN/ALTRO; the filename is the reliable signal.
      saleNotice:
        text(allegato.codiceTipoAllegato) === "AVEND" ||
        /avviso/i.test(`${text(allegato.nomeFile) ?? ""} ${text(allegato.descrizione) ?? ""}`),
    }))
    .filter((document) => document.url);
}

/** The document a reader should open first: the sale notice, then the order, then anything. */
function primaryDocument(documents) {
  return (
    documents.find((document) => document.saleNotice) ??
    documents.find((document) => document.kind === "ORDIN") ??
    documents.find((document) => document.kind === "PERIZ" || document.kind === "STIMA") ??
    documents[0] ??
    null
  );
}

function historyFrom(priorSales, currentSaleId, currentSaleDate) {
  return (priorSales ?? [])
    // PVP sometimes returns the sale being viewed in its own "vendite-precedenti" list.
    // A prior sale must be a different sale and must predate the current one.
    .filter((sale) => sale.idVendita !== currentSaleId)
    .filter((sale) => !currentSaleDate || isoDate(sale.dataVendita) < currentSaleDate)
    .map((sale) => ({
      saleId: sale.idVendita ?? null,
      lotId: sale.lotto?.idLotto ?? null,
      saleDate: isoDate(sale.dataVendita),
      saleTime: isoTime(sale.oraVendita),
      basePriceEur: money(sale.impoBaseAsta),
      minimumOfferEur: money(sale.impoOffertaMinima),
      saleType: text(sale.descTipoVendita),
      saleMode: text(sale.descModVendita),
      detailUrl: sale.idVendita ? detailUrl(sale.idVendita) : null,
    }))
    .filter((sale) => sale.saleDate)
    .sort((a, b) => a.saleDate.localeCompare(b.saleDate));
}

/**
 * One raw PVP sale detail (+ its prior-sale payload) -> one normalised lot.
 *
 * `retrievedAt` is the only wall-clock value written into the record, so a fixture test can
 * pin it and stay deterministic.
 */
export function normaliseLot(sale, priorSales = [], retrievedAt = null) {
  const procedure = sale.procedura ?? {};
  const lot = sale.lotto ?? {};
  const beni = sale.beni ?? [];
  const documents = documentsFrom(sale);
  const primary = primaryDocument(documents);
  const address =
    addressFrom(beni.find((bene) => bene?.indirizzo)?.indirizzo) ?? addressFrom(lot.indirizzo);

  return {
    schemaVersion: 1,
    court: {
      name: text(procedure.descUfficio),
      code: text(procedure.codUfficio),
    },
    procedure: {
      number: text(procedure.numeRg),
      year: procedure.numeAnnoRg === null || procedure.numeAnnoRg === undefined ? null : Number(procedure.numeAnnoRg),
      type: text(procedure.descTipoRito),
      register: text(procedure.descTipoRegistro),
    },
    lot: {
      number: text(lot.codLotto) ?? text(sale.numeroLotto),
      saleId: sale.idVendita ?? null,
      lotId: lot.idLotto ?? null,
      kind: text(lot.descTipoLotto),
      category: text(lot.descTipoCategLotto),
      description: text(lot.descLotto) ?? text(beni[0]?.descrizione),
      address,
      cadastral: cadastralFrom(beni),
      basePriceEur: money(sale.impoBaseAsta),
      saleDate: isoDate(sale.dataVendita),
      saleTime: isoTime(sale.oraVendita),
      saleType: text(sale.descTipoVendita),
      saleMode: text(sale.descModVendita),
      publishedAt: isoDate(sale.dataDiPubblicazione),
    },
    /** The court document that states the lot/price/date, with the date PVP published it. */
    document: primary
      ? {
          kind: primary.kind,
          filename: primary.filename,
          url: primary.url,
          publishedAt: primary.publishedAt,
          isSaleNotice: primary.saleNotice,
        }
      : null,
    documents,
    source: {
      detailUrl: sale.idVendita ? detailUrl(sale.idVendita) : null,
      retrievedAt,
    },
    history: historyFrom(priorSales, sale.idVendita, isoDate(sale.dataVendita)),
  };
}

/** Metadata that travels with every output file, including the reuse finding verbatim. */
export function outputMetadata({ courtCode, courtName, from, retrievedAt }) {
  return {
    source: "Portale delle Vendite Pubbliche — Ministero della Giustizia",
    attribution: ATTRIBUTION,
    court: { name: courtName, code: courtCode },
    scope: {
      from,
      until: null,
      note:
        "Every lot the PVP search API returns for this court with a sale date on or after the " +
        "ingest date. Earlier records are not listed; prior sale dates are carried in each " +
        "lot's history field.",
    },
    licence: LICENCE_CHECK,
    personalData:
      "The source exposes debtor/counterparty names in its soggetti block and in PDFs. Those " +
      "fields are not copied into this output; only court, procedure, property and sale data are kept.",
    retrievedAt,
  };
}
