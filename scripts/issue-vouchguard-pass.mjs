#!/usr/bin/env node
/**
 * Issue one real VouchGuard pass from a signed mandate (#937), or revoke it.
 *
 * Why a script and not a dashboard click: the mandate is signed by the issuer key, and the key
 * lives outside the app. The dashboard records a pass it was handed; the issuance pipeline is
 * sign -> mint -> build -> record. This script is that pipeline, and it refuses loudly if any
 * step is missing rather than recording a row whose card was never built.
 *
 *   node scripts/issue-vouchguard-pass.mjs --owner <uuid> --issue
 *   node scripts/issue-vouchguard-pass.mjs --revoke <vch_...>
 *   node scripts/issue-vouchguard-pass.mjs --check <vch_...>
 *
 * Environment (never printed): `RECEIPT_SIGNING_KEY_PKCS8` or
 * `RECEIPT_SIGNING_KEYS_RETIRED`, `MANDATE_MINT_TOKEN`, `MANDATE_TENANT_ID`,
 * `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. The certificate is read from the path below and
 * its password from the file beside it, exactly as `scripts/sign-demo-pass.mjs` does.
 *
 * Exit 0 done · 2 a required input/credential is missing · 3 a step failed.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { issue, revoke } from "@paystage/mandate";
import { APPLE_WWDR_G4_PEM, buildApplePass, buildStoredApplePass, listZip, readZipEntry } from "@paystage/pass";
import { OPERATOR_ENVELOPE } from "../apps/vouchguard/src/lib/operator-envelope.ts";

const ROOT = new URL("..", import.meta.url).pathname;
const ARTEFACTS = join(ROOT, "artefacts");
const SECRETS = "/work/.secrets/apple-pass";
const CERT = process.env.APPLE_PASS_CERT ?? join(SECRETS, "vouchguard-pass.p12");
const PASSWORD_FILE = process.env.APPLE_PASS_PASSWORD_FILE ?? join(SECRETS, "vouchguard-pass.p12.password");
const API = (process.env.MANDATE_API_URL ?? "https://api.paystage.xyz").replace(/\/+$/, "");
const VERIFY_BASE = "https://paystage.xyz/m/";
const LEDGER = join(ROOT, "docs/state/dogfooding.jsonl");

function fail(code, message) {
  console.error(`issue-vouchguard-pass: ${message}`);
  process.exit(code);
}

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
function flag(name) {
  return process.argv.includes(`--${name}`);
}

function requireEnv(name) {
  const value = process.env[name];
  if (typeof value !== "string" || value.trim() === "") fail(2, `${name} is not in the environment`);
  return value;
}

/**
 * The signing key the deployed mint route will verify against: the active key if this process has
 * one, otherwise the first retired `kid:pkcs8` pair. The kid is printed; the key never is.
 */
function signingKey() {
  if (process.env.RECEIPT_SIGNING_KEY_PKCS8) {
    return {
      kid: process.env.RECEIPT_SIGNING_KEY_ID ?? "paystage-receipt-v1",
      pkcs8: process.env.RECEIPT_SIGNING_KEY_PKCS8,
    };
  }
  const retired = process.env.RECEIPT_SIGNING_KEYS_RETIRED;
  if (typeof retired !== "string" || retired.trim() === "") {
    fail(2, "RECEIPT_SIGNING_KEY_PKCS8 or RECEIPT_SIGNING_KEYS_RETIRED must be in the environment");
  }
  for (const entry of retired.split(",")) {
    const separator = entry.indexOf(":");
    if (separator <= 0) continue;
    const kid = entry.slice(0, separator).trim();
    const pkcs8 = entry.slice(separator + 1).trim();
    if (kid && pkcs8) return { kid, pkcs8 };
  }
  fail(2, "RECEIPT_SIGNING_KEYS_RETIRED has no `kid:pkcs8` pair");
}

function supabase() {
  return {
    url: requireEnv("SUPABASE_URL").replace(/\/+$/, ""),
    key: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  };
}

