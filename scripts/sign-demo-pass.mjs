#!/usr/bin/env node
/**
 * Re-sign the demo `.pkpass` from the freshly rendered pass assets.
 *
 * The demo pass is a real Apple-signed artefact, not a placeholder: the pass face, icon, logo and strip inside it are
 * rasterised from `scripts/lib/pass-face.mjs`, so when the mark changes the archive must change too. This script rebuilds
 * the ZIP from the **existing** `pass.json` (its content is a product decision, not a brand one) and the **new** PNGs,
 * re-computes the SHA-1 manifest and signs it with the Pass Type ID certificate.
 *
 * The certificate password is read in-process from the file beside the `.p12`; it is never printed and never passed
 * through the environment of a child process. Both files are required to be mode 600.
 *
 *   node scripts/sign-demo-pass.mjs
 *
 * Exit 0 re-signed and self-verified · 2 the demo pass, certificate or password is missing/unreadable · 3 signing failed.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createZip, listZip, loadSigningIdentity, readZipEntry, shortCode, signManifest } from "../packages/pass/dist/index.js";

const DEMO = "apps/vouchguard/public/demo/vouch-demo.pkpass";
const PASS_DIR = "apps/console/public/pass";
const SECRETS = "/work/.secrets/apple-pass";
const CERT = process.env.APPLE_PASS_CERT ?? join(SECRETS, "pass.p12");
const PASSWORD_FILE = join(SECRETS, "pass.p12.password");

function fail(code, message) {
  console.error(`pass-sign: ${message}`);
  process.exit(code);
}

if (!existsSync(DEMO)) fail(2, `${DEMO} is missing — there is no pass.json to re-sign; restore it from git`);
if (!existsSync(CERT)) fail(2, `the .p12 is missing at ${CERT} (APPLE_PASS_CERT may name another path)`);
if (!existsSync(PASSWORD_FILE)) fail(2, `the password file is missing at ${PASSWORD_FILE}`);

/** Both are credentials; a world-readable copy is a leak, so refuse rather than quietly signing with it. */
for (const [label, path] of [
  ["certificate", CERT],
  ["password file", PASSWORD_FILE],
]) {
  const mode = statSync(path).mode & 0o777;
  if (mode !== 0o600) fail(2, `the ${label} ${path} is mode ${mode.toString(8)}, expected 600 — fix the mode, do not sign`);
}

const existing = readFileSync(DEMO);
let passJson;
try {
  passJson = readZipEntry(existing, "pass.json");
} catch {
  fail(2, `${DEMO} has no readable pass.json — restore the archive or rebuild it from a mandate`);
}

/**
 * The demo mandate lives **only inside the archive**, so its face is rebuilt here (#1521).
 *
 * The accepted vault face is released from `packages/pass/src/apple.ts` for freshly built passes; the demo
 * archive has no signed mandate object, so this script writes the same field map from the values the archive
 * already carried, keeps the real Pass Type ID identity, and re-signs with the certificate. It never uses the
 * preview's placeholder `pass.app.vouchguard.vault` / `TEAMID0000`.
 */
