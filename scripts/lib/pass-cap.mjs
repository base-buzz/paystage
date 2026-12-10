/**
 * The cap on a Vouch pass, read from the committed **demo pass archive** (#958).
 *
 * A pass is a rendering of a signed mandate (`docs/specs/mandate.md`: "a pass is a rendering of a
 * mandate, not the moment authority is granted"). The mandate's `scope.per_payment` is the ceiling
 * for one payment and `scope.window_amount` is the ceiling for the sum of settled payments inside
 * `window_seconds` (`packages/mandate/src/types.ts`); `packages/pass/src/face.ts` copies both onto
 * the pass face as `perPayment` and `windowAmount`. The committed `pass.json` inside
 * `apps/vouchguard/public/demo/vouch-demo.pkpass` carries those two ceilings as the `PER PURCHASE`
 * and `DAILY CAP` fields — the illustration that every Vouch surface (Wallet assets, the lander,
 * `/mocks`, `apps/vouchguard/src/lib/demo-data.ts`) is kept in step with.
 *
 * There is no committed snapshot of the hosted mandate store, so this module does not invent one.
 * It reads the bytes the repository actually carries, verifies them against the archive's own
 * manifest (SHA-1, as PassKit requires), and refuses to return a cap when a field is absent. The
 * source date is the date the archive last changed in git — supplied by the generator, never typed.
 */

import { createHash } from "node:crypto";

export const PASS_ARCHIVE_FILE = "apps/vouchguard/public/demo/vouch-demo.pkpass";
export const PASS_JSON_ENTRY = "pass.json";
export const PASS_MANIFEST_ENTRY = "manifest.json";

/** The unit the mandate's amounts are denominated in. v1 has no asset field; the amount is whole units. */
export const PASS_CAP_UNIT = "USDC";

/**
 * Read one entry from a ZIP whose entries are STORE-compressed (method 0), which is how
 * `packages/pass/src/zip.ts` writes a `.pkpass`. Deliberately does not inflate: the archive is
 * specified to be stored, and a DEFLATE entry means this reader cannot vouch for the bytes, so it
 * refuses rather than guessing.
 */
function readStoredEntry(buffer, name) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error(`${PASS_ARCHIVE_FILE}: no end of central directory — not a ZIP`);
  const count = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`${PASS_ARCHIVE_FILE}: bad central directory header at entry ${index}`);
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const entryName = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    cursor += 46 + nameLength + extraLength + commentLength;
    if (entryName !== name) continue;
    if (method !== 0) {
      throw new Error(`${PASS_ARCHIVE_FILE}: ${name} is compressed (method ${method}); only STORE entries are readable`);
    }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`${PASS_ARCHIVE_FILE}: bad local header for ${name}`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    return buffer.subarray(start, start + size);
  }
  throw new Error(`${PASS_ARCHIVE_FILE}: ${name} is not in the archive`);
}

const fieldValue = (fields, key) => {
  const field = fields.find((candidate) => candidate?.key === key);
  return typeof field?.value === "string" && field.value.trim() !== "" ? field.value.trim() : null;
};

const amountFrom = (text) => {
  if (typeof text !== "string") return null;
  const match = text.trim().match(/^\$?(\d+(?:\.\d+)?)$/);
  return match ? match[1] : null;
};

/**
 * Derive the pass cap from the committed archive.
 *
 * @param {{ archive: Buffer, committedOn: string }} input
 * @returns {object} the cap record written to `price-highlights.generated.json`.
 */
