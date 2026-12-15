/**
 * The raw 402 challenge archive (#1200).
 *
 * A sweep stores `host, path, method, status, bytes, payTo, price` and then throws the challenge
 * away. That makes a re-read impossible: when a seller changes its method, a price or its payee, the
 * only evidence was the response body and the `PAYMENT-REQUIRED` header, and neither was kept. Code
 * can be copied overnight; a dated, unbroken record of what sellers actually published cannot.
 *
 * So every probe that receives a 402 stores the challenge verbatim in a dated directory:
 *
 *   data/challenge-archive/YYYY-MM-DD/<host>/<readAt-compact>-<sha8>.json
 *   data/challenge-archive/YYYY-MM-DD/manifest.json
 *   data/challenge-archive/manifest.json
 *
 * The entry keeps **only the challenge**: the 402 status line, the `PAYMENT-REQUIRED` (and
 * `x-payment-required`) header verbatim, the JSON body when it parses, and a SHA-256 of the body.
 * A 200 page's HTML is never stored, a non-JSON 402 body is hashed but not kept, and no response
 * header outside the challenge allowlist (cookies, auth, etc.) is retained. The body is capped at
 * 64 KiB. Directories older than 90 days can be pruned by `pruneArchive`.
 *
 * **The directory is append-only.** An entry file is created with `wx` (exclusive create) and a
 * colliding filename gets a suffix instead of overwriting. Manifests are derived from the entry
 * files and written atomically; they record, per day, the count, the bytes on disk and the oldest
 * entry. `check-challenge-archive.mjs` refuses an entry or manifest that stops re-deriving, and
 * refuses a probe artefact that records a 402 without storing its challenge.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** The archive root inside the repo; tests pass their own temp root. */
export const DEFAULT_ARCHIVE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/challenge-archive");

export const ARCHIVE_SCHEMA = "paystage-challenge-archive/v1";
export const MANIFEST_SCHEMA = "paystage-challenge-archive-manifest/v1";
export const ARCHIVE_ROOT_RELATIVE = "data/challenge-archive";
export const RETENTION_DAYS = 90;
/** The date the archive landed (#1200). A 402 probe on or after this date must store its challenge. */
export const ARCHIVE_REQUIRED_FROM_DATE = "2026-12-15";
export const MAX_CHALLENGE_BYTES = 64 * 1024;
/** The only response headers the archive may retain. Never cookies, authorization or similar. */
export const CHALLENGE_HEADER_NAMES = Object.freeze([
  "payment-required",
  "x-payment-required",
  "content-type",
  "www-authenticate",
]);
export const ARCHIVE_MARKER = Object.freeze({
  schema: ARCHIVE_SCHEMA,
  root: ARCHIVE_ROOT_RELATIVE,
  required: true,
});

export class ChallengeArchiveError extends Error {
  constructor(message) {
    super(message);
    this.name = "ChallengeArchiveError";
  }
}

export const sha256Hex = (value) => createHash("sha256").update(value).digest("hex");

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

function assertDate(date, label = "date") {
  if (typeof date !== "string" || !DATE_RE.test(date)) throw new ChallengeArchiveError(`challenge-archive: ${label} is not YYYY-MM-DD (${String(date)})`);
  return date;
}

/** Normalise the host key used for lookup; the entry stores the host exactly as supplied. */
export function hostKey(host) {
  if (typeof host !== "string" || host.trim() === "") throw new ChallengeArchiveError("challenge-archive: host is required");
  return host.trim().toLowerCase();
}

/** A filesystem-safe directory segment; the full host always travels inside the entry and manifest. */
export function hostDirName(host) {
  const key = hostKey(host);
  const safe = key.replace(/[^a-z0-9._-]/g, "_").replace(/^\.+/, "_").slice(0, 120);
  return safe === "" ? "_" : safe;
}

/** ISO timestamp → its UTC calendar date (the directory name). */
export function archiveDateOf(readAt) {
  if (typeof readAt !== "string" || Number.isNaN(Date.parse(readAt))) {
    throw new ChallengeArchiveError(`challenge-archive: readAt is not a valid ISO timestamp (${String(readAt)})`);
  }
  return readAt.slice(0, 10);
}

