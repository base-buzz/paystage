/**
 * Cashu ecash on the seller side (#1287): legacy v3 NUT-00 BDHKE over secp256k1, `cashuA` tokens.
 *
 * This is a self-contained mint+verifier for the showcased seller rail. The mint derives one key per power-of-two
 * denomination from `MINT402_CASHU_MINT_SECRET` (64 hex characters; ephemeral when absent locally), publishes the
 * keyset in NUT-01 shape, signs blinded messages against an x402 USDC deposit, and verifies proofs at the endpoint.
 *
 * Why legacy v3 and not NUT-00's current v3 BLS12-381 keysets: this tree has secp256k1 (via `@noble/curves` already
 * in the console dependency graph) and no BLS12-381 pairing library. The token format, `hash_to_curve` domain
 * separator, blinding and unblinding equations below are the legacy NUT-00 spec verbatim; the position note states
 * that limit rather than implying BLS keyset support.
 *
 * Replay is refused by storing a hash of each proof's secret (`Y`'s preimage) in the separated spend store. As with
 * Privacy Pass, the deposit row and the spend row share no token column; timing and proof denominations remain
 * observable and are listed on the privacy page.
 */
import { createHash, randomBytes } from "node:crypto";

import { secp256k1 } from "@noble/curves/secp256k1";

import { MINT_HOST } from "@/lib/mint/config";

import type { PrivateRailStore } from "./store";

export const CASHU_UNIT = "usd";
export const CASHU_UNIT_SCALE = "micro-USD (1e-6 USD)";
export const CASHU_MINT_URL = `https://${MINT_HOST}`;
export const CASHU_MAX_PROOFS = 64;

/** Denominations: 2^0 .. 2^34 micro-USD; covers the hosted $10,000 maximum with powers of two. */
export const CASHU_AMOUNTS: readonly number[] = Array.from({ length: 35 }, (_, i) => 2 ** i);

const DOMAIN_SEPARATOR = Buffer.from("Secp256k1_HashToCurve_Cashu_", "utf8");

type Point = ReturnType<typeof secp256k1.ProjectivePoint.fromHex>;

export interface CashuBlindedMessage {
  amount: number;
  id: string;
  B_: string;
}

export interface CashuBlindSignature {
  amount: number;
  id: string;
  C_: string;
}

export interface CashuProof {
  amount: number;
  id: string;
  secret: string;
  C: string;
}

export interface CashuTokenPayload {
  token: { mint: string; proofs: CashuProof[] }[];
  unit?: string;
  memo?: string;
}

export interface CashuKeyset {
  id: string;
  unit: typeof CASHU_UNIT;
  unit_scale: typeof CASHU_UNIT_SCALE;
  mint: string;
  keys: Record<string, string>;
}

let masterSecret: Buffer | null = null;
let keysetCache: { keyset: CashuKeyset; privateKeys: Map<number, bigint>; publicKeys: Map<number, string> } | null =
  null;

function getMasterSecret(): Buffer {
  if (masterSecret) return masterSecret;
  const configured = process.env.MINT402_CASHU_MINT_SECRET?.trim();
  if (configured) {
    if (!/^[0-9a-fA-F]{64}$/.test(configured)) {
      throw new Error("MINT402_CASHU_MINT_SECRET must be a 64-character hex string");
    }
    masterSecret = Buffer.from(configured, "hex");
  } else {
    masterSecret = randomBytes(32);
  }
  return masterSecret;
}

function scalarForAmount(amount: number): bigint {
  const n = secp256k1.CURVE.n;
  const master = getMasterSecret();
  for (let attempt = 0; attempt < 256; attempt += 1) {
    const digest = createHash("sha256")
      .update(master)
      .update(`|cashu-key|${amount}|${attempt}`)
      .digest();
    const scalar = BigInt(`0x${digest.toString("hex")}`) % n;
    if (scalar > 0n) return scalar;
  }
  throw new Error("could not derive a non-zero Cashu scalar");
}

function pointToHex(point: Point): string {
  return Buffer.from(point.toRawBytes(true)).toString("hex");
}