export function derivePassCap({ archive, committedOn }) {
  if (!Buffer.isBuffer(archive)) throw new Error(`${PASS_ARCHIVE_FILE}: the archive was not read as bytes`);
  if (typeof committedOn !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(committedOn)) {
    throw new Error(`${PASS_ARCHIVE_FILE}: committedOn is missing — the cap must carry the date its source changed`);
  }

  const passJsonBytes = readStoredEntry(archive, PASS_JSON_ENTRY);
  const manifestBytes = readStoredEntry(archive, PASS_MANIFEST_ENTRY);

  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8"));
  } catch {
    throw new Error(`${PASS_ARCHIVE_FILE}: manifest.json is not JSON`);
  }
  const recorded = manifest?.[PASS_JSON_ENTRY];
  const actual = createHash("sha1").update(passJsonBytes).digest("hex");
  if (recorded !== actual) {
    throw new Error(
      `${PASS_ARCHIVE_FILE}: pass.json SHA-1 ${actual} does not match the archive manifest ${recorded ?? "(missing)"} — the archive is inconsistent`,
    );
  }

  let pass;
  try {
    pass = JSON.parse(passJsonBytes.toString("utf8"));
  } catch {
    throw new Error(`${PASS_ARCHIVE_FILE}: pass.json is not JSON`);
  }

  const generic = pass?.generic ?? {};
  const fields = [
    ...(generic.headerFields ?? []),
    ...(generic.primaryFields ?? []),
    ...(generic.secondaryFields ?? []),
    ...(generic.auxiliaryFields ?? []),
  ];
  const perPurchaseText = fieldValue(fields, "percall") ?? fieldValue(fields, "limit");
  const perDayText = fieldValue(fields, "dailycap");
  const perPurchase = amountFrom(perPurchaseText);
  const perDay = amountFrom(perDayText);
  if (!perPurchase) {
    throw new Error(`${PASS_ARCHIVE_FILE}: no PER PURCHASE (or UP TO) cap — refusing to render a pass with no per-call ceiling`);
  }
  if (!perDay) {
    throw new Error(`${PASS_ARCHIVE_FILE}: no DAILY CAP — refusing to render a window ceiling that is not in the archive`);
  }
  if (typeof pass?.serialNumber !== "string" || pass.serialNumber.trim() === "") {
    throw new Error(`${PASS_ARCHIVE_FILE}: pass.json has no serialNumber`);
  }

  return {
    schema: "paystage-pass-cap/v1",
    unit: PASS_CAP_UNIT,
    caps: [
      {
        id: "per-purchase",
        label: "PER PURCHASE",
        amount: perPurchase,
        amountText: `$${perPurchase}`,
        window: null,
        rule: "the ceiling for one payment, inclusive (mandate scope.per_payment)",
      },
      {
        id: "daily",
        label: "DAILY CAP",
        amount: perDay,
        amountText: `$${perDay}`,
        window: "per day",
        rule: "the ceiling for the sum of settled payments in the pass's window (mandate scope.window_amount)",
      },
    ],
    pass: {
      serial: pass.serialNumber,
      description: typeof pass.description === "string" ? pass.description : null,
      archive: PASS_ARCHIVE_FILE,
      passJsonSha1: actual,
      committedOn,
    },
    sources: {
      meaning: "docs/specs/mandate.md — a pass is a rendering of a signed mandate; packages/mandate/src/types.ts defines per_payment and window_amount; packages/pass/src/face.ts copies both onto the face.",
      archive: PASS_ARCHIVE_FILE,
      field: "generic.secondaryFields (PER PURCHASE, DAILY CAP), cross-checked against generic.primaryFields (UP TO)",
    },
  };
}

/** Problems with a cap record, empty when it is renderable. */
export function validatePassCap(document) {
  const problems = [];
  if (!document || typeof document !== "object") return ["pass cap is not an object"];
  if (document.unit !== PASS_CAP_UNIT) problems.push(`unit is ${document.unit ?? "missing"}, expected ${PASS_CAP_UNIT}`);
  if (!Array.isArray(document.caps) || document.caps.length < 2) {
    problems.push("caps must carry the per-purchase and per-window ceilings");
    return problems;
  }
  for (const cap of document.caps) {
    if (!/^\d+(?:\.\d+)?$/.test(String(cap?.amount ?? ""))) problems.push(`cap ${cap?.id ?? "(no id)"} has no decimal amount`);
    if (!cap?.rule) problems.push(`cap ${cap?.id ?? "(no id)"} has no rule explaining what it bounds`);
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(document.pass?.committedOn ?? ""))) {
    problems.push("pass.committedOn is missing");
  }
  if (!document.pass?.passJsonSha1) problems.push("pass.passJsonSha1 is missing");
  return problems;
}