function headerValueOf(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    const value = headers.get(name);
    if (typeof value === "string") return value;
  }
  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() !== name) continue;
      if (typeof value === "string") return value;
      if (Array.isArray(value)) return value.map(String).join(", ");
    }
  }
  return null;
}

/** The challenge headers only, values verbatim. */
export function archiveHeaders(headers) {
  const kept = {};
  for (const name of CHALLENGE_HEADER_NAMES) {
    const value = headerValueOf(headers, name);
    if (value !== null && value !== "") kept[name] = value;
  }
  return kept;
}

function truncateUtf8(text, maxBytes) {
  const buffer = Buffer.from(text, "utf8");
  if (buffer.length <= maxBytes) return { text, truncated: false, bytes: buffer.length };
  /**
   * Slicing the buffer can land inside a multi-byte code point; decoding turns the partial
   * sequence into U+FFFD (three bytes), which can push the stored copy back over the cap. Trim
   * whole code points until the UTF-8 byte count fits again.
   */
  let sliced = buffer.subarray(0, maxBytes).toString("utf8");
  let end = sliced.length;
  while (Buffer.byteLength(sliced.slice(0, end), "utf8") > maxBytes) {
    const last = sliced.charCodeAt(end - 1);
    const width = last >= 0xdc00 && last <= 0xdfff && end >= 2 ? 2 : 1;
    end -= width;
  }
  sliced = sliced.slice(0, end);
  return { text: sliced, truncated: true, bytes: Buffer.byteLength(sliced, "utf8") };
}

