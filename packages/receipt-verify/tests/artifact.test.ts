import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  RECEIPT_ARTIFACT_FILENAME,
  RECEIPT_ARTIFACT_SCHEMA,
  emitReceiptArtifact,
  renderReceiptArtifactMarkdown,
  type ReceiptArtifact,
  type ReceiptLike,
} from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

function base64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function keypair(kid = "paystage-receipt-v1") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  const privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as Record<string, unknown>;
  return {
    privateKey: pair.privateKey,
    jwk: { ...publicJwk, kid, use: "sig", alg: "ES256" },
    privateJwk: { ...privateJwk, kid, use: "sig", alg: "ES256" },
  };
}

const PAYMENT = {
  scheme: "exact",
  network: "eip155:8453",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  amount: "1000",
  payee: "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
};

function payload(overrides: Partial<ReceiptLike> = {}): ReceiptLike {
  return {
    v: 1,
    issuer: "paystage",
    issued_at: "2026-11-20T12:00:00.000Z",
    expires_at: "2026-11-20T12:05:00.000Z",
    payment: PAYMENT,
    service: { name: "@paystage/hosted", version: "test" },
    verdict: { decision: "pay", reasons: [], summary: "Decision: pay." },
    request_sha256: "a".repeat(64),
    policy_sha256: "b".repeat(64),
    ...overrides,
  };
}

async function signedReceipt(
  signer: { privateKey: CryptoKey; jwk: Record<string, unknown> },
  body = payload(),
): Promise<ReceiptLike> {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signer.privateKey,
    new TextEncoder().encode(canonical(body)),
  );
  return {
    ...body,
    signed: true,
    alg: "ECDSA-P256-SHA256",
    key_id: String(signer.jwk.kid),
    signature: base64Url(signature),
  };
}

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "paystage-receipt-v1-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() as string, { recursive: true, force: true });
});

/** Run the emitted command in a directory that contains only the artifact file. */
function runVerify(dir: string, command: string) {
  return spawnSync("sh", ["-c", command], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: dir },
  });
}

