import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  PACK_EMBEDDED_NAMES,
  PACK_ENTRIES,
  PACK_VERSION_DATE,
  buildBrandPack,
  readStoreZip,
} from "../../../scripts/lib/brand-pack.mjs";

const REPO_BRAND = JSON.parse(readFileSync(new URL("../../../brand/brand.json", import.meta.url), "utf8"));
const FILES = Object.fromEntries(
  PACK_EMBEDDED_NAMES.map((name) => [name, readFileSync(new URL(`../../../brand/${name}`, import.meta.url))]),
);

const pack = (brand = REPO_BRAND) => buildBrandPack({ brand, files: FILES });
const decode = (zip, name) => new TextDecoder().decode(readStoreZip(zip).get(name));

test("the pack's brand/brand.json is the repository's, name and all", () => {
  const zipped = JSON.parse(decode(pack(), "brand/brand.json"));
  assert.deepEqual(zipped, REPO_BRAND);
  assert.equal(zipped.name, REPO_BRAND.name);
});

test("a different brand is what the pack says — the builder has no hidden default", () => {
  const other = { ...REPO_BRAND, name: "Northwind", wordmark: "Northwind" };
  const zipped = JSON.parse(decode(buildBrandPack({ brand: other, files: FILES }), "brand/brand.json"));
  assert.equal(zipped.name, "Northwind");
  assert.equal(zipped.wordmark, "Northwind");
});

test("the zip's VERSION and README carry the same spec date", () => {
  const zip = pack();
  const entries = readStoreZip(zip);
  assert.equal(new TextDecoder().decode(entries.get("VERSION")).trim(), PACK_VERSION_DATE);
  assert.match(new TextDecoder().decode(entries.get("README.txt")), new RegExp(`Version — ${PACK_VERSION_DATE}`));
});

test("the archive is reproducible: two builds are byte-identical", () => {
  assert.deepEqual(pack(), pack());
});

test("every catalogue entry is present, and nothing else is", () => {
  const entries = readStoreZip(pack());
  assert.deepEqual([...entries.keys()], PACK_ENTRIES.map((item) => item.name));
  for (const name of ["README.txt", "VERSION", "LICENCE", "LICENCE-LUCIDE", "brand/brand.json", "brand.schema.json"]) {
    assert.ok(entries.has(name), `${name} is missing from the zip`);
  }
});

test("the new icon, avatar, wordmark and print files are in the pack", () => {
  const entries = readStoreZip(pack());
  for (const name of [
    "svg/favicon.svg",
    "svg/wordmark.svg",
    "favicon.ico",
    "png/favicon-16.png",
    "png/favicon-32.png",
    "png/favicon-48.png",
    "png/favicon-180.png",
    "png/favicon-512.png",
    "png/avatar-512.png",
    "png/avatar-128.png",
    "png/og-1200x630.png",
    "png/og-1200x1200.png",
    "pdf/mark-mono.pdf",
  ]) {
    assert.ok(entries.has(name), `${name} is missing from the zip`);
  }
});

test("the embedded bytes are PNG/ICO/PDF where their names say so", () => {
  const entries = readStoreZip(pack());
  for (const item of PACK_ENTRIES.filter((entry) => entry.format === "png")) {
    const data = entries.get(item.name);
    assert.ok(data && data.length > 8, `${item.name} is missing`);
    assert.deepEqual([...data.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], `${item.name} is not a PNG`);
  }
  const ico = entries.get("favicon.ico");
  assert.equal(new DataView(ico.buffer, ico.byteOffset).getUint16(2, true), 1);
  assert.equal(new TextDecoder().decode(entries.get("pdf/mark-mono.pdf")).slice(0, 8), "%PDF-1.4");
});