function isJson(text) {
  if (typeof text !== "string" || text.trim() === "") return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp-${process.pid}-${Math.random().toString(16).slice(2, 10)}`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
}

function listDateDirs(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && DATE_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

/** Every entry file in one day directory, sorted; tolerant so the audit can name a corrupt file. */
function scanDayFiles(root, date) {
  const dayDir = join(root, date);
  if (!existsSync(dayDir)) return [];
  const files = [];
  for (const hostDir of readdirSync(dayDir, { withFileTypes: true })) {
    if (!hostDir.isDirectory()) continue;
    const hostPath = join(dayDir, hostDir.name);
    for (const name of readdirSync(hostPath).sort()) {
      if (!name.endsWith(".json") || name.startsWith(".")) continue;
      const absolute = join(hostPath, name);
      if (!statSync(absolute).isFile()) continue;
      files.push({ absolute, file: relative(root, absolute).split(sep).join("/"), bytes: statSync(absolute).size });
    }
  }
  return files;
}

function validateEntry(entry, { file, date } = {}) {
  const problems = [];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    problems.push(`${file ?? "an entry"}: not a JSON object`);
    return problems;
  }
  if (entry.schema !== ARCHIVE_SCHEMA) problems.push(`${file ?? entry.id}: schema is ${String(entry.schema)}, expected ${ARCHIVE_SCHEMA}`);
  if (date !== undefined && entry.date !== date) problems.push(`${file ?? entry.id}: date is ${String(entry.date)}, directory is ${date}`);
  if (typeof entry.readAt !== "string" || Number.isNaN(Date.parse(entry.readAt))) {
    problems.push(`${file ?? entry.id}: readAt is not a valid ISO timestamp`);
  } else if (DATE_RE.test(String(entry.date)) && entry.readAt.slice(0, 10) !== entry.date) {
    problems.push(`${file ?? entry.id}: readAt ${entry.readAt} is not on the entry date ${entry.date}`);
  }
  if (entry.status !== 402) problems.push(`${file ?? entry.id}: status is ${String(entry.status)}, not 402 — the archive keeps challenges, not pages`);
  if (typeof entry.statusLine !== "string" || !/^HTTP(?:\/[\d.]+)?\s+402(?:\s|$)/.test(entry.statusLine)) {
    problems.push(`${file ?? entry.id}: statusLine is ${JSON.stringify(entry.statusLine)}, not a 402 status line`);
  }
  if (typeof entry.host !== "string" || entry.host.trim() === "") problems.push(`${file ?? entry.id}: host is missing`);
  if (typeof entry.url !== "string" || !/^https?:\/\//.test(entry.url)) problems.push(`${file ?? entry.id}: url is missing`);
  if (typeof entry.path !== "string" || !entry.path.startsWith("/")) problems.push(`${file ?? entry.id}: path is missing`);
  if (typeof entry.method !== "string" || !/^[A-Z]+$/.test(entry.method)) problems.push(`${file ?? entry.id}: method is missing`);
  if (typeof entry.source !== "string" || entry.source.trim() === "") problems.push(`${file ?? entry.id}: source is missing`);
  if (!entry.headers || typeof entry.headers !== "object" || Array.isArray(entry.headers)) {
    problems.push(`${file ?? entry.id}: headers is not an object`);
  } else {
    for (const [name, value] of Object.entries(entry.headers)) {
      if (!CHALLENGE_HEADER_NAMES.includes(name)) problems.push(`${file ?? entry.id}: header "${name}" is outside the challenge allowlist`);
      if (typeof value !== "string") problems.push(`${file ?? entry.id}: header "${name}" is not a string`);
    }
  }
  if (typeof entry.bodySha256 !== "string" || !SHA_RE.test(entry.bodySha256)) {
    problems.push(`${file ?? entry.id}: bodySha256 is not a 64-character lowercase hex digest`);
  }
  if (!Number.isInteger(entry.bodyBytes) || entry.bodyBytes < 0) problems.push(`${file ?? entry.id}: bodyBytes is not a non-negative integer`);
  if (!Number.isInteger(entry.storedBodyBytes) || entry.storedBodyBytes < 0) problems.push(`${file ?? entry.id}: storedBodyBytes is not a non-negative integer`);
  if (typeof entry.bodyIsJson !== "boolean") problems.push(`${file ?? entry.id}: bodyIsJson is not a boolean`);
  if (typeof entry.bodyTruncated !== "boolean") problems.push(`${file ?? entry.id}: bodyTruncated is not a boolean`);
  if (entry.body !== null && typeof entry.body !== "string") {
    problems.push(`${file ?? entry.id}: body is neither a string nor null`);
  } else if (typeof entry.body === "string") {
    const storedBytes = Buffer.byteLength(entry.body, "utf8");
    if (storedBytes > MAX_CHALLENGE_BYTES) problems.push(`${file ?? entry.id}: stored body is ${storedBytes} bytes, above the ${MAX_CHALLENGE_BYTES}-byte cap`);
    if (entry.storedBodyBytes !== storedBytes) problems.push(`${file ?? entry.id}: storedBodyBytes ${entry.storedBodyBytes} does not match the stored body's ${storedBytes} bytes`);
    if (!entry.bodyTruncated && !isJson(entry.body)) problems.push(`${file ?? entry.id}: a stored body must parse as JSON — an HTML page is not a challenge`);
    if (!entry.bodyTruncated && entry.bodySha256 !== sha256Hex(entry.body)) {
      problems.push(`${file ?? entry.id}: bodySha256 does not match the stored body`);
    }
  } else if (entry.storedBodyBytes !== 0) {
    problems.push(`${file ?? entry.id}: storedBodyBytes is ${entry.storedBodyBytes} with no stored body`);
  }
  if (entry.body !== null && entry.bodyIsJson !== true) problems.push(`${file ?? entry.id}: a stored body must be marked bodyIsJson:true`);
  return problems;
}

/**
 * Store one 402 challenge verbatim in the dated, append-only archive and refresh the manifests.
 * Returns the compact pointer a probe row carries. Refuses any status other than 402, so a page's
 * HTML can never enter the archive through this function.
 */