async function rest(path, init = {}) {
  const { url, key } = supabase();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  const text = await response.text();
  let body;
  try {
    body = text === "" ? null : JSON.parse(text);
  } catch {
    body = text;
  }
  if (!response.ok) {
    const detail = body && typeof body === "object" ? `${body.code ?? ""} ${body.message ?? ""}`.trim() : String(body).slice(0, 300);
    fail(3, `the store answered ${response.status}${detail ? ` · ${detail}` : ""}`);
  }
  return body;
}

/** The signed mandate a row records, with its original signature. */
async function storedMandate(serial) {
  const rows = await rest(`mandates?serial=eq.${encodeURIComponent(serial)}&select=envelope,state&limit=1`);
  if (!Array.isArray(rows) || rows.length === 0) fail(3, `no mandate row for ${serial}`);
  if (rows[0].state !== "active") fail(3, `mandate ${serial} is ${rows[0].state}, not active`);
  return rows[0].envelope;
}

/** The operator account's salted email hash, copied from its own existing row. Never an address. */
async function ownerEmailHash(ownerId) {
  const rows = await rest(
    `vouchguard_passes?owner_id=eq.${encodeURIComponent(ownerId)}&select=owner_email_hash&limit=1`,
  );
  if (!Array.isArray(rows) || rows.length === 0 || typeof rows[0].owner_email_hash !== "string") {
    fail(2, `owner ${ownerId} has no existing vouchguard_passes row to copy the salted email hash from`);
  }
  return rows[0].owner_email_hash;
}

function passRecordFromMandate(mandate) {
  return {
    serial: mandate.serial,
    principal: mandate.principal,
    agent: mandate.agent,
    perPayment: mandate.scope.per_payment,
    windowAmount: mandate.scope.window_amount,
    windowSeconds: mandate.scope.window_seconds,
    payees: mandate.scope.allowed_payees ?? [],
    allowedNetworks: [...OPERATOR_ENVELOPE.allowedNetworks],
    issuedAt: mandate.issued_at,
    expiresAt: mandate.expires_at,
    fundedFrom: "operator credits",
  };
}

