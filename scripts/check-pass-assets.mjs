#!/usr/bin/env node
/**
 * Are the committed pass assets the sizes Apple will accept, and are they generated from the master?
 *
 *   node scripts/check-pass-assets.mjs
 *
 * Exit 0 every asset exists at its documented size and carries its vault-face invariants · 1 a size, colour,
 * field or archive check failed · 2 sharp or the asset directory is unreadable.
 *
 * The vault pass face (#1521): background 375×520 / 750×1040 / 1125×1560, wordmark-free logo 160×50 / 320×100,
 * flat #080A0E strip 375×123 / 750×246, icons 29/58/87; both Apple style keys; vault colours; no placeholder identity.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { MARK_COLOURS } from "./lib/mark.mjs";

const DIR = resolve(process.argv[2] ?? "apps/console/public/pass");

export const EXPECTED = [
  ["pass-face@2x.png", 750, 1035],
  ["background.png", 375, 520],
  ["background@2x.png", 750, 1040],
  ["background@3x.png", 1125, 1560],
  ["strip.png", 375, 123],
  ["strip@2x.png", 750, 246],
  ["logo.png", 160, 50],
  ["logo@2x.png", 320, 100],
  ["icon.png", 29, 29],
  ["icon@2x.png", 58, 58],
  ["icon@3x.png", 87, 87],
];

/** The accepted vault face palette (#1521). */
export const VAULT = {
  body: "#080a0e",
  foreground: "#f6eede",
  label: "#c9a96e",
  mark: "#c8d0d8",
};

if (!existsSync(DIR)) {
  console.error(`pass-assets: no asset directory at ${DIR} — run node scripts/render-pass-assets.mjs`);
  process.exit(2);
}

let sharp;
try {
  sharp = (await import("sharp")).default;
} catch {
  console.error("pass-assets: sharp is not installed — run `npm install`");
  process.exit(2);
}

const present = new Set(readdirSync(DIR));
const problems = [];
for (const [file, width, height] of EXPECTED) {
  if (!present.has(file)) {
    problems.push(`${file} is missing — the pass would be rejected with no field named`);
    continue;
  }
  const meta = await sharp(join(DIR, file)).metadata();
  if (meta.width !== width || meta.height !== height) {
    problems.push(`${file} is ${meta.width}x${meta.height}, Apple wants ${width}x${height}`);
  }
}
if (!present.has("pass-face.svg")) {
  problems.push("pass-face.svg is missing — the lander must inline the same source that was rasterised");
}

/** Pixel helpers: raw RGBA for colour invariants. */
async function pixelsOf(file) {
  const { data, info } = await sharp(join(DIR, file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, info };
}
function dominantColour({ data, info }) {
  const counts = new Map();
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] < 128) continue;
    const hex = `#${[data[i], data[i + 1], data[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * The strip is a flat #080A0E field. A phone screenshot once showed a strip image whose band was 375×144 and
 * carried art that collided with the primary field; the accepted vault face is flat and 375×123/750×246.
 */
for (const file of ["strip.png", "strip@2x.png"]) {
  if (!present.has(file)) continue;
  const { data, info } = await pixelsOf(file);
  let off = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i] !== 8 || data[i + 1] !== 10 || data[i + 2] !== 14 || data[i + 3] !== 255) off += 1;
  }
  if (off > 0) problems.push(`${file} is not the flat vault body #080A0E (${off} pixel(s) differ)`);
}

/**
 * The wordmark-free logo: the mark alone in the vault mark colour on transparent. A wordmark or a filled
 * block is the defect the preview rejected; the mark colour is exact, the coverage is low, and the box
 * corners are transparent.
 */
for (const file of ["logo.png", "logo@2x.png"]) {
  if (!present.has(file)) continue;
  const raw = await pixelsOf(file);
  const dominant = dominantColour(raw);
  if (dominant !== VAULT.mark) {
    problems.push(`${file} is drawn in ${dominant}, the vault mark is ${VAULT.mark} (wordmark-free mark only)`);
  }
  const { data, info } = raw;
  let opaque = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i + 3] > 128) opaque += 1;
  const coverage = opaque / (info.width * info.height);
  if (coverage > 0.35) {
    problems.push(`${file} covers ${(coverage * 100).toFixed(0)}% of its canvas — that is a filled block or a wordmark, not the mark on transparent`);
  }
  if (data[3] !== 0) problems.push(`${file} has an opaque corner — the logo must sit on transparent`);
}

/** The background carries the obsidian body, not the retired white/teal face. */
for (const file of ["background.png", "background@2x.png", "background@3x.png"]) {
  if (!present.has(file)) continue;
  const dominant = dominantColour(await pixelsOf(file));
  if (dominant !== VAULT.body) {
    problems.push(`${file} is predominantly ${dominant}, the vault body is ${VAULT.body}`);
  }
}

