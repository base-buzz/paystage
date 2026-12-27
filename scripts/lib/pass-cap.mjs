/**
 * Read the demo pass's spending cap from the committed `.pkpass` archive.
 *
 * The pass cap is not a live account limit. It is the figure printed on the one committed demo
 * Vouch pass, and #958 puts it on the price page because the page quotes per-call prices and a
 * reader needs the cap those calls run against. The archive is the source: this module opens the
 * ZIP, reads `pass.json` and returns the two figures the face prints, the window its LIMITS field
 * states, and the provenance a page must repeat beside them.
 *
 * The reader is deliberately small and self-contained rather than importing `packages/pass/dist`,
 * because this module runs from `apps/console/scripts` during a console build and from the console
 * test suite, where the workspace packages may not have been built yet. It handles both STORE and
 * DEFLATE entries, which are the only methods a `.pkpass` may use.
 *
 *   readDemoPassCap()          → the figures plus their provenance
 *
 * A missing archive, a missing `pass.json`, or a pass with no PER PURCHASE / DAILY CAP field
 * throws: a page that renders a blank cap is worse than a build that stops.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "../..");

export const DEMO_PASS_PATH = "apps/vouchguard/public/demo/vouch-demo.pkpass";
export const DEMO_PASS_PROVENANCE_PATH = "apps/vouchguard/public/demo/vouch-demo.provenance.json";

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/** Find the End Of Central Directory record by scanning backwards over the (small) archive. */
function findEocd(archive) {
  const earliest = Math.max(0, archive.length - 0xffff - 22);
  for (let offset = archive.length - 22; offset >= earliest; offset -= 1) {
    if (archive.readUInt32LE(offset) === EOCD_SIG) {
      const commentLength = archive.readUInt16LE(offset + 20);
      if (offset + 22 + commentLength === archive.length) return offset;
    }
  }
  throw new Error("pass-cap: the archive has no End Of Central Directory record");
}

/** Read one entry out of a ZIP archive. Both STORE (0) and DEFLATE (8) are supported. */
export function readZipEntry(archive, wanted) {
  const eocd = findEocd(archive);
  const count = archive.readUInt16LE(eocd + 10);
  let cursor = archive.readUInt32LE(eocd + 16);

  for (let index = 0; index < count; index += 1) {
    if (archive.readUInt32LE(cursor) !== CENTRAL_SIG) {
      throw new Error(`pass-cap: central directory entry ${index} has a bad signature`);
    }
    const method = archive.readUInt16LE(cursor + 10);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");

    if (name === wanted) {
      if (archive.readUInt32LE(localOffset) !== LOCAL_SIG) {
        throw new Error(`pass-cap: ${name} has a bad local header`);
      }
      const localNameLength = archive.readUInt16LE(localOffset + 26);
      const localExtraLength = archive.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const bytes = archive.subarray(start, start + compressedSize);
      if (method === 0) return bytes;
      if (method === 8) return inflateRawSync(bytes);
      throw new Error(`pass-cap: ${name} uses unsupported ZIP method ${method}`);
    }

    cursor += 46 + nameLength + extraLength + commentLength;
  }

  throw new Error(`pass-cap: the archive has no ${wanted} entry`);
}

/** "$2.00" → 2. A value that is not a dollar figure throws rather than becoming NaN. */
function dollars(text, what) {
  const match = /^\$([0-9][0-9,]*(?:\.[0-9]+)?)$/.exec(String(text ?? "").trim());
  if (!match) throw new Error(`pass-cap: ${what} is not a dollar figure: ${JSON.stringify(text)}`);
  const value = Number(match[1].replaceAll(",", ""));
  if (!Number.isFinite(value)) throw new Error(`pass-cap: ${what} did not parse to a finite number`);
  return value;
}

/** Read the demo pass archive and return the cap with the provenance the page must show. */
export function readDemoPassCap({ root = REPO_ROOT } = {}) {
  const archive = readFileSync(resolve(root, DEMO_PASS_PATH));
  const pass = JSON.parse(readZipEntry(archive, "pass.json").toString("utf8"));

  // #1521: the demo archive carries posterGeneric + storeCard; read the fallback (or the poster).
  const style = pass?.storeCard ?? pass?.posterGeneric;
  if (!style) throw new Error("pass-cap: pass.json has no storeCard or posterGeneric style");
  const primary = style.primaryFields;
  const secondary = style.secondaryFields;
  if (!Array.isArray(primary) || !Array.isArray(secondary)) {
    throw new Error("pass-cap: pass.json has no style fields to read the cap from");
  }
  const field = (key) => secondary.find((candidate) => candidate?.key === key)?.value
    ?? primary.find((candidate) => candidate?.key === key)?.value;
  const perPaymentText = field("per_payment") ?? field("percall");
  const windowAmountText = field("remaining") ?? field("dailycap");

  const backFields = style.backFields;
  const limits = Array.isArray(backFields) ? backFields.find((candidate) => candidate?.key === "limits")?.value : undefined;
  const windowMatch = /per\s+(\d+)\s*(h|hours?)\b/i.exec(String(limits ?? ""));
  if (!windowMatch) throw new Error("pass-cap: the pass's LIMITS field does not state an hourly window");

  const provenance = JSON.parse(readFileSync(resolve(root, DEMO_PASS_PROVENANCE_PATH), "utf8"));
  const lastChanged = provenance?.lastChanged;
  if (typeof lastChanged !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(lastChanged)) {
    throw new Error("pass-cap: the demo pass provenance has no ISO lastChanged date");
  }

  const perPaymentUsd = dollars(perPaymentText, "PER PURCHASE");
  const windowAmountUsd = dollars(windowAmountText, "DAILY CAP");
  const windowLabel = `${windowMatch[1]}${windowMatch[2][0].toLowerCase()}`;
  const windowSeconds = Number(windowMatch[1]) * 3600;
  const demoNote = "Demo value, not a live store record.";

  return {
    perPaymentUsd,
    perPaymentText,
    windowAmountUsd,
    windowAmountText,
    windowLabel,
    windowSeconds,
    sourcePath: DEMO_PASS_PATH,
    provenancePath: DEMO_PASS_PROVENANCE_PATH,
    lastChanged,
    demoNote,
    /** The one sentence the page prints beside the two figures. */
    provenanceLine:
      `Not live: ${demoNote} Read from the committed demo Vouch pass (${DEMO_PASS_PATH}), last changed ${lastChanged}.`,
  };
}