/** Build, then prove the archive is a real deliverable: manifest hashes, QR, signature chain. */
async function buildAndProve(mandate, { revoked = false, suffix = "" } = {}) {
  const password = existsSync(PASSWORD_FILE) ? readFileSync(PASSWORD_FILE, "utf8").replace(/\r?\n$/, "") : undefined;
  const options = {
    certificateBase64: process.env.APPLE_PASS_P12_BASE64,
    certificatePath: process.env.APPLE_PASS_P12_BASE64 ? undefined : CERT,
    certificatePassword: process.env.APPLE_PASS_P12_PASSWORD ?? password,
    passTypeIdentifier: process.env.APPLE_PASS_TYPE_ID ?? "pass.app.vouchguard",
    teamIdentifier: process.env.APPLE_TEAM_ID ?? "ZRQ9JYR5S2",
    revoked,
    voided: revoked,
    now: new Date(),
  };
  const artifact = revoked
    ? await buildStoredApplePass(passRecordFromMandate(mandate), options)
    : await buildApplePass(mandate, options);

  const names = listZip(artifact.buffer).map((entry) => entry.name);
  const expected = ["pass.json", "icon.png", "icon@2x.png", "icon@3x.png", "logo.png", "strip.png", "manifest.json", "signature"];
  if (names.join(",") !== expected.join(",")) fail(3, `the archive has ${names.join(", ")}, expected ${expected.join(", ")}`);
  for (const [name, expectedHash] of Object.entries(artifact.files)) {
    const actual = createHash("sha1").update(readZipEntry(artifact.buffer, name)).digest("hex");
    if (actual !== expectedHash) fail(3, `manifest hash for ${name} is ${actual}, archive says ${expectedHash}`);
  }
  const passJson = JSON.parse(readZipEntry(artifact.buffer, "pass.json").toString("utf8"));
  const qr = passJson?.barcodes?.[0]?.message;
  if (qr !== `${VERIFY_BASE}${mandate.serial}`) fail(3, `the QR is ${JSON.stringify(qr)}, expected the mandate verification URL`);
  if (passJson?.barcodes?.[0]?.altText !== mandate.serial) fail(3, "the QR altText does not carry the mandate serial");
  if (revoked && passJson.voided !== true) fail(3, "a revoked card must be voided");

  // The signature must verify with Apple's WWDR G4 intermediate as the trust anchor. The archive is
  // public; the temp files are under the lane's artefacts directory, never /tmp.
  await mkdir(ARTEFACTS, { recursive: true });
  const tmp = await mkdtemp(join(ARTEFACTS, ".signature-"));
  try {
    const manifestPath = join(tmp, "manifest.json");
    const signaturePath = join(tmp, "signature");
    const wwdrPath = join(tmp, "AppleWWDRCAG4.pem");
    await writeFile(manifestPath, artifact.manifest);
    await writeFile(signaturePath, artifact.signature);
    await writeFile(wwdrPath, APPLE_WWDR_G4_PEM);
    try {
      execFileSync(
        "openssl",
        ["cms", "-verify", "-binary", "-inform", "DER", "-in", signaturePath, "-content", manifestPath, "-CAfile", wwdrPath, "-partial_chain", "-purpose", "any", "-out", "/dev/null"],
        { stdio: "pipe" },
      );
    } catch (error) {
      const stderr = error && typeof error === "object" && "stderr" in error ? String(error.stderr).trim().split("\n").slice(-3).join(" | ") : "";
      fail(3, `the signature did not verify against Apple's WWDR G4${stderr ? `: ${stderr}` : ""}`);
    }
    const certs = execFileSync("openssl", ["pkcs7", "-inform", "DER", "-in", signaturePath, "-print_certs", "-noout"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (!/Pass Type ID: pass\.app\.vouchguard/.test(certs)) fail(3, "the signature does not carry the pass.app.vouchguard leaf");
    if (!/Apple Worldwide Developer Relations Certification Authority/.test(certs)) fail(3, "the signature does not carry Apple's WWDR intermediate");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  const filename = `vouchguard-${mandate.serial}${suffix}.pkpass`;
  const path = join(ARTEFACTS, filename);
  await writeFile(path, artifact.buffer);
  return {
    path,
    filename,
    bytes: artifact.buffer.length,
    sha256: createHash("sha256").update(artifact.buffer).digest("hex"),
    passJson,
  };
}

async function postMint(mandate) {
  const response = await fetch(`${API}/v1/mandate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${requireEnv("MANDATE_MINT_TOKEN")}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ envelope: mandate }),
    cache: "no-store",
  });
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (!response.ok) {
    const detail = body && typeof body === "object" ? `${body.code ?? ""} ${body.message ?? ""}`.trim() : String(body).slice(0, 300);
    fail(3, `mint answered ${response.status}${detail ? ` · ${detail}` : ""}`);
  }
  return body;
}

function publicRead(serial) {
  return fetch(`${API}/v1/mandate/${encodeURIComponent(serial)}`, { cache: "no-store" }).then(async (response) => {
    const body = await response.json();
    if (!response.ok) fail(3, `the public mandate read answered ${response.status}`);
    return body;
  });
}

/** Append one evidence record, replacing an earlier line for the same serial and kind (idempotent reruns). */
async function appendLedger(evidence) {
  await mkdir(join(ROOT, "docs/state"), { recursive: true });
  const lines = existsSync(LEDGER)
    ? readFileSync(LEDGER, "utf8").split("\n").filter((line) => line.trim() !== "")
    : [];
  const kept = lines.filter((line) => {
    try {
      const prior = JSON.parse(line);
      return !(prior.serial === evidence.serial && prior.kind === evidence.kind);
    } catch {
      return true;
    }
  });
  kept.push(JSON.stringify(evidence));
  await writeFile(LEDGER, `${kept.join("\n")}\n`);
}

async function check(serial) {
  const mandate = await publicRead(serial);
  const verifyResponse = await fetch(`${VERIFY_BASE}${encodeURIComponent(serial)}`, { cache: "no-store" });
  const html = await verifyResponse.text();
  const rows = await rest(
    `vouchguard_passes?mandate_serial=eq.${encodeURIComponent(serial)}&select=id,owner_id,max_per_call_usdc,max_per_day_usdc,max_total_usdc,expires_at,payees,revoked_at,created_at&limit=1`,
  );
  const row = Array.isArray(rows) ? rows[0] : undefined;
  const report = {
    serial,
    mandate_status: mandate.status,
    verify_url: `${VERIFY_BASE}${serial}`,
    verify_http: verifyResponse.status,
    verify_has_status: new RegExp(`>\\s*${mandate.status}\\s*<`, "i").test(html),
    row: row ?? null,
  };
  console.log(JSON.stringify(report, null, 2));
  if (!row) fail(3, "no vouchguard_passes row carries this mandate serial");
  if (verifyResponse.status !== 200) fail(3, `the verification page answered ${verifyResponse.status}`);
}

async function issuePassCommand() {
  const owner = arg("owner") ?? process.env.VOUCHGUARD_OWNER_ID;
  if (!owner) fail(2, "--owner <auth user uuid> (or VOUCHGUARD_OWNER_ID) is required");
  const key = signingKey();
  const dryRun = flag("dry-run");
  // `--resume <serial>` finishes a mint that succeeded before the build or the record did.
  // A minted envelope is immutable, so rebuilding must use that exact object rather than sign a
  // second capability for the same intent (#436: replace, never edit).
  const resume = arg("resume");
  const mandate = resume
    ? await storedMandate(resume)
    : await issue(
        {
          principal: "PayStage operator",
          agent: "paystage dogfood agent",
          scope: {
            per_payment: OPERATOR_ENVELOPE.perCallUsdc,
            window_amount: OPERATOR_ENVELOPE.per24hUsdc,
            window_seconds: 86_400,
            allowed_payees: [...OPERATOR_ENVELOPE.payees],
          },
          expires_at: OPERATOR_ENVELOPE.expiresAt,
          revocable: true,
        },
        { signingKeyPkcs8B64: key.pkcs8, kid: key.kid },
      );
  console.log(
    JSON.stringify(
      {
        dry_run: dryRun,
        resumed: Boolean(resume),
        signing_kid: key.kid,
        serial: mandate.serial,
        verification_url: `${VERIFY_BASE}${mandate.serial}`,
        expires_at: mandate.expires_at,
        per_payment: mandate.scope.per_payment,
        per_24h: mandate.scope.window_amount,
        payees: mandate.scope.allowed_payees,
      },
      null,
      2,
    ),
  );
  if (dryRun) return;

  const minted = resume ? { serial: mandate.serial, resumed: true } : await postMint(mandate);
  if (minted?.serial !== mandate.serial) fail(3, "the mint answered a different serial");
  const built = await buildAndProve(mandate);

  const ownerHash = await ownerEmailHash(owner);
  const row = {
    id: randomUUID(),
    owner_id: owner,
    owner_email_hash: ownerHash,
    max_per_call_usdc: OPERATOR_ENVELOPE.perCallUsdc,
    max_per_day_usdc: OPERATOR_ENVELOPE.per24hUsdc,
    max_total_usdc: OPERATOR_ENVELOPE.totalCapUsdc,
    expires_at: mandate.expires_at,
    payees: (mandate.scope.allowed_payees ?? []).map((payee) => payee.toLowerCase()),
    allowed_networks: [...OPERATOR_ENVELOPE.allowedNetworks],
    mandate_serial: mandate.serial,
    created_at: new Date().toISOString(),
    revoked_at: null,
  };
  // Idempotent: a rerun after a copy/asset fix updates the same row rather than minting a second
  // capability or failing on the unique index.
  const existing = await rest(
    `vouchguard_passes?mandate_serial=eq.${encodeURIComponent(mandate.serial)}&select=id&limit=1`,
  );
  const saved = Array.isArray(existing) && existing.length > 0
    ? (await rest(`vouchguard_passes?id=eq.${encodeURIComponent(existing[0].id)}`, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          max_per_call_usdc: row.max_per_call_usdc,
          max_per_day_usdc: row.max_per_day_usdc,
          max_total_usdc: row.max_total_usdc,
          expires_at: row.expires_at,
          payees: row.payees,
          allowed_networks: row.allowed_networks,
        }),
      }))[0]
    : (await rest("vouchguard_passes", {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(row),
      }))[0];
  if (!saved || saved.mandate_serial !== mandate.serial) fail(3, "the row did not come back with its mandate serial");

  const evidence = {
    kind: "vouchguard-pass",
    provenance: "operator-agent",
    ours: true,
    label: "our own pass — issued and held by the project",
    issued_at: row.created_at,
    serial: mandate.serial,
    row_id: saved.id,
    owner_id: owner,
    verification_url: `${VERIFY_BASE}${mandate.serial}`,
    pass_file: `artefacts/${built.filename}`,
    pass_sha256: built.sha256,
    pass_bytes: built.bytes,
    signing_kid: key.kid,
    limits: {
      per_call_usdc: row.max_per_call_usdc,
      per_24h_usdc: row.max_per_day_usdc,
      total_usdc: row.max_total_usdc,
      expires_at: row.expires_at,
      payees: row.payees,
      allowed_networks: row.allowed_networks,
    },
    mint: minted,
  };
  await appendLedger(evidence);
  await writeFile(join(ARTEFACTS, `vouchguard-${mandate.serial}.json`), `${JSON.stringify(evidence, null, 2)}\n`);
  console.log(JSON.stringify(evidence, null, 2));
}

async function revokeCommand() {
  const serial = process.argv[process.argv.indexOf("--revoke") + 1];
  if (!serial?.startsWith("vch_")) fail(2, "--revoke needs a vch_ serial");
  const key = signingKey();
  const envelope = await storedMandate(serial);
  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(key.pkcs8), (ch) => ch.charCodeAt(0)),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const statement = await revoke(envelope, { privateKey, kid: key.kid, now: new Date() });
  const response = await fetch(`${API}/v1/mandate/${encodeURIComponent(serial)}/revoke`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${requireEnv("MANDATE_MINT_TOKEN")}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(statement),
    cache: "no-store",
  });
  if (!response.ok && response.status !== 409) {
    const text = await response.text();
    fail(3, `revoke answered ${response.status}: ${text.slice(0, 300)}`);
  }
  const revokedAt = new Date().toISOString();
  const rows = await rest(`vouchguard_passes?mandate_serial=eq.${encodeURIComponent(serial)}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ revoked_at: revokedAt }),
  });
  if (!Array.isArray(rows) || rows.length === 0) fail(3, "no vouchguard_passes row carries this mandate serial");

  // The installed card cannot be reached by the server; the one honest artefact is a voided rebuild.
  const voided = await buildAndProve(envelope, { revoked: true, suffix: "-revoked" });
  const after = await publicRead(serial);
  const evidence = {
    kind: "vouchguard-pass-revoked",
    provenance: "operator-agent",
    ours: true,
    revoked_at: revokedAt,
    serial,
    row_id: rows[0].id,
    mandate_status: after.status,
    verify_url: `${VERIFY_BASE}${serial}`,
    voided_pass_file: `artefacts/${voided.filename}`,
    voided_pass_sha256: voided.sha256,
    note: "The installed card is a signed snapshot; the VERIFY link and the rebuilt voided card are the live answer.",
  };
  await appendLedger(evidence);
  console.log(JSON.stringify(evidence, null, 2));
  if (after.status !== "revoked") fail(3, `the public read still says ${after.status}`);
}

try {
  if (flag("check")) await check(process.argv[process.argv.indexOf("--check") + 1]);
  else if (flag("revoke")) await revokeCommand();
  else if (flag("issue")) await issuePassCommand();
  else fail(4, "one of --issue, --check <serial>, or --revoke <serial> is required");
} catch (error) {
  fail(3, error instanceof Error ? error.message.split("\n")[0] : String(error));
}
