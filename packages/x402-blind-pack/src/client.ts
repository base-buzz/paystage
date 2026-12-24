/**
 * The buyer side: buy a pack with one x402 payment, store the unblinded tokens, and spend
 * one per call through RFC 9577 `Authorization: PrivateToken`.
 *
 * The policy is evaluated against the 402 before any payment payload is created, so an
 * over-cap pack never reaches the wallet's signing step — the same seam as the guard, moved
 * to the one purchase payment where the money now moves.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  AuthorizationHeader,
  TOKEN_TYPES,
  Token,
  TokenChallenge,
  genericBatched,
  publicVerif,
} from "@cloudflare/privacypass-ts";
import {
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  encodePaymentSignatureHeader,
} from "@x402/core/http";
import { evaluatePayment, normalizePaymentRequired } from "@paystage/preflight";
import { parsePolicy } from "@paystage/policy";
import {
  PACK_EXTENSION,
  type PackOffer,
  type PackPaymentClient,
  type PackPaymentRequired,
  type PackPolicyDecision,
  type PackPolicyVerdict,
  type PackReceipt,
  type PaymentPayload,
  type PaymentRequired,
  type TokenStore,
} from "./types.js";

export class PackPolicyRefusalError extends Error {
  readonly verdict: PackPolicyVerdict;
  readonly reasonCodes: string[];
  readonly payTo?: string;
  readonly at: string;

  constructor(decision: PackPolicyDecision) {
    super(
      `@paystage/x402-blind-pack: purchase refused by policy (${decision.verdict}): ${
        decision.reasonCodes.join(", ") || "no reason code"
      }`,
    );
    this.name = "PackPolicyRefusalError";
    this.verdict = decision.verdict;
    this.reasonCodes = decision.reasonCodes;
    this.payTo = decision.payTo;
    this.at = decision.at;
  }
}

export class PackPurchaseError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly body?: unknown;

  constructor(status: number, message: string, code?: string, body?: unknown) {
    super(`@paystage/x402-blind-pack: purchase failed (${status}): ${message}`);
    this.name = "PackPurchaseError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class MemoryTokenStore implements TokenStore {
  private tokens: string[];

  constructor(initial: string[] = []) {
    this.tokens = [...initial];
  }

  add(tokens: string[]): void {
    for (const token of tokens) {
      if (typeof token !== "string" || token.length === 0) throw new Error("token must be a non-empty string");
    }
    this.tokens.push(...tokens);
  }

  take(): string | undefined {
    return this.tokens.shift();
  }

  size(): number {
    return this.tokens.length;
  }

  list(): string[] {
    return [...this.tokens];
  }
}

/**
 * A JSON-file token store for an agent process that wants the bought pack to survive a
 * restart. Writes are atomic (temp file + rename, mode 0600). It is single-process storage;
 * two processes sharing one file need a real queue/lock in front of it.
 */
export class FileTokenStore implements TokenStore {
  constructor(private readonly filePath: string) {}

  private read(): string[] {
    if (!existsSync(this.filePath)) return [];
    const text = readFileSync(this.filePath, "utf8");
    if (text.trim() === "") return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`@paystage/x402-blind-pack: token store ${this.filePath} is not valid JSON`);
    }
    if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === "string" && value.length > 0)) {
      throw new Error(`@paystage/x402-blind-pack: token store ${this.filePath} must be an array of token strings`);
    }
    return parsed;
  }

  private write(tokens: string[]): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    writeFileSync(temp, JSON.stringify(tokens), { encoding: "utf8", mode: 0o600 });
    renameSync(temp, this.filePath);
  }

  add(tokens: string[]): void {
    for (const token of tokens) {
      if (typeof token !== "string" || token.length === 0) throw new Error("token must be a non-empty string");
    }
    this.write([...this.read(), ...tokens]);
  }

  take(): string | undefined {
    const tokens = this.read();
    const token = tokens.shift();
    if (token !== undefined) this.write(tokens);
    return token;
  }

  size(): number {
    return this.read().length;
  }
}

export interface PackClientOptions {
  baseUrl: string;
  packPath?: string;
  paymentClient: PackPaymentClient;
  fetchImpl?: typeof fetch;
  tokenStore?: TokenStore;
  /** Guard policy evaluated against the 402 before the payment payload is created. */
  policy?: unknown;
  /** `pay` (default) allows a `review` verdict to proceed; `refuse` stops it. */
  onReview?: "pay" | "refuse";
  onVerdict?: (decision: PackPolicyDecision) => void;
  /** Defaults to Blind RSA PSSZero (RFC 9578 type 0x0002). */
  mode?: number;
  now?: () => Date;
}