describe("portable receipt artifact v1 (receipt.v1.json)", () => {
  it("emits the documented fields and writes receipt.v1.json that a second agent can verify with Node alone", async () => {
    const signer = await keypair("k-artifact");
    const receipt = await signedReceipt(signer);
    const artifact = await emitReceiptArtifact(receipt, {
      jwk: signer.jwk,
      keyUrl: "https://issuer.test/.well-known/paystage-receipt-key.json",
      settlement: { txHash: "0x" + "ab".repeat(32), block: 123456 },
    });

    expect(artifact.schema).toBe(RECEIPT_ARTIFACT_SCHEMA);
    expect(artifact.v).toBe(1);
    expect(artifact.issuedAt).toBe("2026-11-20T12:00:00.000Z");
    expect(artifact.challengeHash).toBe("a".repeat(64));
    expect(artifact.payTo).toBe(PAYMENT.payee);
    expect(artifact.asset).toBe(PAYMENT.asset);
    expect(artifact.amount).toBe(PAYMENT.amount);
    expect(artifact.network).toBe(PAYMENT.network);
    expect(artifact.txHash).toBe("0x" + "ab".repeat(32));
    expect(artifact.block).toBe(123456);
    expect(artifact.verifier).toMatchObject({
      address: null,
      keyId: "k-artifact",
      alg: "ES256",
      keyUrl: "https://issuer.test/.well-known/paystage-receipt-key.json",
    });
    expect(artifact.verifier.publicKey).toMatchObject({ kty: "EC", crv: "P-256", x: signer.jwk.x, y: signer.jwk.y });
    expect(artifact.verifier.keyFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(artifact.verdict).toEqual(receipt.verdict);
    expect(artifact.signature).toBe(receipt.signature);
    expect(artifact.signedPayload).toEqual({
      v: 1,
      issuer: "paystage",
      issued_at: "2026-11-20T12:00:00.000Z",
      expires_at: "2026-11-20T12:05:00.000Z",
      payment: PAYMENT,
      service: { name: "@paystage/hosted", version: "test" },
      verdict: { decision: "pay", reasons: [], summary: "Decision: pay." },
      request_sha256: "a".repeat(64),
      policy_sha256: "b".repeat(64),
    });
    // The command is embedded, names the artifact file, and does not import a PayStage package.
    expect(artifact.verify.filename).toBe(RECEIPT_ARTIFACT_FILENAME);
    expect(artifact.verify.command).toContain("receipt.v1.json");
    expect(artifact.verify.command).not.toContain("@paystage");
    expect(artifact.verify.command).not.toContain("receipt-verify");

    // Emit every required property the schema names.
    const schema = JSON.parse(readFileSync(join(HERE, "../receipt.v1.schema.json"), "utf8")) as { required: string[] };
    for (const field of schema.required) expect(artifact, field).toHaveProperty(field);

    const dir = tempDir();
    writeFileSync(join(dir, RECEIPT_ARTIFACT_FILENAME), JSON.stringify(artifact, null, 2));
    // The second agent sees only the artifact file: no node_modules, no PayStage code.
    expect(readdirSync(dir)).toEqual([RECEIPT_ARTIFACT_FILENAME]);
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
    const result = runVerify(dir, artifact.verify.command);
    expect(result.stderr, result.stderr).toBe("");
    expect(result.status, result.stdout).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      status: "signed-and-valid",
      verdict: "pay",
      issuedAt: "2026-11-20T12:00:00.000Z",
      keyId: "k-artifact",
    });
  });

  it("fails the standalone verify command when a top-level field is edited while the signature stays valid", async () => {
    const signer = await keypair("k-tamper");
    const receipt = await signedReceipt(signer);
    const artifact = await emitReceiptArtifact(receipt, { jwk: signer.jwk });
    const edited = { ...artifact, payTo: "0x2222222222222222222222222222222222222222" };

    const dir = tempDir();
    writeFileSync(join(dir, RECEIPT_ARTIFACT_FILENAME), JSON.stringify(edited, null, 2));
    const result = runVerify(dir, artifact.verify.command);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, status: "invalid" });
    expect(result.stdout).toContain("payTo does not match the signed payload");
  });

  it("fails the standalone verify command when the signed payload is altered", async () => {
    const signer = await keypair("k-tamper");
    const receipt = await signedReceipt(signer);
    const artifact = await emitReceiptArtifact(receipt, { jwk: signer.jwk });
    const edited = {
      ...artifact,
      verdict: { ...artifact.verdict, decision: "do_not_pay" },
      signedPayload: {
        ...artifact.signedPayload,
        verdict: { ...(artifact.signedPayload.verdict as Record<string, unknown>), decision: "do_not_pay" },
      },
    };

    const dir = tempDir();
    writeFileSync(join(dir, RECEIPT_ARTIFACT_FILENAME), JSON.stringify(edited, null, 2));
    const result = runVerify(dir, artifact.verify.command);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, status: "invalid" });
    expect(result.stdout).toContain("signature does not match signedPayload");
  });

  it("works with the real live receipt fixture and the published JWKS snapshot", async () => {
    const live = JSON.parse(readFileSync(join(HERE, "fixtures/live-receipt.json"), "utf8")) as ReceiptLike;
    const liveJwks = JSON.parse(readFileSync(join(HERE, "fixtures/live-jwks.json"), "utf8")) as {
      keys: Array<Record<string, unknown>>;
    };
    const jwk = liveJwks.keys.find((key) => key.kid === live.key_id);
    expect(jwk).toBeDefined();

    const artifact = await emitReceiptArtifact(live, { jwk: jwk as never });
    const dir = tempDir();
    writeFileSync(join(dir, RECEIPT_ARTIFACT_FILENAME), JSON.stringify(artifact, null, 2));
    const result = runVerify(dir, artifact.verify.command);
    expect(result.status, result.stdout).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true, status: "signed-and-valid", verdict: "pay" });
  });

  it("refuses an unsigned receipt, a private JWK, and a mismatched kid", async () => {
    const signer = await keypair("k-match");
    const receipt = await signedReceipt(signer);
    await expect(emitReceiptArtifact({ ...receipt, signed: false }, { jwk: signer.jwk })).rejects.toThrow(/signed receipt/);
    await expect(emitReceiptArtifact(receipt, { jwk: signer.privateJwk as never })).rejects.toThrow(/private JWK/);
    await expect(emitReceiptArtifact(receipt, { jwk: { ...signer.jwk, kid: "k-other" } })).rejects.toThrow(/key_id/);
  });

  it("renders Markdown for hand-off with the verify command and the counterparty limit", async () => {
    const signer = await keypair("k-md");
    const receipt = await signedReceipt(
      signer,
      payload({
        verdict: { decision: "do_not_pay", reasons: ["payTo is a known drainer"], summary: "Decision: do_not_pay." },
      }),
    );
    const artifact = await emitReceiptArtifact(receipt, { jwk: signer.jwk });
    const markdown = renderReceiptArtifactMarkdown(artifact);
    expect(markdown).toContain("# PayStage receipt artifact v1");
    expect(markdown).toContain("`do_not_pay`");
    expect(markdown).toContain("payTo is a known drainer");
    expect(markdown).toContain(PAYMENT.payee);
    expect(markdown).toContain(artifact.verify.command);
    expect(markdown).toContain("does not certify a counterparty");
    expect(markdown).toContain("Does not prove: the seller's identity");
  });
});

// Keep the artifact type referenced so a schema change that drops a field is noticed by tsc.
const _typecheck: ReceiptArtifact | null = null;
void _typecheck;