function vaultBackFields({ includePrincipal }) {
  return [
    ...(includePrincipal ? [{ key: "acting_for", label: "PRINCIPAL", value: "Northwind Ltd" }] : []),
    { key: "payees", label: "PAYEES", value: "not listed" },
    {
      key: "about",
      label: "WHAT THIS IS",
      value: "A VouchGuard spending pass issued under a signed mandate. This is a snapshot; the verify link is the live check. It records what an agent was authorised to spend; it is not money and it cannot tap to pay.",
    },
    { key: "verify", label: "VERIFY & MANAGE", value: "https://paystage.xyz/m/vch_DemoPass2026Vouch0000" },
    {
      key: "scope",
      label: "CAN BUY / CANNOT",
      value: "Can buy: research data and API access. Cannot: subscriptions, refunds or transfers.",
    },
    {
      key: "chain",
      label: "WHO IS ACCOUNTABLE",
      value: "Northwind Ltd authorises the agent; PayStage issues the pass and signs the mandate; the mandate names the caps.",
    },
    {
      key: "instructions",
      label: "HOW TO CHECK IT",
      value: "Merchants: scan the code or open the verify link before charging. Owner: open the link and press Manage to change or revoke.",
    },
    { key: "mandate", label: "MANDATE ID", value: "vch_DemoPass2026Vouch0000" },
    { key: "limits", label: "LIMITS", value: "$2.00 per purchase; $20.00 per 24h; expires 26 Dec 2026" },
    {
      key: "liveness-plan",
      label: "WHAT IS COMING",
      value: "A live pass: this face would update within a minute of a spend or a revocation. Until then the verification link is the live view.",
    },
    {
      key: "liveness",
      label: "THIS PASS DOES NOT UPDATE",
      value: "It is a signed snapshot from the moment it was issued; a phone cannot be told it changed. Revocation happens on the server, so this pass can read \"active\" after the mandate was revoked. The VERIFY link is the live answer — check it, not this pass.",
    },
    {
      key: "revocation",
      label: "REVOCATION",
      value: "Revocation is instant server-side. This pass is a reminder; the verification link is authoritative. A revoked or expired mandate invalidates it.",
    },
    { key: "issuedby", label: "ISSUED BY", value: "VouchGuard, vouched by PayStage" },
  ];
}

function vaultPassJson(carried) {
  const value = (key, fallback) => carried.find((f) => f.key === key)?.value ?? fallback;
  const serial = "vch_DemoPass2026Vouch0000";
  const limit = value("limit", "$2.00");
  const windowAmount = value("dailycap", "$20.00");
  const principal = value("actingfor", value("principal", "Northwind Ltd"));
  const expires = value("expires", "26 Dec 2026").replace(/ · .*$/, "");
  return {
    formatVersion: 1,
    passTypeIdentifier: "pass.xyz.paystage.vouch",
    serialNumber: serial,
    teamIdentifier: "ZRQ9JYR5S2",
    organizationName: "VouchGuard",
    description: "VouchGuard spending pass",
    foregroundColor: "rgb(246, 238, 222)",
    backgroundColor: "rgb(8, 10, 14)",
    labelColor: "rgb(201, 169, 110)",
    posterGeneric: {
      headerFields: [{ key: "agent", label: "AGENT", value: "GROK BOT" }],
      primaryFields: [
        { key: "remaining", label: "DAILY CEILING (SNAPSHOT)", value: windowAmount },
        { key: "per_payment", label: "PER PURCHASE", value: limit },
      ],
      footerFields: [
        { key: "expires", label: "EXPIRES", value: expires },
        { key: "status", label: "STATUS", value: "SNAPSHOT" },
      ],
      backFields: vaultBackFields({ includePrincipal: true }),
    },
    storeCard: {
      headerFields: [{ key: "agent", label: "AGENT", value: "GROK BOT" }],
      primaryFields: [{ key: "remaining", label: "DAILY CEILING (SNAPSHOT)", value: windowAmount }],
      secondaryFields: [
        { key: "per_payment", label: "PER PURCHASE", value: limit },
        { key: "status", label: "STATUS", value: "SNAPSHOT" },
        { key: "expires", label: "EXPIRES", value: expires },
      ],
      auxiliaryFields: [{ key: "acting_for", label: "PRINCIPAL", value: principal }],
      backFields: vaultBackFields({ includePrincipal: false }),
    },
    barcodes: [
      {
        format: "PKBarcodeFormatQR",
        message: `https://paystage.xyz/m/${serial}`,
        messageEncoding: "iso-8859-1",
        altText: serial,
      },
    ],
  };
}

try {
  const parsed = JSON.parse(passJson.toString("utf8"));
  const block = parsed.generic ?? parsed.posterGeneric ?? parsed.storeCard ?? {};
  const carried = [
    ...(block.headerFields ?? []),
    ...(block.primaryFields ?? []),
    ...(block.secondaryFields ?? []),
    ...(block.auxiliaryFields ?? []),
  ];
  const next = vaultPassJson(carried);
  next.passTypeIdentifier = parsed.passTypeIdentifier ?? next.passTypeIdentifier;
  next.teamIdentifier = parsed.teamIdentifier ?? next.teamIdentifier;
  next.serialNumber = parsed.serialNumber ?? next.serialNumber;
  passJson = Buffer.from(`${JSON.stringify(next, null, 2)}\n`, "utf8");
} catch (error) {
  fail(2, `the archive's pass.json is not valid JSON — ${error instanceof Error ? error.message : String(error)}`);
}