export interface PackPurchaseResult {
  receipt: PackReceipt;
  tokens: number;
  stored: number;
  remaining: number;
  policy?: PackPolicyDecision;
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function decodeBase64url(value: unknown, field: string): Uint8Array {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(`${field} must be base64url without padding`);
  }
  return new Uint8Array(Buffer.from(value, "base64url"));
}

function parseOffer(paymentRequired: PackPaymentRequired): {
  offer: PackOffer;
  challenge: TokenChallenge;
  tokenKey: Uint8Array;
} {
  const raw = paymentRequired.extensions?.[PACK_EXTENSION];
  if (!raw || typeof raw !== "object") {
    throw new Error(`the 402 carry no ${PACK_EXTENSION} extension`);
  }
  const offer = raw as PackOffer;
  if (offer.version !== 1) throw new Error(`unsupported pack offer version ${String(offer.version)}`);
  if (!Number.isSafeInteger(offer.tokens) || offer.tokens < 1) throw new Error("pack offer has no positive token count");
  if (offer.tokenType !== TOKEN_TYPES.BLIND_RSA.value) {
    throw new Error(`unsupported pack token type ${String(offer.tokenType)}; expected Blind RSA (2)`);
  }
  if (typeof offer.issuerName !== "string" || offer.issuerName.length === 0) {
    throw new Error("pack offer has no issuer name");
  }
  const challenge = TokenChallenge.deserialize(decodeBase64url(offer.challenge, "challenge"));
  if (challenge.issuerName !== offer.issuerName) {
    throw new Error("pack offer challenge issuer name disagrees with the offer");
  }
  if (challenge.tokenType !== offer.tokenType) {
    throw new Error("pack offer challenge token type disagrees with the offer");
  }
  const tokenKey = decodeBase64url(offer.tokenKey, "tokenKey");
  return { offer, challenge, tokenKey };
}

export class PackClient {
  private readonly baseUrl: string;
  private readonly packPath: string;
  private readonly paymentClient: PackPaymentClient;
  private readonly fetchImpl: typeof fetch;
  private readonly store: TokenStore;
  private readonly policy: ReturnType<typeof parsePolicy> | undefined;
  private readonly onReview: "pay" | "refuse";
  private readonly onVerdict?: (decision: PackPolicyDecision) => void;
  private readonly mode: number;
  private readonly now: () => Date;

  constructor(options: PackClientOptions) {
    this.baseUrl = options.baseUrl;
    this.packPath = options.packPath ?? "/pack";
    this.paymentClient = options.paymentClient;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.store = options.tokenStore ?? new MemoryTokenStore();
    this.policy = options.policy !== undefined ? parsePolicy(options.policy) : undefined;
    this.onReview = options.onReview ?? "pay";
    this.onVerdict = options.onVerdict;
    this.mode = options.mode ?? publicVerif.BlindRSAMode.PSSZero;
    this.now = options.now ?? (() => new Date());
  }