/** The icon tile carries the obsidian body and the vault mark print. */
for (const file of ["icon.png", "icon@2x.png", "icon@3x.png"]) {
  if (!present.has(file)) continue;
  const { data, info } = await pixelsOf(file);
  const counts = new Map();
  let body = 0;
  let mark = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] < 128) continue;
    const hex = `#${[data[i], data[i + 1], data[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (r <= 16 && g <= 20 && b <= 28) body += 1;
    if (Math.abs(r - 200) <= 22 && Math.abs(g - 208) <= 22 && Math.abs(b - 216) <= 22) mark += 1;
  }
  if (body === 0) problems.push(`${file} has no vault body pixels (${VAULT.body})`);
  if (mark === 0) problems.push(`${file} has no vault mark pixels (${VAULT.mark})`);
  const dominant = dominantColour({ data, info });
  if (dominant !== VAULT.body) problems.push(`${file} dominant colour is ${dominant}, expected ${VAULT.body}`);
}

/**
 * The poster marks the `/m/:serial` page renders. They stay the light-page ticket mark (unchanged); the print
 * is the state, the body is one colour across all three.
 */
const posterMarks = ["mark-active.svg", "mark-revoked.svg", "mark-expired.svg"];
const posterBody = new Map();
for (const file of posterMarks) {
  if (!present.has(file)) {
    problems.push(`${file} is missing — the /m page would draw a different mark from the pass`);
    continue;
  }
  const text = readFileSync(join(DIR, file), "utf8");
  if (!text.includes('data-body="1"')) problems.push(`${file} has no ticket body — this is not the mark`);
  if (!text.includes('data-print-set="lucide/fingerprint-pattern"')) {
    problems.push(`${file} does not carry the Lucide fingerprint-pattern print`);
  }
  const paths = [...text.matchAll(/<path\b[^>]*data-print="1"/g)].length;
  if (paths !== 9) problems.push(`${file} has ${paths} print paths, Lucide has 9`);
  const body = text.match(/data-body="1"[^>]*fill="([^"]+)"/)?.[1] ?? text.match(/fill="([^"]+)"[^>]*data-body="1"/)?.[1];
  if (body) posterBody.set(file, body.toLowerCase());
  const print = text.match(/<g\b[^>]*data-print-set="[^"]*"[^>]*stroke="([^"]+)"/)?.[1];
  const expected = (file.includes("revoked")
    ? MARK_COLOURS.printOnPaper.revoked
    : file.includes("expired")
      ? MARK_COLOURS.printOnPaper.expired
      : MARK_COLOURS.printOnPaper.active
  ).toLowerCase();
  if (print && print.toLowerCase() !== expected) {
    problems.push(`${file} prints in ${print}, expected ${expected} — the state lives in the print`);
  }
}
if (new Set(posterBody.values()).size > 1) {
  problems.push("the three poster marks do not share one body colour — the ticket must not become the state");
}

/** The demo archive must match the same vault face. */
const ARCHIVE = "apps/vouchguard/public/demo/vouch-demo.pkpass";
const VAULT_COLOURS = {
  backgroundColor: "rgb(8, 10, 14)",
  foregroundColor: "rgb(246, 238, 222)",
  labelColor: "rgb(201, 169, 110)",
};
if (!existsSync(ARCHIVE)) {
  problems.push(`${ARCHIVE} is missing — the demo pass is a published artefact`);
} else {
  try {
    if (!existsSync(new URL("../packages/pass/dist/index.js", import.meta.url))) {
      console.log("pass-assets: archive checks skipped — packages/pass/dist is not built in this checkout");
    } else {
      const { listZip, readZipEntry, shortCode } = await import("../packages/pass/dist/index.js");
      const bytes = readFileSync(ARCHIVE);
      const json = JSON.parse(readZipEntry(bytes, "pass.json").toString("utf8"));
      const names = listZip(bytes).map((entry) => entry.name);
      for (const key of ["posterGeneric", "storeCard"]) {
        if (!json[key]) problems.push(`${ARCHIVE}: pass.json has no ${key} style — the fallback must ship with the poster`);
      }
      if (json.logoText !== undefined) problems.push(`${ARCHIVE}: logoText must be absent (wordmark-free face)`);
      for (const [key, want] of Object.entries(VAULT_COLOURS)) {
        if (json[key] !== want) problems.push(`${ARCHIVE}: ${key} is ${json[key] ?? "absent"}, the vault face is ${want}`);
      }
      if (json.passTypeIdentifier === "pass.app.vouchguard.vault" || json.teamIdentifier === "TEAMID0000") {
        problems.push(`${ARCHIVE}: still carries the preview placeholder identity — a signed pass must use its real certificate`);
      }
      const poster = json.posterGeneric ?? {};
      const posterHeader = (poster.headerFields ?? []).map((f) => f.label);
      const posterPrimary = (poster.primaryFields ?? []).map((f) => f.label);
      const posterFooter = (poster.footerFields ?? []).map((f) => f.label);
      const posterBack = (poster.backFields ?? []).map((f) => f.label);
      if (!posterHeader.includes("AGENT")) problems.push(`${ARCHIVE}: posterGeneric header misses AGENT`);
      for (const label of ["DAILY CEILING (SNAPSHOT)", "PER PURCHASE"]) {
        if (!posterPrimary.includes(label)) problems.push(`${ARCHIVE}: posterGeneric primary misses ${label}`);
      }
      for (const label of ["EXPIRES", "STATUS"]) {
        if (!posterFooter.includes(label)) problems.push(`${ARCHIVE}: posterGeneric footer misses ${label}`);
      }
      for (const label of ["PRINCIPAL", "PAYEES", "WHAT THIS IS", "VERIFY & MANAGE", "LIMITS", "REVOCATION"]) {
        if (!posterBack.includes(label)) problems.push(`${ARCHIVE}: posterGeneric back misses ${label}`);
      }
      const card = json.storeCard ?? {};
      const cardHeader = (card.headerFields ?? []).map((f) => f.label);
      const cardPrimary = (card.primaryFields ?? []).map((f) => f.label);
      const cardSecondary = (card.secondaryFields ?? []).map((f) => f.label);
      const cardAux = (card.auxiliaryFields ?? []).map((f) => f.label);
      const cardBack = (card.backFields ?? []).map((f) => f.label);
      if (!cardHeader.includes("AGENT")) problems.push(`${ARCHIVE}: storeCard header misses AGENT`);
      if (cardPrimary.length !== 1 || cardPrimary[0] !== "DAILY CEILING (SNAPSHOT)") {
        problems.push(`${ARCHIVE}: storeCard primary must be the daily ceiling`);
      }
      if (JSON.stringify(cardSecondary) !== JSON.stringify(["PER PURCHASE", "STATUS", "EXPIRES"])) {
        problems.push(`${ARCHIVE}: storeCard secondary is ${JSON.stringify(cardSecondary)}, expected PER PURCHASE, STATUS, EXPIRES`);
      }
      if (JSON.stringify(cardAux) !== JSON.stringify(["PRINCIPAL"])) {
        problems.push(`${ARCHIVE}: storeCard auxiliary is ${JSON.stringify(cardAux)}, expected PRINCIPAL`);
      }
      for (const label of ["PAYEES", "WHAT THIS IS", "VERIFY & MANAGE"]) {
        if (!cardBack.includes(label)) problems.push(`${ARCHIVE}: storeCard back misses ${label}`);
      }
      if (cardAux.length + cardSecondary.length + cardPrimary.length > 5) {
        problems.push(`${ARCHIVE}: storeCard has more than the accepted five non-header fields`);
      }
      const barcode = json.barcodes?.[0] ?? {};
      if (!String(barcode.message ?? "").startsWith("https://paystage.xyz/m/")) {
        problems.push(`${ARCHIVE}: QR message is not https://paystage.xyz/m/<serial>`);
      }
      if (barcode.altText !== json.serialNumber) problems.push(`${ARCHIVE}: QR altText is not the serial`);
      for (const [name, width, height] of EXPECTED.filter(([file]) => file !== "pass-face@2x.png")) {
        if (!names.includes(name)) { problems.push(`${ARCHIVE}: archive misses ${name}`); continue; }
        const entry = readZipEntry(bytes, name);
        const meta = await sharp(entry).metadata();
        if (meta.width !== width || meta.height !== height) problems.push(`${ARCHIVE}: ${name} is ${meta.width}x${meta.height}, expected ${width}x${height}`);
      }
      const svgPath = join(DIR, "pass-face.svg");
      if (existsSync(svgPath)) {
        const artShort = /paystage\.xyz\/m\/([A-Z0-9]+)/.exec(readFileSync(svgPath, "utf8"))?.[1] ?? null;
        const wantShort = shortCode(json.serialNumber ?? "").replace(/^vch-/, "");
        if (!artShort) problems.push(`${svgPath}: no verify short code drawn on the face`);
        else if (artShort !== wantShort) {
          problems.push(`the drawn face verifies ${artShort} but the signed pass serial gives ${wantShort} — render from the archive's serial, do not type a code`);
        }
      }
    }
  } catch (error) {
    problems.push(`${ARCHIVE}: cannot read pass.json — ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (problems.length > 0) {
  console.error(`pass-assets: ${problems.length} problem(s)`);
  for (const p of problems) console.error(`  ${p}`);
  console.error("  fix: node scripts/render-pass-assets.mjs");
  process.exit(1);
}

console.log(`pass-assets: ${EXPECTED.length} vault asset(s) at Apple's sizes, plus the source SVG, in ${DIR}`);