export function archiveChallenge({
  root = DEFAULT_ARCHIVE_ROOT,
  host,
  url,
  path,
  method = "GET",
  status,
  statusText = null,
  statusLine = null,
  headers = null,
  body = "",
  readAt = new Date().toISOString(),
  source = "unknown-probe",
} = {}) {
  if (status !== 402) {
    throw new ChallengeArchiveError(`challenge-archive: refusing status ${String(status)} — the archive stores 402 challenges only, never a page`);
  }
  const key = hostKey(host);
  if (typeof url !== "string" || url.trim() === "") throw new ChallengeArchiveError("challenge-archive: url is required");
  let parsedUrl = null;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new ChallengeArchiveError(`challenge-archive: url is not a URL (${String(url)})`);
  }
  const pathValue = typeof path === "string" && path !== "" ? path : parsedUrl.pathname || "/";
  const methodValue = String(method || "GET").toUpperCase();
  if (!/^[A-Z]+$/.test(methodValue)) throw new ChallengeArchiveError(`challenge-archive: method is invalid (${String(method)})`);
  const date = archiveDateOf(readAt);
  const rawBody = typeof body === "string" ? body : body === null || body === undefined ? "" : String(body);
  const bodyIsJson = isJson(rawBody);
  const rawBytes = Buffer.byteLength(rawBody, "utf8");
  const bodySha256 = sha256Hex(rawBody);
  const kept = bodyIsJson ? truncateUtf8(rawBody, MAX_CHALLENGE_BYTES) : { text: null, truncated: false, bytes: 0 };
  const statusLineValue =
    typeof statusLine === "string" && statusLine !== ""
      ? statusLine
      : `HTTP ${status}${typeof statusText === "string" && statusText !== "" ? ` ${statusText}` : ""}`;

  const entryBase = {
    schema: ARCHIVE_SCHEMA,
    host: key,
    url,
    path: pathValue,
    method: methodValue,
    source,
    readAt,
    date,
    status: 402,
    statusLine: statusLineValue,
    headers: archiveHeaders(headers),
    body: kept.text,
    bodyIsJson,
    bodyTruncated: kept.truncated,
    bodyBytes: rawBytes,
    storedBodyBytes: bodyIsJson ? kept.bytes : 0,
    bodySha256,
  };

  const dayDir = join(root, date);
  const hostDir = join(dayDir, hostDirName(key));
  mkdirSync(hostDir, { recursive: true });
  const compact = readAt.replace(/[^0-9A-Za-z]/g, "");
  let attempt = 0;
  let id = "";
  let absolute = "";
  let entry = null;
  for (;;) {
    id = `${compact}-${bodySha256.slice(0, 8)}${attempt === 0 ? "" : `-${attempt + 1}`}`;
    absolute = join(hostDir, `${id}.json`);
    entry = { ...entryBase, id };
    try {
      writeFileSync(absolute, `${JSON.stringify(entry, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      break;
    } catch (error) {
      if (error && error.code === "EEXIST") {
        attempt += 1;
        continue;
      }
      throw error;
    }
  }

  const file = relative(root, absolute).split(sep).join("/");
  rebuildManifest(root);
  const pointer = { id, file, date, sha256: bodySha256, host: key };
  return { ...pointer, entry };
}


/** The compact pointer a probe row stores for its archived challenge. */
export function challengeArchivePointer(stored) {
  if (!stored) return null;
  return { id: stored.id, file: stored.file, date: stored.date, sha256: stored.sha256, host: stored.host };
}

/** The per-day manifest computed from the files on disk, never trusted from an input flag. */
export function buildDayManifest(root, date) {
  assertDate(date);
  const files = scanDayFiles(root, date);
  const entries = [];
  for (const info of files) {
    let entry;
    try {
      entry = JSON.parse(readFileSync(info.absolute, "utf8"));
    } catch (error) {
      throw new ChallengeArchiveError(`challenge-archive: ${info.file} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
    const problems = validateEntry(entry, { file: info.file, date });
    if (problems.length > 0) throw new ChallengeArchiveError(`challenge-archive: ${problems[0]}`);
    entries.push({
      id: entry.id,
      file: info.file,
      host: entry.host,
      path: entry.path,
      method: entry.method,
      status: entry.status,
      readAt: entry.readAt,
      bodySha256: entry.bodySha256,
      bodyBytes: entry.bodyBytes,
      bytes: info.bytes,
    });
  }
  entries.sort((a, b) => String(a.readAt).localeCompare(String(b.readAt)) || String(a.file).localeCompare(String(b.file)));
  const bytes = entries.reduce((sum, item) => sum + item.bytes, 0);
  const oldest = entries[0] ?? null;
  return {
    schema: MANIFEST_SCHEMA,
    kind: "day",
    date,
    count: entries.length,
    bytes,
    oldestEntry: oldest
      ? {
          id: oldest.id,
          file: oldest.file,
          host: oldest.host,
          path: oldest.path,
          method: oldest.method,
          readAt: oldest.readAt,
          bodySha256: oldest.bodySha256,
        }
      : null,
    oldestAt: oldest ? oldest.readAt : null,
    entries,
  };
}

/** Rebuild every day manifest and the top-level per-day manifest from the entry files. */
export function rebuildManifest(root = DEFAULT_ARCHIVE_ROOT) {
  mkdirSync(root, { recursive: true });
  const dates = listDateDirs(root);
  const days = [];
  for (const date of dates) {
    const day = buildDayManifest(root, date);
    writeJsonAtomic(join(root, date, "manifest.json"), day);
    days.push({
      date,
      count: day.count,
      bytes: day.bytes,
      oldestEntry: day.oldestEntry,
      oldestAt: day.oldestAt,
    });
  }
  const manifest = {
    schema: MANIFEST_SCHEMA,
    kind: "archive",
    root: ARCHIVE_ROOT_RELATIVE,
    retentionDays: RETENTION_DAYS,
    bodyCapBytes: MAX_CHALLENGE_BYTES,
    days,
    totalCount: days.reduce((sum, day) => sum + day.count, 0),
    totalBytes: days.reduce((sum, day) => sum + day.bytes, 0),
  };
  writeJsonAtomic(join(root, "manifest.json"), manifest);
  return manifest;
}

/** Read one archived challenge entry from a probe's `challengeArchive` pointer. */
export function readArchiveEntry(root, pointer, { file = pointer?.file } = {}) {
  if (!pointer || typeof pointer !== "object") throw new ChallengeArchiveError("challenge-archive: an archive pointer is required");
  if (typeof file !== "string" || file === "" || file.startsWith("/") || file.split("/").includes("..")) {
    throw new ChallengeArchiveError(`challenge-archive: unsafe archive file ${String(file)}`);
  }
  const absolute = resolve(root, file);
  if (!absolute.startsWith(resolve(root) + sep)) throw new ChallengeArchiveError(`challenge-archive: ${file} escapes the archive root`);
  if (!existsSync(absolute)) throw new ChallengeArchiveError(`challenge-archive: ${file} is missing`);
  let entry;
  try {
    entry = JSON.parse(readFileSync(absolute, "utf8"));
  } catch (error) {
    throw new ChallengeArchiveError(`challenge-archive: ${file} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (entry.schema !== ARCHIVE_SCHEMA) throw new ChallengeArchiveError(`challenge-archive: ${file} has no archive schema`);
  if (typeof pointer.id === "string" && entry.id !== pointer.id) throw new ChallengeArchiveError(`challenge-archive: ${file} id ${entry.id} does not match pointer ${pointer.id}`);
  if (typeof pointer.sha256 === "string" && entry.bodySha256 !== pointer.sha256) {
    throw new ChallengeArchiveError(`challenge-archive: ${file} bodySha256 does not match the pointer`);
  }
  if (typeof pointer.date === "string" && entry.date !== pointer.date) throw new ChallengeArchiveError(`challenge-archive: ${file} date does not match the pointer`);
  const problems = validateEntry(entry, { file, date: entry.date });
  if (problems.length > 0) throw new ChallengeArchiveError(`challenge-archive: ${problems[0]}`);
  return entry;
}

/**
 * Query the archive by host and date (or date range). Returns full entries, oldest first.
 * With no `date`/`from`/`to`, searches every archived day.
 */
export function queryArchive({ root = DEFAULT_ARCHIVE_ROOT, host = null, date = null, from = null, to = null } = {}) {
  const topPath = join(root, "manifest.json");
  let days = [];
  if (existsSync(topPath)) {
    try {
      const top = JSON.parse(readFileSync(topPath, "utf8"));
      if (Array.isArray(top?.days)) days = top.days.map((day) => day.date).filter((value) => DATE_RE.test(String(value)));
    } catch {
      /* fall through to a directory scan; a corrupt manifest must not hide the entries */
    }
  }
  if (days.length === 0) days = listDateDirs(root);
  if (date !== null) {
    assertDate(date, "query date");
    days = days.filter((candidate) => candidate === date);
  }
  if (from !== null) {
    assertDate(from, "query from");
    days = days.filter((candidate) => candidate >= from);
  }
  if (to !== null) {
    assertDate(to, "query to");
    days = days.filter((candidate) => candidate <= to);
  }
  const wantedHost = host === null ? null : hostKey(host);
  const results = [];
  for (const day of days.sort()) {
    const manifestPath = join(root, day, "manifest.json");
    let list = [];
    if (existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
        if (Array.isArray(manifest?.entries)) list = manifest.entries;
      } catch {
        list = [];
      }
    }
    if (list.length === 0) list = scanDayFiles(root, day).map((info) => ({ file: info.file }));
    for (const item of list) {
      if (wantedHost !== null && String(item.host ?? "").trim().toLowerCase() !== wantedHost) continue;
      const entry = readArchiveEntry(root, { id: item.id, date: day, sha256: item.bodySha256, file: item.file });
      if (wantedHost !== null && hostKey(entry.host) !== wantedHost) continue;
      results.push({ ...entry, file: item.file, bytes: typeof item.bytes === "number" ? item.bytes : null });
    }
  }
  results.sort((a, b) => String(a.readAt).localeCompare(String(b.readAt)) || String(a.file).localeCompare(String(b.file)));
  return results;
}

/**
 * Delete day directories older than the retention window (90 days by default) and rebuild manifests.
 * Only direct dated directories under the archive root are removed.
 */
export function pruneArchive({ root = DEFAULT_ARCHIVE_ROOT, now = new Date(), retentionDays = RETENTION_DAYS } = {}) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1) throw new ChallengeArchiveError("challenge-archive: retentionDays must be a positive integer");
  const rootResolved = resolve(root);
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const removed = [];
  for (const date of listDateDirs(rootResolved)) {
    if (date >= cutoff) continue;
    const target = resolve(rootResolved, date);
    if (dirname(target) !== rootResolved || basename(target) !== date || !DATE_RE.test(basename(target))) {
      throw new ChallengeArchiveError(`challenge-archive: refusing to prune an unexpected path ${target}`);
    }
    rmSync(target, { recursive: true, force: true });
    removed.push(date);
  }
  rebuildManifest(rootResolved);
  return { removed, cutoff, retentionDays };
}

/** Offline audit of the committed archive: entries, hashes, dated directories and both manifests. */
export function auditChallengeArchive(root = DEFAULT_ARCHIVE_ROOT) {
  const problems = [];
  if (!existsSync(root)) {
    return { ok: false, problems: [`archive directory is missing at ${root}`], days: [], count: 0, bytes: 0 };
  }
  const dates = listDateDirs(root);
  const expectedDays = [];
  for (const date of dates) {
    const files = scanDayFiles(root, date);
    const expectedEntries = [];
    let dayBytes = 0;
    for (const info of files) {
      dayBytes += info.bytes;
      let entry = null;
      try {
        entry = JSON.parse(readFileSync(info.absolute, "utf8"));
      } catch (error) {
        problems.push(`${info.file}: not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      for (const problem of validateEntry(entry, { file: info.file, date })) problems.push(problem);
      if (entry && typeof entry === "object") {
        expectedEntries.push({
          id: entry.id,
          file: info.file,
          host: entry.host,
          path: entry.path,
          method: entry.method,
          status: entry.status,
          readAt: entry.readAt,
          bodySha256: entry.bodySha256,
          bodyBytes: entry.bodyBytes,
          bytes: info.bytes,
        });
      }
    }
    expectedEntries.sort((a, b) => String(a.readAt).localeCompare(String(b.readAt)) || String(a.file).localeCompare(String(b.file)));
    const oldest = expectedEntries[0] ?? null;
    const expectedDay = {
      date,
      count: expectedEntries.length,
      bytes: dayBytes,
      oldestId: oldest ? oldest.id : null,
      oldestFile: oldest ? oldest.file : null,
      oldestAt: oldest ? oldest.readAt : null,
    };
    expectedDays.push(expectedDay);

    const manifestPath = join(root, date, "manifest.json");
    if (!existsSync(manifestPath)) {
      problems.push(`${date}: daily manifest is missing`);
    } else {
      let dayManifest = null;
      try {
        dayManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      } catch (error) {
        problems.push(`${date}/manifest.json: not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
      }
      if (dayManifest) {
        if (dayManifest.schema !== MANIFEST_SCHEMA) problems.push(`${date}: manifest schema is ${String(dayManifest.schema)}`);
        if (dayManifest.date !== date) problems.push(`${date}: manifest date is ${String(dayManifest.date)}`);
        if (dayManifest.count !== expectedDay.count) problems.push(`${date}: manifest count ${dayManifest.count} != ${expectedDay.count} entries on disk`);
        if (dayManifest.bytes !== expectedDay.bytes) problems.push(`${date}: manifest bytes ${dayManifest.bytes} != ${expectedDay.bytes} bytes on disk`);
        if ((dayManifest.oldestAt ?? null) !== expectedDay.oldestAt) problems.push(`${date}: manifest oldestAt ${String(dayManifest.oldestAt)} != ${String(expectedDay.oldestAt)}`);
        if ((dayManifest.oldestEntry?.id ?? null) !== expectedDay.oldestId) {
          problems.push(`${date}: manifest oldestEntry ${String(dayManifest.oldestEntry?.id)} != ${String(expectedDay.oldestId)}`);
        }
        if (!Array.isArray(dayManifest.entries) || dayManifest.entries.length !== expectedEntries.length) {
          problems.push(`${date}: manifest entry list does not match the ${expectedEntries.length} entries on disk`);
        }
      }
    }
  }

  const topPath = join(root, "manifest.json");
  let top = null;
  if (!existsSync(topPath)) {
    problems.push("top-level manifest.json is missing");
  } else {
    try {
      top = JSON.parse(readFileSync(topPath, "utf8"));
    } catch (error) {
      problems.push(`manifest.json: not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (top) {
    if (top.schema !== MANIFEST_SCHEMA) problems.push(`manifest.json: schema is ${String(top.schema)}`);
    if (top.retentionDays !== RETENTION_DAYS) problems.push(`manifest.json: retentionDays is ${String(top.retentionDays)}, expected ${RETENTION_DAYS}`);
    if (!Array.isArray(top.days)) {
      problems.push("manifest.json: days is not a list");
    } else {
      const topDates = top.days.map((day) => day?.date);
      if (topDates.length !== expectedDays.length) problems.push(`manifest.json: ${topDates.length} day(s) listed, ${expectedDays.length} on disk`);
      for (const expected of expectedDays) {
        const day = top.days.find((candidate) => candidate?.date === expected.date);
        if (!day) {
          problems.push(`manifest.json: day ${expected.date} is missing`);
          continue;
        }
        if (day.count !== expected.count) problems.push(`manifest.json: ${expected.date} count ${day.count} != ${expected.count}`);
        if (day.bytes !== expected.bytes) problems.push(`manifest.json: ${expected.date} bytes ${day.bytes} != ${expected.bytes}`);
        if ((day.oldestAt ?? null) !== expected.oldestAt) problems.push(`manifest.json: ${expected.date} oldestAt ${String(day.oldestAt)} != ${String(expected.oldestAt)}`);
        if ((day.oldestEntry?.id ?? null) !== expected.oldestId) {
          problems.push(`manifest.json: ${expected.date} oldestEntry ${String(day.oldestEntry?.id)} != ${String(expected.oldestId)}`);
        }
      }
    }
    const totalCount = expectedDays.reduce((sum, day) => sum + day.count, 0);
    const totalBytes = expectedDays.reduce((sum, day) => sum + day.bytes, 0);
    if (top.totalCount !== totalCount) problems.push(`manifest.json: totalCount ${top.totalCount} != ${totalCount}`);
    if (top.totalBytes !== totalBytes) problems.push(`manifest.json: totalBytes ${top.totalBytes} != ${totalBytes}`);
  }

  return {
    ok: problems.length === 0,
    problems,
    days: expectedDays,
    count: expectedDays.reduce((sum, day) => sum + day.count, 0),
    bytes: expectedDays.reduce((sum, day) => sum + day.bytes, 0),
  };
}

/**
 * The archive rule a probe artefact must satisfy: a recorded 402 carries a `challengeArchive`
 * pointer with `id`, `file`, `date` and `sha256`. Throws naming the hosts if any 402 is bare.
 */
export function assertProbeChallengesArchived(records, { label = "probe" } = {}) {
  const missing = [];
  for (const [index, record] of (Array.isArray(records) ? records : []).entries()) {
    if (record?.status !== 402) continue;
    const pointer = record?.challengeArchive;
    const valid =
      pointer &&
      typeof pointer === "object" &&
      typeof pointer.id === "string" &&
      pointer.id !== "" &&
      typeof pointer.file === "string" &&
      pointer.file !== "" &&
      typeof pointer.date === "string" &&
      DATE_RE.test(pointer.date) &&
      typeof pointer.sha256 === "string" &&
      SHA_RE.test(pointer.sha256) &&
      (pointer.host === undefined || (typeof pointer.host === "string" && pointer.host !== ""));
    if (!valid) {
      const where = typeof record.host === "string" && record.host !== "" ? record.host : `record ${index}`;
      missing.push(where);
    }
  }
  if (missing.length > 0) {
    const shown = missing.slice(0, 8).join(", ");
    const more = missing.length > 8 ? ` and ${missing.length - 8} more` : "";
    throw new ChallengeArchiveError(
      `${label}: ${missing.length} probe(s) recorded a 402 without storing the challenge (${shown}${more}) — every 402 must be archived before the probe artefact is written`,
    );
  }
  return true;
}

/** Validate a probe artefact's archive pointers against the archive on disk. */
export function auditProbeArtefact(artefact, { label = "probe", root = DEFAULT_ARCHIVE_ROOT, required = null, requiredFromDate = null } = {}) {
  const problems = [];
  const records = Array.isArray(artefact) ? artefact : Array.isArray(artefact?.records) ? artefact.records : [];
  if (requiredFromDate !== null) assertDate(requiredFromDate, "requiredFromDate");
  const mustArchive = required === null ? true : required;
  for (const [index, record] of records.entries()) {
    const pointer = record?.challengeArchive;
    const where = typeof record?.host === "string" && record.host !== "" ? record.host : `${label} record ${index}`;
    const recordDate = typeof record?.readAt === "string" && DATE_RE.test(record.readAt.slice(0, 10)) ? record.readAt.slice(0, 10) : null;
    const datedRequirement = requiredFromDate !== null && (recordDate === null || recordDate >= requiredFromDate);
    if (record?.status === 402 && (mustArchive || datedRequirement) && !pointer) {
      problems.push(`${label}: ${where} recorded a 402 without storing its challenge`);
    }
    if (!pointer) continue;
    if (record?.status !== 402) {
      problems.push(`${label}: ${where} carries an archive pointer but its status is ${String(record?.status)}, not 402`);
      continue;
    }
    if (typeof pointer.id !== "string" || typeof pointer.file !== "string" || typeof pointer.date !== "string" || typeof pointer.sha256 !== "string") {
      problems.push(`${label}: ${where} has an incomplete challengeArchive pointer`);
      continue;
    }
    try {
      const entry = readArchiveEntry(root, pointer, { file: pointer.file });
      if (entry.status !== 402) problems.push(`${label}: ${where} archive entry is not a 402 challenge`);
      if (typeof record.host === "string" && hostKey(entry.host) !== hostKey(record.host)) {
        problems.push(`${label}: ${where} archive entry host ${entry.host} does not match the probe host`);
      }
      if (typeof record.readAt === "string" && DATE_RE.test(record.readAt.slice(0, 10)) && entry.date !== record.readAt.slice(0, 10)) {
        problems.push(`${label}: ${where} archive entry date ${entry.date} does not match the probe readAt date`);
      }
      if (typeof record.method === "string" && entry.method !== record.method.toUpperCase()) {
        problems.push(`${label}: ${where} archive entry method ${entry.method} does not match ${record.method}`);
      }
      if (typeof record.url === "string" && entry.url !== record.url) {
        problems.push(`${label}: ${where} archive entry url ${entry.url} does not match the probe url`);
      }
      if (typeof record.path === "string" && entry.path !== record.path) {
        problems.push(`${label}: ${where} archive entry path ${entry.path} does not match the probe path`);
      }
    } catch (error) {
      problems.push(`${label}: ${where} — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

export { assertDate as assertArchiveDate };