  private resolveUrl(url: string): string {
    if (/^https?:\/\//i.test(url)) return url;
    return new URL(url, this.baseUrl).toString();
  }

  private async readPaymentRequired(response: Response): Promise<PackPaymentRequired> {
    const header = response.headers.get("payment-required");
    if (header) {
      return decodePaymentRequiredHeader(header) as PackPaymentRequired;
    }
    try {
      return (await response.json()) as PackPaymentRequired;
    } catch {
      throw new PackPurchaseError(response.status, "402 carried no readable payment-required header or body");
    }
  }

  async buyPack(): Promise<PackPurchaseResult> {
    const url = this.resolveUrl(this.packPath);
    const challengeResponse = await this.fetchImpl(url, {
      method: "POST",
      headers: { accept: "application/json" },
    });
    if (challengeResponse.status !== 402) {
      const text = await challengeResponse.text();
      throw new PackPurchaseError(challengeResponse.status, text || "expected a 402 payment offer");
    }
    const paymentRequired = await this.readPaymentRequired(challengeResponse);
    const { offer, challenge, tokenKey } = parseOffer(paymentRequired);

    let policyDecision: PackPolicyDecision | undefined;
    if (this.policy) {
      let result;
      try {
        result = evaluatePayment(normalizePaymentRequired(paymentRequired) as never, this.policy as never);
      } catch (error) {
        throw new PackPurchaseError(
          0,
          `policy evaluation failed, refusing purchase: ${error instanceof Error ? error.message : String(error)}`,
          "policy_evaluation_failed",
        );
      }
      const verdict = result.decision as PackPolicyVerdict;
      const reasonCodes = result.reasons ?? [];
      policyDecision = {
        verdict,
        reasonCodes,
        payTo: paymentRequired.accepts[0]?.payTo,
        at: this.now().toISOString(),
      };
      try {
        this.onVerdict?.(policyDecision);
      } catch {
        // A caller's logger must never decide whether a payment may proceed.
      }
      const refuse = verdict !== "pay" && !(verdict === "review" && this.onReview === "pay");
      if (refuse) throw new PackPolicyRefusalError(policyDecision);
    }

    // Blind the N nonces offline before the wallet signs: one payment covers all of them.
    const clients: publicVerif.Client[] = [];
    const tokenRequests: genericBatched.TokenRequest[] = [];
    for (let i = 0; i < offer.tokens; i += 1) {
      const client = new publicVerif.Client(this.mode as publicVerif.BlindRSAMode);
      const request = await client.createTokenRequest(challenge, tokenKey);
      clients.push(client);
      tokenRequests.push(new genericBatched.TokenRequest(request));
    }
    const batched = new genericBatched.BatchedTokenRequest(tokenRequests);

    let paymentPayload: PaymentPayload;
    try {
      paymentPayload = await this.paymentClient.createPaymentPayload(paymentRequired as PaymentRequired);
    } catch (error) {
      throw new PackPurchaseError(
        0,
        `payment payload creation failed: ${error instanceof Error ? error.message : String(error)}`,
        "payment_creation_failed",
      );
    }

    const paidResponse = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "payment-signature": encodePaymentSignatureHeader(paymentPayload),
      },
      body: JSON.stringify({ tokenRequests: base64url(batched.serialize()) }),
    });

    if (paidResponse.status !== 200) {
      const text = await paidResponse.text();
      let body: unknown = text;
      let code: string | undefined;
      try {
        body = JSON.parse(text);
        if (body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string") {
          code = (body as { error: string }).error;
        }
      } catch {
        // non-JSON error body is kept as text
      }
      throw new PackPurchaseError(paidResponse.status, typeof code === "string" ? code : text, code, body);
    }

    const body = (await paidResponse.json()) as {
      tokens?: unknown;
      tokenResponses?: unknown;
      receipt?: PackReceipt;
    };
    if (body.tokens !== offer.tokens) {
      throw new PackPurchaseError(200, `server returned ${String(body.tokens)} tokens, expected ${offer.tokens}`);
    }
    if (!body.receipt || typeof body.receipt !== "object") {
      throw new PackPurchaseError(200, "server returned no pack receipt");
    }

    const responseBytes = decodeBase64url(body.tokenResponses, "tokenResponses");
    const parsedResponses = genericBatched.GenericBatchTokenResponse.deserialize(responseBytes);
    const responses = [...parsedResponses];
    if (responses.length !== clients.length) {
      throw new PackPurchaseError(
        200,
        `server returned ${responses.length} token responses, expected ${clients.length}`,
      );
    }

    const tokens: string[] = [];
    for (let i = 0; i < responses.length; i += 1) {
      const tokenResponse = responses[i]?.tokenResponse;
      if (!tokenResponse || !(tokenResponse instanceof publicVerif.TokenResponse)) {
        throw new PackPurchaseError(200, `server omitted or mis-typed blind RSA token response #${i}`);
      }
      const token = await clients[i]!.finalize(tokenResponse);
      tokens.push(base64url(token.serialize()));
    }
    await this.store.add(tokens);

    // Read the settlement header when present, so a malformed paid response is visible.
    const settleHeader = paidResponse.headers.get("payment-response");
    if (settleHeader) {
      try {
        decodePaymentResponseHeader(settleHeader);
      } catch {
        throw new PackPurchaseError(200, "server returned an unreadable payment-response header");
      }
    }

    return {
      receipt: body.receipt,
      tokens: tokens.length,
      stored: tokens.length,
      remaining: await this.store.size(),
      policy: policyDecision,
    };
  }

  /** Send one stored token in `Authorization: PrivateToken` and consume it from the store. */
  async spend(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.store.take();
    if (token === undefined) {
      throw new Error("@paystage/x402-blind-pack: no token left in the store; buy a pack first");
    }
    return this.spendToken(token, url, init);
  }

  /** Send a specific serialized token (base64url) without touching the store. */
  async spendToken(token: string, url: string, init: RequestInit = {}): Promise<Response> {
    const bytes = decodeBase64url(token, "token");
    const parsed = Token.deserialize(TOKEN_TYPES.BLIND_RSA, bytes);
    const authorization = new AuthorizationHeader(parsed).toString();
    const headers = new Headers(init.headers);
    headers.set("authorization", authorization);
    return this.fetchImpl(this.resolveUrl(url), { ...init, headers });
  }

  /** Number of unspent tokens in the store. */
  async remaining(): Promise<number> {
    return this.store.size();
  }

  /** The store this client writes to (for persistence tests or explicit token handling). */
  get tokenStore(): TokenStore {
    return this.store;
  }
}
