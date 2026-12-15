/**
 * Portable receipt artifact v1 (`receipt.v1.json`).
 *
 * A receipt is only useful to another agent if it can be read and checked without
 * importing this package. This module emits one self-contained JSON document:
 *
 *  - the signed receipt payload exactly as it was signed,
 *  - the signature and the public JWK that verifies it,
 *  - the human-facing facts (verdict, payment terms, challenge hash, issue time),
 *  - optional settlement fields (tx hash / block) that are checkable on-chain, and
 *  - a `verify` command that runs with Node alone — no `@paystage/*` package.
 *
 * The top-level facts are convenience views of the signed payload. The standalone
 * verifier checks both the signature and that every top-level view still matches
 * the signed payload, so editing `payTo` or `verdict` in the artifact cannot make
 * the signature verify for something else.
 *
 * ## Scope
 *
 * This artifact proves the verdict and the payment terms that were signed. It is
 * **not** a signed claim about the seller's identity: `payTo` is the payment term
 * from the challenge, and the artifact does not certify who controls that address.
 * Settlement fields supplied by the caller are not covered by the receipt signature
 * unless the issuer signed them into the payload; check them against the chain.
 */
import {
  DEFAULT_KEY_URL,
  JWK_ALG,
  RECEIPT_ALG,
  canonicalize,
  receiptPayload,
  type JwkLike,
  type ReceiptLike,
} from "./verify.js";

export const RECEIPT_ARTIFACT_SCHEMA = "paystage.receipt.v1";
export const RECEIPT_ARTIFACT_VERSION = 1;
export const RECEIPT_ARTIFACT_FILENAME = "receipt.v1.json";

export interface ReceiptArtifactVerdict {
  decision: string;
  reasons?: string[];
  summary?: string;
  [key: string]: unknown;
}

export interface ReceiptArtifactSettlement {
  /** Transaction hash (or other chain identifier) supplied by the issuer/caller. */
  txHash?: string | null;
  /** Block number the settlement was observed at. */
  block?: number | null;
}

export interface ReceiptArtifactVerifier {
  /**
   * Optional address supplied by the issuer/caller. This is never derived from the
   * key and never used to claim seller identity; absent means `null`.
   */
  address: string | null;
  keyId: string | null;
  /** ES256 over SHA-256 with P-256, matching the JWK. */
  alg: typeof JWK_ALG;
  keyUrl: string | null;
  /** Public JWK embedded so verification needs no network fetch. */
  publicKey: JwkLike;
  /** `sha256:<hex>` over canonicalize(publicKey). */
  keyFingerprint: string;
}

export interface ReceiptArtifact {
  schema: typeof RECEIPT_ARTIFACT_SCHEMA;
  v: typeof RECEIPT_ARTIFACT_VERSION;
  issuedAt: string;
  challengeHash: string;
  payTo: string | null;
  asset: string | null;
  amount: string | null;
  network: string | null;
  /** Not covered by the verdict signature unless also present in signedPayload. */
  txHash: string | null;
  /** Not covered by the verdict signature unless also present in signedPayload. */
  block: number | null;
  verifier: ReceiptArtifactVerifier;
  verdict: ReceiptArtifactVerdict;
  signature: string;
  /** The exact signed receipt payload (every receipt field except signed/alg/key_id/signature). */
  signedPayload: Record<string, unknown>;
  verify: {
    filename: string;
    command: string;
  };
  scope: {
    proves: string[];
    doesNotProve: string[];
  };
}

export interface EmitReceiptArtifactOptions {
  /** Public JWK that verifies the receipt signature. Private JWK fields are refused. */
  jwk: JwkLike;
  /** Where the JWK was published, recorded for provenance only. */
  keyUrl?: string;
  /** Optional settlement facts; not signed unless the receipt itself carries them. */
  settlement?: ReceiptArtifactSettlement;
  /** Optional verifier address supplied by the issuer/caller; never inferred. */
  verifierAddress?: string | null;
  /**
   * Override the standalone verifier script. Exposed so tests can prove the emitted
   * command is self-contained; production callers keep the default.
   */
  verifyScript?: string;
}

