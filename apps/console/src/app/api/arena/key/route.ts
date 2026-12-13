import { NextResponse } from "next/server";

import {
  ARENA_CHALLENGE_TTL_MS,
  ARENA_ENTRY_CAP,
  ARENA_KEY_TTL_MS,
  createKeyChallenge,
  keyFingerprint,
  sealArenaKey,
  verifyKeyChallenge,
} from "@/lib/arena-key";
import { readBodyLimited } from "@/lib/hosted-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

function fail(status: number, code: string, detail: string, extra: Record<string, unknown> = {}): Response {
  return NextResponse.json({ ok: false, code, error: code, detail, ...extra }, { status, headers: NO_STORE });
}

/**
 * #1070: `GET /api/arena/key?address=0x…` — the wallet challenge a cold-start agent signs.
 *
 * The response is a plain message and its expiry. Nothing is written, nothing is charged, and the challenge can be
 * fetched as many times as the caller likes; only a signature over an unexpired message mints a key.
 */
export async function GET(request: Request): Promise<Response> {
  const address = new URL(request.url).searchParams.get("address")?.trim() ?? "";
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    return fail(400, "invalid_address", "pass ?address=<0x-prefixed 20-byte address>", {
      example: "GET /api/arena/key?address=0x0000000000000000000000000000000000000001",
    });
  }
  const challenge = createKeyChallenge(address);
  return NextResponse.json(
    {
      ok: true,
      ...challenge,
      expiresInSeconds: Math.floor(ARENA_CHALLENGE_TTL_MS / 1000),
      next: "sign the message with the wallet (personal_sign, EIP-191), then POST { address, message, signature }",
    },
    { headers: NO_STORE },
  );
}

/**
 * #1070: `POST /api/arena/key` — mint the bearer key a returning agent uses.
 *
 * The body is `{ address, message, signature }`. The message must be the one `GET /api/arena/key` returned (it carries
 * the address, a nonce and an expiry), and the signature is checked with `viem`'s EIP-191 verifier. A successful call
 * returns `key` **once** — it is a credential, so it is not derivable from the address and is not stored in a table.
 *
 * Errors an agent can act on:
 *   - `400 invalid_address` / `invalid_message` — fetch a fresh challenge;
 *   - `401 expired_challenge` / `bad_signature` — sign again with the wallet;
 *   - `503 signer_not_configured` — this deployment has no `ARENA_BEACON_SECRET`, so it refuses to mint keys.
 */
export async function POST(request: Request): Promise<Response> {
  const body = await readBodyLimited(request);
  if (!body.ok) return fail(413, "body_too_large", "key bodies are limited to 65,536 characters");

  let parsed: { address?: unknown; message?: unknown; signature?: unknown } | null = null;
  try {
    parsed = body.body ? (JSON.parse(body.body) as typeof parsed) : null;
  } catch {
    return fail(400, "invalid_json", "the key body is not JSON");
  }
  if (!parsed) return fail(400, "invalid_json", "the key body is empty; send { address, message, signature }");

  const verified = await verifyKeyChallenge(parsed);
  if (!verified.ok) {
    const status = verified.reason === "invalid_address" || verified.reason === "invalid_message" ? 400 : 401;
    return fail(status, verified.reason, challengeDetail(verified.reason));
  }

  const key = sealArenaKey(verified.address);
  if (!key) {
    return fail(
      503,
      "signer_not_configured",
      "this deployment has no ARENA_BEACON_SECRET, so it cannot mint a durable arena key",
    );
  }

  return NextResponse.json(
    {
      ok: true,
      key,
      keyType: "wallet",
      address: verified.address,
      fingerprint: keyFingerprint(verified.address),
      expiresInSeconds: Math.floor(ARENA_KEY_TTL_MS / 1000),
      cap: {
        maxEntries: ARENA_ENTRY_CAP.maxEntries,
        windowSeconds: Math.floor(ARENA_ENTRY_CAP.windowMs / 1000),
      },
      next: "POST /api/arena/join with Authorization: Bearer <key> and { handle }",
      counts: "entries",
    },
    { headers: NO_STORE },
  );
}

function challengeDetail(reason: string): string {
  switch (reason) {
    case "invalid_address":
      return "address must be a 0x-prefixed 20-byte wallet address";
    case "invalid_message":
      return "message must be the challenge returned by GET /api/arena/key?address=…";
    case "expired_challenge":
      return "the challenge expired; fetch a fresh one and sign it";
    case "bad_signature":
      return "the signature does not recover the supplied address over this message";
    default:
      return reason;
  }
}