function parsePointHex(hex: string): Point | null {
  if (typeof hex !== "string" || !/^0[23][0-9a-fA-F]{64}$/.test(hex)) return null;
  try {
    const point = secp256k1.ProjectivePoint.fromHex(hex);
    if (point.is0()) return null;
    point.assertValidity();
    return point;
  } catch {
    return null;
  }
}

function buildKeyset(): { keyset: CashuKeyset; privateKeys: Map<number, bigint>; publicKeys: Map<number, string> } {
  if (keysetCache) return keysetCache;
  const privateKeys = new Map<number, bigint>();
  const publicKeys = new Map<number, string>();
  const keys: Record<string, string> = {};
  const concat: Buffer[] = [];
  for (const amount of CASHU_AMOUNTS) {
    const scalar = scalarForAmount(amount);
    privateKeys.set(amount, scalar);
    const pub = pointToHex(secp256k1.ProjectivePoint.BASE.multiply(scalar));
    publicKeys.set(amount, pub);
    keys[String(amount)] = pub;
    concat.push(Buffer.from(pub, "hex"));
  }
  // Legacy NUT-02 v1 keyset id: `00` + first 14 hex chars of SHA-256 over sorted public keys.
  const id = `00${createHash("sha256").update(Buffer.concat(concat)).digest("hex").slice(0, 14)}`;
  const keyset: CashuKeyset = { id, unit: CASHU_UNIT, unit_scale: CASHU_UNIT_SCALE, mint: CASHU_MINT_URL, keys };
  keysetCache = { keyset, privateKeys, publicKeys };
  return keysetCache;
}

export function getCashuKeyset(): CashuKeyset {
  return buildKeyset().keyset;
}

export function getCashuKeysetId(): string {
  return buildKeyset().keyset.id;
}

/** Test seam: generate a fresh keyset on the next call (used to prove a foreign keyset is refused). */
export function resetCashuKeysetForTests(): void {
  masterSecret = null;
  keysetCache = null;
}

/** Split a micro-USD price into supported power-of-two Cashu denominations. */
export function cashuAmountsFor(priceMicroUsd: number): number[] {
  if (!Number.isSafeInteger(priceMicroUsd) || priceMicroUsd <= 0) {
    throw new Error("Cashu amounts require a positive safe-integer micro-USD price");
  }
  const n = BigInt(priceMicroUsd);
  const amounts: number[] = [];
  for (let i = 0; i < CASHU_AMOUNTS.length; i += 1) {
    if (((n >> BigInt(i)) & 1n) === 1n) amounts.push(2 ** i);
  }
  if (amounts.length > CASHU_MAX_PROOFS) {
    throw new Error(`price needs ${amounts.length} proofs, more than the ${CASHU_MAX_PROOFS}-proof cap`);
  }
  return amounts;
}

/** NUT-00 legacy `hash_to_curve`: lift_x(02 || SHA256(msg_hash || counter_le32)) until on curve. */
export function cashuHashToCurve(secret: string): Point {
  const messageHash = createHash("sha256").update(DOMAIN_SEPARATOR).update(Buffer.from(secret, "utf8")).digest();
  for (let counter = 0; counter < 65_536; counter += 1) {
    const counterBytes = Buffer.alloc(4);
    counterBytes.writeUInt32LE(counter, 0);
    const x = createHash("sha256").update(messageHash).update(counterBytes).digest();
    try {
      const point = secp256k1.ProjectivePoint.fromHex(Buffer.concat([Buffer.from([0x02]), x]));
      return point;
    } catch {
      // not a valid x-coordinate; increment the counter per NUT-00
    }
  }
  throw new Error("cashuHashToCurve exhausted its counter");
}

function randomScalar(): bigint {
  const n = secp256k1.CURVE.n;
  for (let attempt = 0; attempt < 256; attempt += 1) {
    const digest = randomBytes(32);
    const scalar = BigInt(`0x${digest.toString("hex")}`) % n;
    if (scalar > 0n) return scalar;
  }
  throw new Error("could not generate a non-zero Cashu blinding scalar");
}

export interface BlindedState {
  message: CashuBlindedMessage;
  secret: string;
  blinding: bigint;
}

