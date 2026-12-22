import "server-only";

import { NextResponse } from "next/server";

import {
  bearerAppKeyFromHeader,
  hashAppKey,
  type DeveloperAccountRow,
} from "@/lib/developer-program";
import { getAccountRowByKeyHash } from "@/lib/developer-store";

/**
 * API-key authentication for the console's property routes (#1636).
 *
 * The hosted Worker authenticates keys in `apps/hosted/src/api-keys.ts`; the arena and mint402 routes
 * live in this Next app, so they read the same `developer_accounts` row by the same SHA-256 hash. A
 * missing header is reported as `absent` so a public page path can keep its anonymous behaviour; a
 * present-but-malformed, unknown or revoked key is refused, never silently treated as anonymous.
 *
 * **The key is identity, not payment.** It names the account, its allowance and its ownership; it
 * never bypasses x402 and it is never money. Every keyed property response repeats that sentence.
 */
export const KEY_IDENTITY_NOT_PAYMENT =
  "The API key is identity, not payment: it identifies the account and its allowance or ownership; x402 stays the payment on paid routes.";

export interface KeyIdentityMeta {
  scope: "account";
  account_id: string;
  key_prefix: string;
  payment: false;
  identity_not_payment: string;
}

export function keyIdentityMeta(
  account: Pick<DeveloperAccountRow, "id" | "key_prefix">,
): KeyIdentityMeta {
  return {
    scope: "account",
    account_id: account.id,
    key_prefix: account.key_prefix,
    payment: false,
    identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
  };
}

export type BearerAccountResult =
  | { state: "absent" }
  | { state: "present"; account: DeveloperAccountRow }
  | { state: "error"; response: NextResponse };

function error(status: number, errorCode: string, detail: string): BearerAccountResult {
  return {
    state: "error",
    response: NextResponse.json(
      {
        ok: false,
        error: errorCode,
        detail,
        identity_not_payment: KEY_IDENTITY_NOT_PAYMENT,
      },
      { status, headers: { "cache-control": "no-store" } },
    ),
  };
}

export async function readBearerAccount(request: Request): Promise<BearerAccountResult> {
  const bearer = bearerAppKeyFromHeader(request.headers.get("authorization"));
  if (bearer.state === "absent") return { state: "absent" };
  if (bearer.state === "malformed") {
    return error(
      401,
      "invalid_api_key",
      "Authorization must be `Bearer psk_` followed by 48 hex characters.",
    );
  }

  const found = await getAccountRowByKeyHash(await hashAppKey(bearer.key));
  if (!found.ok) {
    return error(
      503,
      "api_key_store_unavailable",
      "The API key store is not configured or could not be read; the request was not authenticated.",
    );
  }
  const account = found.value;
  if (!account) {
    return error(401, "invalid_api_key", "No account matches that API key.");
  }
  if (account.revoked_at) {
    return error(401, "revoked_api_key", "That API key has been revoked.");
  }
  return { state: "present", account };
}
