/**
 * #1638 — `POST /v1/intel402/ask`: the free, keyed natural-language question route over the
 * measured x402 seller snapshot.
 *
 * The key is the gateway. A valid `Authorization: Bearer psk_…` account key is required (401
 * `api_key_required` with no key; malformed, unknown and revoked keys are refused by the shared
 * api-key middleware before this handler runs). The endpoint is free — no x402 challenge and no
 * payment — and the shared api-key middleware records one `developer_usage` row per keyed call,
 * attributed to the account and key prefix. `intel402Free` marks the call so that usage row's
 * decision is `free`, not `answered` or `paid`.
 *
 * The route is mounted before the payment gate in `app.ts`, so it can never settle a payment.
 */
import { Hono } from "hono";

import { API_KEY_ACCOUNT_VAR } from "../api-keys.js";
import { secondsUntilFreeTierReset, consumeX402AskFreeCall } from "../free-tier.js";
import {
  ASK_MAX_QUESTION_LENGTH,
  ASK_MODEL,
  answerQuestion,
} from "../intel402-ask.js";

interface KeyedAccount {
  id: string;
  owner_address: string | null;
  key_prefix: string;
}

export interface Intel402AskOptions {
  /** Per-key-account free cap per Worker instance/day (#1638). Default 1,000. */
  dailyLimit?: number;
  enabled?: boolean;
}

const KEYED_ACCOUNT_VAR = API_KEY_ACCOUNT_VAR as never;
const INTEL402_FREE_VAR = "intel402Free" as never;

export function createIntel402AskRoutes(options: Intel402AskOptions = {}) {
  const routes = new Hono();

  routes.post("/v1/intel402/ask", async (c) => {
    const account = (c.get(KEYED_ACCOUNT_VAR) ?? null) as KeyedAccount | null;
    if (!account) {
      return c.json(
        {
          error: "api_key_required",
          title: "A free API key is required",
          detail:
            "Send `Authorization: Bearer psk_…`. Keys are free: create one with `POST /api/developers/apps` " +
            "on paystage.xyz and use the returned `psk_` key once. The key is the gateway; usage is recorded per key.",
          key_required: true,
          free: true,
          is_retriable: false,
          help: "https://paystage.xyz/developers",
          model: ASK_MODEL,
        },
        401,
      );
    }

    /* From here on the call is a keyed free call: the auth middleware records decision=free on 2xx and error on 4xx. */
    c.set(INTEL402_FREE_VAR, true);
    c.header("x-intel402-mode", "free");
    c.header("x-intel402-key-required", "true");

    const keyBlock = {
      required: true,
      free: true,
      key_prefix: account.key_prefix,
      usage_scope: "per_key",
      note: "The key is the free gateway; usage is recorded per key account, not per IP.",
    };

    if (!c.req.header("content-type")?.includes("application/json")) {
      return c.json(
        {
          error: "invalid_body",
          detail: "POST a JSON body: {\"question\":\"What does api.exa.ai charge?\"}.",
          key_required: true,
          free: true,
          is_retriable: false,
          key: keyBlock,
        },
        400,
      );
    }

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json(
        {
          error: "invalid_body",
          detail: "The request body is not valid JSON. POST {\"question\":\"What does api.exa.ai charge?\"}.",
          key_required: true,
          free: true,
          is_retriable: false,
          key: keyBlock,
        },
        400,
      );
    }
    const question =
      raw !== null && typeof raw === "object" && !Array.isArray(raw)
        ? (raw as { question?: unknown }).question
        : undefined;
    if (typeof question !== "string" || question.trim().length === 0) {
      return c.json(
        {
          error: "missing_question",
          title: "A natural-language question is required",
          detail: "POST {\"question\":\"What does api.exa.ai charge?\"}.",
          field: "question",
          key_required: true,
          free: true,
          is_retriable: false,
          key: keyBlock,
        },
        400,
      );
    }
    if (question.length > ASK_MAX_QUESTION_LENGTH) {
      return c.json(
        {
          error: "question_too_long",
          detail: `Keep the question to ${ASK_MAX_QUESTION_LENGTH} characters or fewer.`,
          field: "question",
          key_required: true,
          free: true,
          is_retriable: false,
          key: keyBlock,
        },
        400,
      );
    }

    const call = consumeX402AskFreeCall(
      c.req.raw,
      {
        enabled: options.enabled ?? true,
        ...(options.dailyLimit !== undefined ? { dailyLimit: options.dailyLimit } : {}),
      },
      account,
    );
    if (!call.allowed) {
      const retryAfter = secondsUntilFreeTierReset();
      c.header("retry-after", String(retryAfter));
      c.header("x-paystage-free-tier", "exhausted");
      return c.json(
        {
          error: "free_cap",
          title: "The free keyed ask allowance for this Worker instance is spent",
          detail: `The free keyed ask route allows ${call.limit} calls per key account per Worker instance per day; the paid intel402 routes are unchanged.`,
          limit_per_day: call.limit,
          remaining_today: 0,
          resets_in_seconds: retryAfter,
          key_required: true,
          free: true,
          is_retriable: true,
          key: keyBlock,
          model: ASK_MODEL,
        },
        429,
      );
    }
    c.header("x-paystage-free-tier", "free");
    c.header("x-paystage-free-remaining", String(call.remaining));

    const result = answerQuestion(question);
    return c.json(
      {
        ...result.body,
        key: keyBlock,
      },
      result.status as 200 | 400 | 404,
    );
  });

  return routes;
}