/** Client side: pick secrets and blind Y = hash_to_curve(secret) with B_ = Y + rG. */
export function blindCashuMessages(amounts: number[]): BlindedState[] {
  const id = getCashuKeysetId();
  const { publicKeys } = buildKeyset();
  return amounts.map((amount) => {
    if (!publicKeys.has(amount)) throw new Error(`unsupported Cashu amount: ${amount}`);
    const secret = randomBytes(32).toString("hex");
    const Y = cashuHashToCurve(secret);
    const blinding = randomScalar();
    const B_ = Y.add(secp256k1.ProjectivePoint.BASE.multiply(blinding));
    return {
      message: { amount, id, B_: pointToHex(B_) },
      secret,
      blinding,
    };
  });
}

/** Client side: unblind C_ = kB_ with C = C_ - rK so that C = kY. */
export function unblindCashuProofs(
  states: BlindedState[],
  promises: CashuBlindSignature[],
): CashuProof[] {
  const { publicKeys } = buildKeyset();
  if (promises.length !== states.length) throw new Error("promise count does not match blinded message count");
  return states.map((state, index) => {
    const promise = promises[index];
    if (!promise || promise.amount !== state.message.amount || promise.id !== state.message.id) {
      throw new Error("promise does not answer this blinded message");
    }
    const C_ = parsePointHex(promise.C_);
    if (!C_) throw new Error("promise C_ is not a valid curve point");
    const pubHex = publicKeys.get(state.message.amount);
    if (!pubHex) throw new Error(`unsupported Cashu amount: ${state.message.amount}`);
    const K = secp256k1.ProjectivePoint.fromHex(pubHex);
    const C = C_.subtract(K.multiply(state.blinding));
    if (C.is0()) throw new Error("unblinded signature is the point at infinity");
    return { amount: state.message.amount, id: state.message.id, secret: state.secret, C: pointToHex(C) };
  });
}

/** Client helper: issue one full token against a deposit through the supplied verifier. */
export async function issueCashuToken(input: {
  amountMicroUsd: number;
  store: PrivateRailStore;
  verifyDeposit: () => Promise<{ ok: true; transaction: string; payer: string | null } | { ok: false; reason: string }>;
  endpointSlug: string | null;
  now?: Date;
}): Promise<
  | { ok: true; token: string; proofs: CashuProof[]; depositId: string }
  | { ok: false; reason: string; detail: string }
> {
  const states = blindCashuMessages(cashuAmountsFor(input.amountMicroUsd));
  const issued = await issueCashuPromises({
    outputs: states.map((state) => state.message),
    store: input.store,
    verifyDeposit: input.verifyDeposit,
    endpointSlug: input.endpointSlug,
    amountMicroUsd: input.amountMicroUsd,
    now: input.now,
  });
  if (!issued.ok) return issued;
  const proofs = unblindCashuProofs(states, issued.promises);
  return { ok: true, token: serializeCashuToken(proofs), proofs, depositId: issued.depositId };
}

export type CashuIssuanceResult =
  | { ok: true; promises: CashuBlindSignature[]; depositId: string }
  | {
      ok: false;
      reason: "deposit_refused" | "invalid_outputs" | "issuance_failed";
      detail: string;
    };

/**
 * Mint side: verify the deposit, sign blinded messages, record the deposit without any proof/secret/token column.
 * The blinded messages are not logged; the deposit row cannot be joined to the later spend row.
 */