const PRIVATE_JWK_FIELDS = ["d", "p", "q", "dp", "dq", "qi", "oth", "k"] as const;
const PUBLIC_JWK_FIELDS = ["kty", "crv", "x", "y", "kid", "use", "alg", "key_ops", "ext"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error(`${field} must be a string, got ${typeof value}`);
  return value;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${field} must be a non-empty string`);
  return value;
}

async function sha256Hex(value: unknown): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalize(value)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function publicJwk(jwk: JwkLike): JwkLike {
  for (const field of PRIVATE_JWK_FIELDS) {
    if (jwk[field] !== undefined) {
      throw new Error("emitReceiptArtifact() refuses a private JWK; pass the public JWK from the published key set");
    }
  }
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || (jwk.alg !== undefined && jwk.alg !== JWK_ALG)) {
    throw new Error(
      `emitReceiptArtifact() needs an ES256 (P-256) public JWK, got kty=${String(jwk.kty)} crv=${String(jwk.crv)} alg=${String(jwk.alg)}`,
    );
  }
  if (typeof jwk.x !== "string" || typeof jwk.y !== "string" || jwk.x.length === 0 || jwk.y.length === 0) {
    throw new Error("emitReceiptArtifact() needs a public JWK with x and y coordinates");
  }
  const out: Record<string, unknown> = {};
  for (const field of PUBLIC_JWK_FIELDS) {
    const value = (jwk as Record<string, unknown>)[field];
    if (value !== undefined) out[field] = value;
  }
  return out as JwkLike;
}

/**
 * The standalone verifier embedded in every artifact. It is deliberately a small
 * Node-only script: `node:fs/promises` for reading the file, WebCrypto for the
 * ES256 signature and SHA-256 fingerprint. It must never contain a single quote,
 * because the emitted command wraps it in single quotes for the shell.
 */
export const STANDALONE_VERIFY_SCRIPT = [
  "import { readFile } from \"node:fs/promises\";",
  "const c = globalThis.crypto ?? (await import(\"node:crypto\")).webcrypto;",
  "const fail = (reason) => { console.log(JSON.stringify({ ok: false, status: \"invalid\", reason })); process.exit(1); };",
  "try {",
  "const a = JSON.parse(await readFile(process.argv[1], \"utf8\"));",
  "if (a?.schema !== \"paystage.receipt.v1\" || a?.v !== 1) fail(\"not a paystage.receipt.v1 artifact\");",
  "const p = a.signedPayload; const k = a.verifier?.publicKey;",
  "if (!p || typeof p !== \"object\" || Array.isArray(p)) fail(\"signedPayload is missing\");",
  "if (!k || k.kty !== \"EC\" || k.crv !== \"P-256\" || (k.alg !== undefined && k.alg !== \"ES256\")) fail(\"verifier.publicKey is not an ES256 P-256 key\");",
  "if (k.d !== undefined) fail(\"verifier.publicKey contains a private key\");",
  "if (typeof a.signature !== \"string\" || a.signature.length === 0) fail(\"signature is missing\");",
  "const canon = (v) => { if (v === null || typeof v !== \"object\") return JSON.stringify(v) ?? \"null\"; if (Array.isArray(v)) return \"[\" + v.map(canon).join(\",\") + \"]\"; const e = Object.entries(v).filter(([, x]) => x !== undefined).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)); return \"{\" + e.map(([key, val]) => JSON.stringify(key) + \":\" + canon(val)).join(\",\") + \"}\"; };",
  "const sig = Uint8Array.from(atob(a.signature.replace(/-/g, \"+\").replace(/_/g, \"/\")), (ch) => ch.charCodeAt(0));",
  "const key = await c.subtle.importKey(\"jwk\", k, { name: \"ECDSA\", namedCurve: \"P-256\" }, false, [\"verify\"]);",
  "const valid = await c.subtle.verify({ name: \"ECDSA\", hash: \"SHA-256\" }, key, sig, new TextEncoder().encode(canon(p)));",
  "if (!valid) fail(\"signature does not match signedPayload\");",
  "const same = (x, y) => canon(x) === canon(y);",
  "const checks = [[\"issuedAt\", a.issuedAt, p.issued_at], [\"challengeHash\", a.challengeHash, p.request_sha256], [\"verdict\", a.verdict, p.verdict], [\"payTo\", a.payTo ?? null, p.payment?.payee ?? null], [\"asset\", a.asset ?? null, p.payment?.asset ?? null], [\"amount\", a.amount ?? null, p.payment?.amount ?? null], [\"network\", a.network ?? null, p.payment?.network ?? null]];",
  "for (const [name, got, want] of checks) if (!same(got, want)) fail(name + \" does not match the signed payload\");",
  "if (a.verifier?.keyFingerprint) { const hex = [...new Uint8Array(await c.subtle.digest(\"SHA-256\", new TextEncoder().encode(canon(k))))].map((b) => b.toString(16).padStart(2, \"0\")).join(\"\"); if (a.verifier.keyFingerprint !== \"sha256:\" + hex) fail(\"verifier.keyFingerprint does not match verifier.publicKey\"); }",
  "console.log(JSON.stringify({ ok: true, status: \"signed-and-valid\", verdict: p.verdict?.decision ?? null, issuedAt: p.issued_at ?? null, keyId: a.verifier?.keyId ?? null }));",
  "} catch (error) { fail(\"could not verify: \" + (error instanceof Error ? error.message : String(error))); }",
].join(" ");

function standaloneCommand(script: string): string {
  return `node --input-type=module -e '${script}' ${RECEIPT_ARTIFACT_FILENAME}`;
}

/**
 * Emit the self-contained `receipt.v1.json` artifact for a signed receipt.
 *
 * Throws rather than emitting an unverifiable artifact: the receipt must be signed,
 * the public JWK must be ES256/P-256, and the receipt's core fields must be usable.
 */
export async function emitReceiptArtifact(
  receipt: ReceiptLike,
  options: EmitReceiptArtifactOptions,
): Promise<ReceiptArtifact> {
  if (!isRecord(receipt)) throw new Error("emitReceiptArtifact() needs the receipt object");
  if (receipt.signed !== true) {
    throw new Error("emitReceiptArtifact() needs a signed receipt; an unsigned receipt has no signature to verify");
  }
  if (typeof receipt.signature !== "string" || receipt.signature.length === 0) {
    throw new Error("emitReceiptArtifact() needs a receipt with a non-empty signature");
  }
  if (receipt.alg !== undefined && receipt.alg !== RECEIPT_ALG) {
    throw new Error(`emitReceiptArtifact() understands ${RECEIPT_ALG}, not ${String(receipt.alg)}`);
  }
  if (!isRecord(options.jwk)) throw new Error("emitReceiptArtifact() needs options.jwk (the public JWK)");
  const key = publicJwk(options.jwk);
  const keyIdFromReceipt = typeof receipt.key_id === "string" && receipt.key_id.length > 0 ? receipt.key_id : null;
  const keyIdFromJwk = typeof key.kid === "string" && key.kid.length > 0 ? key.kid : null;
  if (keyIdFromReceipt !== null && keyIdFromJwk !== null && keyIdFromReceipt !== keyIdFromJwk) {
    throw new Error(
      `emitReceiptArtifact() receipt names key_id ${keyIdFromReceipt} but the supplied JWK has kid ${keyIdFromJwk}`,
    );
  }

  // Parse through canonicalize so the stored payload is exactly the JSON-safe object
  // the signature covers, with sorted keys and no undefined members.
  const signedPayload = JSON.parse(canonicalize(receiptPayload(receipt))) as Record<string, unknown>;
  const issuedAt = requiredString(signedPayload.issued_at, "receipt.issued_at");
  if (Number.isNaN(Date.parse(issuedAt))) throw new Error(`receipt.issued_at is not a parseable timestamp: ${JSON.stringify(issuedAt)}`);
  const challengeHash = requiredString(signedPayload.request_sha256, "receipt.request_sha256");

  const payment = isRecord(signedPayload.payment) ? signedPayload.payment : {};
  const verdictRaw = signedPayload.verdict;
  if (!isRecord(verdictRaw)) throw new Error("emitReceiptArtifact() needs a receipt with a verdict object");
  if (typeof verdictRaw.decision !== "string") throw new Error("emitReceiptArtifact() needs verdict.decision");
  if (verdictRaw.reasons !== undefined) {
    if (!Array.isArray(verdictRaw.reasons) || !verdictRaw.reasons.every((reason) => typeof reason === "string")) {
      throw new Error("emitReceiptArtifact() needs verdict.reasons to be an array of strings");
    }
  }
  if (verdictRaw.summary !== undefined && typeof verdictRaw.summary !== "string") {
    throw new Error("emitReceiptArtifact() needs verdict.summary to be a string when present");
  }
  const verdict = verdictRaw as ReceiptArtifactVerdict;

  const settlementTx =
    options.settlement?.txHash ??
    (typeof signedPayload.tx_hash === "string" ? signedPayload.tx_hash : null) ??
    (typeof signedPayload.txHash === "string" ? signedPayload.txHash : null);
  const txHash = settlementTx === null ? null : requiredString(settlementTx, "settlement.txHash");
  const settlementBlock =
    options.settlement?.block ??
    (typeof signedPayload.block === "number" ? signedPayload.block : null) ??
    (typeof signedPayload.block_number === "number" ? signedPayload.block_number : null);
  if (settlementBlock !== null && (!Number.isInteger(settlementBlock) || settlementBlock < 0)) {
    throw new Error(`settlement.block must be a non-negative integer, got ${JSON.stringify(settlementBlock)}`);
  }
  const block = settlementBlock === null ? null : settlementBlock;

  const verifierAddress = optionalString(
    options.verifierAddress ??
      (typeof signedPayload.verifier_address === "string" ? signedPayload.verifier_address : undefined) ??
      (typeof signedPayload.verifierAddress === "string" ? signedPayload.verifierAddress : undefined),
    "verifier.address",
  );

  const keyUrl = options.keyUrl ?? DEFAULT_KEY_URL;
  const keyFingerprint = `sha256:${await sha256Hex(key)}`;
  const script = options.verifyScript ?? STANDALONE_VERIFY_SCRIPT;

  return {
    schema: RECEIPT_ARTIFACT_SCHEMA,
    v: RECEIPT_ARTIFACT_VERSION,
    issuedAt,
    challengeHash,
    payTo: optionalString(payment.payee, "receipt.payment.payee"),
    asset: optionalString(payment.asset, "receipt.payment.asset"),
    amount: optionalString(payment.amount, "receipt.payment.amount"),
    network: optionalString(payment.network, "receipt.payment.network"),
    txHash,
    block,
    verifier: {
      address: verifierAddress,
      keyId: keyIdFromReceipt ?? keyIdFromJwk,
      alg: JWK_ALG,
      keyUrl: keyUrl ?? null,
      publicKey: key,
      keyFingerprint,
    },
    verdict,
    signature: receipt.signature,
    signedPayload,
    verify: {
      filename: RECEIPT_ARTIFACT_FILENAME,
      command: standaloneCommand(script),
    },
    scope: {
      proves: [
        "the signed receipt payload is authentic for the embedded ES256 public key",
        "the verdict, payment terms, challenge hash and issue time above match that signed payload",
      ],
      doesNotProve: [
        "the seller's identity, or that payTo is controlled by the party you think it is",
        "that the verdict was correct or the policy behind it was wise",
        "that settlement happened, unless txHash/block are checked against the chain",
        "that the paid data was delivered or was good",
      ],
    },
  };
}

/** Render the artifact as Markdown for hand-off to a person or another agent. */
export function renderReceiptArtifactMarkdown(artifact: ReceiptArtifact): string {
  const recordedReasons = artifact.verdict.reasons ?? [];
  const reasons = recordedReasons.length > 0
    ? recordedReasons.map((reason) => `- ${reason}`).join("\n")
    : "- (none recorded)";
  const summary = artifact.verdict.summary ? `\n${artifact.verdict.summary}` : "";
  const settlement = artifact.txHash === null && artifact.block === null
    ? "not included (the receipt signature does not prove settlement)"
    : `tx \`${artifact.txHash ?? "not included"}\` · block \`${artifact.block === null ? "not included" : artifact.block}\` (check on-chain; not covered by the verdict signature unless also in \`signedPayload\`)`;
  const lines = [
    `# PayStage receipt artifact v1`,
    ``,
    `**Verdict:** \`${artifact.verdict.decision}\`${summary}`,
    ``,
    `**Issued:** ${artifact.issuedAt}`,
    `**Schema:** \`${artifact.schema}\` (v${artifact.v})`,
    `**Challenge hash:** \`${artifact.challengeHash}\``,
    `**Pay to:** ${artifact.payTo === null ? "not bound" : `\`${artifact.payTo}\``}`,
    `**Asset:** ${artifact.asset === null ? "not bound" : `\`${artifact.asset}\``}`,
    `**Amount (atomic):** ${artifact.amount === null ? "not bound" : `\`${artifact.amount}\``}`,
    `**Network:** ${artifact.network === null ? "not bound" : `\`${artifact.network}\``}`,
    `**Settlement:** ${settlement}`,
    `**Verifier key:** ${artifact.verifier.keyId === null ? "unnamed" : `\`${artifact.verifier.keyId}\``} (${artifact.verifier.alg}) · \`${artifact.verifier.keyFingerprint}\``,
    artifact.verifier.address === null ? `**Verifier address:** not stated` : `**Verifier address:** \`${artifact.verifier.address}\` (supplied; not a seller-identity claim)`,
    ``,
    `## Reasons`,
    ``,
    reasons,
    ``,
    `## Verify with no PayStage code`,
    ``,
    `Save this artifact as \`${artifact.verify.filename}\`, then run with Node 20+:`,
    ``,
    "```sh",
    artifact.verify.command,
    "```",
    ``,
    `The command prints JSON with \`ok: true\` and \`status: "signed-and-valid"\` when the signature matches the embedded public key and every top-level field matches \`signedPayload\`. It exits 1 on tamper.`,
    ``,
    `## What this proves — and what it does not`,
    ``,
    ...artifact.scope.proves.map((line) => `- Proves: ${line}`),
    ...artifact.scope.doesNotProve.map((line) => `- Does not prove: ${line}`),
    ``,
    `The receipt proves the payment terms and the verdict; it does not certify a counterparty.`,
    ``,
  ];
  return lines.join("\n");
}