const ASSET_NAMES = [
  "icon.png",
  "icon@2x.png",
  "icon@3x.png",
  "logo.png",
  "logo@2x.png",
  "strip.png",
  "strip@2x.png",
  "background.png",
  "background@2x.png",
  "background@3x.png",
];
const assets = Object.fromEntries(ASSET_NAMES.map((name) => [name, readFileSync(join(PASS_DIR, name))]));
for (const [name, bytes] of Object.entries(assets)) {
  if (bytes.length === 0) fail(2, `${PASS_DIR}/${name} is 0 bytes — render the pass assets first`);
}

/** The exact archive shape `buildApplePass()` writes: pass.json, every asset, manifest, signature. */
const archiveFiles = [["pass.json", passJson], ...ASSET_NAMES.map((name) => [name, assets[name]])];
const files = Object.fromEntries(archiveFiles.map(([name, bytes]) => [name, createHash("sha1").update(bytes).digest("hex")]));
const manifest = Buffer.from(`${JSON.stringify(files, null, 2)}\n`, "utf8");

// Read the password only into memory; never log it, never put it in a child process environment.
const password = readFileSync(PASSWORD_FILE, "utf8").replace(/\r?\n$/, "");
let signature;
try {
  const identity = await loadSigningIdentity({ certificatePath: CERT, certificatePassword: password });
  signature = await signManifest(manifest, identity, { signingTime: new Date() });
} catch (error) {
  fail(3, `signing failed — ${error instanceof Error ? error.message : String(error)}`);
}

const archive = createZip([
  ...archiveFiles.map(([name, data]) => ({ name, data })),
  { name: "manifest.json", data: manifest },
  { name: "signature", data: signature },
]);
writeFileSync(DEMO, archive);

/** Self-check: the archive reopens, every manifest SHA-1 matches the stored file, and the signature verifies. */
const names = listZip(archive).map((entry) => entry.name);
const expectedOrder = [...archiveFiles.map(([name]) => name), "manifest.json", "signature"];
if (names.join(",") !== expectedOrder.join(",")) {
  fail(3, `the archive has ${names.join(", ")}, expected ${expectedOrder.join(", ")}`);
}
for (const [name, expected] of Object.entries(files)) {
  const actual = createHash("sha1").update(readZipEntry(archive, name)).digest("hex");
  if (actual !== expected) fail(3, `${name}: SHA-1 ${actual.slice(0, 12)} does not match the manifest ${expected.slice(0, 12)}`);
}

/**
 * Verify the detached PKCS#7 against the manifest with OpenSSL, when it is available. `-noverify` means "do not build a
 * chain to Apple's root" — that can only be settled by a phone, and the brand check says so. This proves the bytes that
 * were signed are the bytes in the archive.
 */
const dir = mkdtempSync(join(tmpdir(), "paystage-pass-sign-"));
try {
  const sigPath = join(dir, "signature.der");
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(sigPath, signature);
  writeFileSync(manifestPath, manifest);
  try {
    execFileSync("openssl", ["cms", "-verify", "-inform", "DER", "-in", sigPath, "-content", manifestPath, "-binary", "-noverify", "-out", "/dev/null"], {
      stdio: "pipe",
    });
  } catch (error) {
    fail(3, `OpenSSL could not verify the detached signature — ${String(error.stderr ?? error.message).split("\n")[0]}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`pass-sign: re-signed ${DEMO} — ${files ? Object.keys(files).length : 0} manifest file(s), signature ${signature.length} bytes, PKCS#7 verified (no Apple root chain offline)`);
console.log(`pass-sign: sha256 ${createHash("sha256").update(archive).digest("hex")}`);