export async function issueCashuPromises(input: {
  outputs: CashuBlindedMessage[];
  store: PrivateRailStore;
  verifyDeposit: () => Promise<{ ok: true; transaction: string; payer: string | null } | { ok: false; reason: string }>;
  endpointSlug: string | null;
  amountMicroUsd: number;
  now?: Date;
}): Promise<CashuIssuanceResult> {
  if (!Array.isArray(input.outputs) || input.outputs.length === 0) {
    return { ok: false, reason: "invalid_outputs", detail: "at least one blinded message is required" };
  }
  if (input.outputs.length > CASHU_MAX_PROOFS) {
    return { ok: false, reason: "invalid_outputs", detail: `at most ${CASHU_MAX_PROOFS} blinded messages per request` };
  }
  const { keyset, privateKeys } = buildKeyset();
  const id = keyset.id;
  const signed: CashuBlindSignature[] = [];
  let outputTotal = 0;
  for (const output of input.outputs) {
    if (!output || typeof output !== "object") {
      return { ok: false, reason: "invalid_outputs", detail: "each output must be an object" };
    }
    if (!Number.isSafeInteger(output.amount) || !CASHU_AMOUNTS.includes(output.amount)) {
      return { ok: false, reason: "invalid_outputs", detail: `amount ${String(output.amount)} is not a supported denomination` };
    }
    if (output.id !== id) {
      return { ok: false, reason: "invalid_outputs", detail: "output names a different keyset" };
    }
    const B_ = parsePointHex(output.B_);
    if (!B_) return { ok: false, reason: "invalid_outputs", detail: "B_ is not a valid non-identity curve point" };
    outputTotal += output.amount;
    const scalar = privateKeys.get(output.amount)!;
    signed.push({ amount: output.amount, id, C_: pointToHex(B_.multiply(scalar)) });
  }
  /**
   * The mint must sign exactly the value the deposit paid, never a larger set the client asked for. Without this
   * check a 1 micro-USD deposit could mint a token covering any endpoint price (or fund unlimited calls) because the
   * redeem path only requires `total >= priceMicroUsd`.
   */
  if (outputTotal !== input.amountMicroUsd) {
    return {
      ok: false,
      reason: "invalid_outputs",
      detail: `outputs sum to ${outputTotal} micro-USD, but the deposit paid ${input.amountMicroUsd} micro-USD`,
    };
  }

  const verification = await input.verifyDeposit();
  if (!verification.ok) {
    return { ok: false, reason: "deposit_refused", detail: verification.reason };
  }
  const deposit = await input.store.recordDeposit({
    rail: "cashu",
    endpoint_slug: input.endpointSlug,
    amount_micro_usd: input.amountMicroUsd,
    transaction: verification.transaction,
    payer: verification.payer,
    ...(input.now ? { issued_at: input.now.toISOString() } : {}),
  });
  if (!deposit.ok) {
    return { ok: false, reason: "issuance_failed", detail: `the deposit record could not be written (${deposit.reason})` };
  }
  return { ok: true, promises: signed, depositId: deposit.deposit.deposit_id };
}

export function serializeCashuToken(proofs: CashuProof[], memo?: string): string {
  const payload: CashuTokenPayload = {
    token: [{ mint: CASHU_MINT_URL, proofs }],
    unit: CASHU_UNIT,
    ...(memo ? { memo } : {}),
  };
  return `cashuA${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;
}

export type ParseCashuResult =
  | { ok: true; payload: CashuTokenPayload; proofs: CashuProof[]; mint: string }
  | { ok: false; reason: string; detail: string };

export function parseCashuToken(raw: string): ParseCashuResult {
  const text = raw.trim().replace(/^cashu:/, "");
  if (!text.startsWith("cashuA")) {
    return { ok: false, reason: "invalid_token", detail: "a Cashu v3 token must start with cashuA" };
  }
  let parsed: unknown;
  try {
    const decoded = Buffer.from(text.slice(6), "base64url").toString("utf8");
    parsed = JSON.parse(decoded);
  } catch {
    return { ok: false, reason: "invalid_token", detail: "the cashuA payload is not base64url JSON" };
  }
  const payload = parsed as Partial<CashuTokenPayload> | null;
  if (!payload || !Array.isArray(payload.token) || payload.token.length === 0) {
    return { ok: false, reason: "invalid_token", detail: "the token carries no mint entry" };
  }
  if (payload.unit !== undefined && payload.unit !== CASHU_UNIT) {
    return { ok: false, reason: "invalid_token", detail: `unit must be ${CASHU_UNIT}` };
  }
  const proofs: CashuProof[] = [];
  const seenSecrets = new Set<string>();
  let mint = "";
  for (const entry of payload.token) {
    if (!entry || typeof entry !== "object" || typeof (entry as { mint?: unknown }).mint !== "string") {
      return { ok: false, reason: "invalid_token", detail: "a token entry is missing its mint URL" };
    }
    if (!mint) mint = (entry as { mint: string }).mint;
    const entryProofs = (entry as { proofs?: unknown }).proofs;
    if (!Array.isArray(entryProofs)) {
      return { ok: false, reason: "invalid_token", detail: "a token entry has no proofs array" };
    }
    for (const proof of entryProofs) {
      if (!proof || typeof proof !== "object") {
        return { ok: false, reason: "invalid_token", detail: "a proof is not an object" };
      }
      const p = proof as Record<string, unknown>;
      if (!Number.isSafeInteger(p.amount) || (p.amount as number) <= 0) {
        return { ok: false, reason: "invalid_token", detail: "a proof has an invalid amount" };
      }
      if (typeof p.id !== "string" || typeof p.secret !== "string" || !p.secret || typeof p.C !== "string") {
        return { ok: false, reason: "invalid_token", detail: "a proof is missing id, secret or C" };
      }
      if (seenSecrets.has(p.secret)) {
        return { ok: false, reason: "invalid_token", detail: "the token repeats a proof secret" };
      }
      seenSecrets.add(p.secret);
      proofs.push({ amount: p.amount as number, id: p.id, secret: p.secret, C: p.C });
    }
  }
  if (proofs.length === 0) return { ok: false, reason: "invalid_token", detail: "the token has no proofs" };
  if (proofs.length > CASHU_MAX_PROOFS) {
    return { ok: false, reason: "invalid_token", detail: `the token carries more than ${CASHU_MAX_PROOFS} proofs` };
  }
  return { ok: true, payload: payload as CashuTokenPayload, proofs, mint };
}

export type CashuRedemptionResult =
  | { ok: true; rail: "cashu"; amountMicroUsd: number; proofs: number }
  | {
      ok: false;
      reason:
        | "invalid_token"
        | "insufficient_amount"
        | "token_already_spent"
        | "store_unavailable";
      detail: string;
    };

/**
 * Seller side: verify every proof against the keyset, require the token to cover the endpoint's price, and mark each
 * proof's secret hash spent atomically. Any invalid proof or already-spent secret refuses the whole token.
 */
export async function redeemCashuToken(
  rawToken: string,
  deps: { store: PrivateRailStore; endpointSlug: string; priceMicroUsd: number; now?: Date },
): Promise<CashuRedemptionResult> {
  const parsed = parseCashuToken(rawToken);
  if (!parsed.ok) return { ok: false, reason: "invalid_token", detail: parsed.detail };

  const { keyset, privateKeys } = buildKeyset();
  const id = keyset.id;
  let total = 0;
  const nullifiers: string[] = [];
  for (const proof of parsed.proofs) {
    if (!CASHU_AMOUNTS.includes(proof.amount)) {
      return { ok: false, reason: "invalid_token", detail: `unsupported proof amount ${proof.amount}` };
    }
    if (!privateKeys.has(proof.amount)) {
      return { ok: false, reason: "invalid_token", detail: "proof names an unknown denomination" };
    }
    if (proof.id !== id) {
      return { ok: false, reason: "invalid_token", detail: "proof names a different keyset" };
    }
    const C = parsePointHex(proof.C);
    if (!C) return { ok: false, reason: "invalid_token", detail: "a proof signature is not a valid curve point" };
    const Y = cashuHashToCurve(proof.secret);
    const expected = Y.multiply(privateKeys.get(proof.amount)!);
    if (!C.equals(expected)) {
      return { ok: false, reason: "invalid_token", detail: "a proof does not verify under this mint key" };
    }
    total += proof.amount;
    nullifiers.push(`cashu:${createHash("sha256").update(proof.secret, "utf8").digest("hex")}`);
  }

  if (total < deps.priceMicroUsd) {
    return {
      ok: false,
      reason: "insufficient_amount",
      detail: `the token covers ${total} micro-USD; this endpoint costs ${deps.priceMicroUsd} micro-USD`,
    };
  }

  const spent = await deps.store.markSpent(
    nullifiers.map((nullifier) => ({ nullifier, rail: "cashu" as const, endpoint_slug: deps.endpointSlug })),
    deps.now?.toISOString(),
  );
  if (!spent.ok) {
    return spent.reason === "already_spent"
      ? {
          ok: false,
          reason: "token_already_spent",
          detail: "a proof in this token has already been spent; a replay is refused",
        }
      : { ok: false, reason: "store_unavailable", detail: spent.detail };
  }
  return { ok: true, rail: "cashu", amountMicroUsd: total, proofs: parsed.proofs.length };
}
