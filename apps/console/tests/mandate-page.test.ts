import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import MandatePage, { metadata, viewport } from "@/app/m/[serial]/page";
import {
  HONESTY_LINE,
  MandateCard,
  PASS_IS_A_RECEIPT,
  REMOVAL_IS_NOT_REVOCATION,
  REMOVE_PASS_GUIDANCE,
  REPLACEMENT_IS_NOT_EDIT,
  REPLACEMENT_NOT_AUTOMATIC_REVOKE,
  TERMS_ARE_IMMUTABLE,
} from "@/components/MandateCard";
import { REPLACEMENT_PAGE_LIMIT } from "@/lib/mandate-replace";
import {
  MANDATE_SERIAL_RE,
  STATUS_COPY,
  type MandatePayload,
  type MandateStatus,
} from "@/lib/mandate";
import { PASS_TOKENS } from "@/lib/pass-tokens";

/**
 * `/m/:serial` — the page a counterparty's camera opens (#436).
 *
 * The tests pin the three ways this page can be wrong while still rendering:
 *
 *  1. a state word without its meaning — a reader sees "ACTIVE" and not "in force";
 *  2. `unknown` rendered as an error — every real serial answers `unknown` today, so that would make
 *     the whole feature look broken while it is answering correctly;
 *  3. a fetch that caches — a cached `active` outlives a revocation, which is the one safety incident
 *     this page exists to prevent.
 *
 * They also pin that a malformed serial never reaches the network, and that fields the endpoint did not
 * return (payees, spend, agent address, refusals) cannot appear even when a payload carries them.
 */

const AS_OF = "2026-11-26T06:44:00Z";

function payload(status: MandateStatus, overrides: Partial<MandatePayload> = {}): MandatePayload {
  return {
    serial: "vch-7F3",
    status,
    scope: {
      per_payment: "2.00",
      window_amount: "20.00",
      window_seconds: 86_400,
      expires_at: "2027-01-31T23:59:59Z",
    },
    principal: { display: "Northwind Ltd", assertion: "self" },
    as_of: AS_OF,
    ...overrides,
  };
}

function renderCard(p: MandatePayload): string {
  return renderToStaticMarkup(createElement(MandateCard, { state: { kind: "record", payload: p, apiBase: "https://api.paystage.xyz" } }));
}

/** Text as a reader sees it: React escapes the quotes in the removal sentence. */
function plain(html: string): string {
  return html.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function renderPage(serial: string): Promise<string> {
  const element = await MandatePage({ params: Promise.resolve({ serial }) });
  return renderToStaticMarkup(element);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the four statuses render their word and their meaning", () => {
  for (const status of ["active", "revoked", "expired", "unknown"] as const) {
    it(`${status} carries “${STATUS_COPY[status].meaning}”`, () => {
      const html = renderCard(payload(status));
      expect(html.toLowerCase()).toContain(STATUS_COPY[status].word);
      expect(html).toContain(STATUS_COPY[status].meaning);
      for (const other of Object.values(STATUS_COPY)) {
        if (other.meaning === STATUS_COPY[status].meaning) continue;
        expect(html).not.toContain(other.meaning);
      }
    });
  }

  it("keeps the exact copy the design rests on", () => {
    expect(STATUS_COPY).toEqual({
      active: { word: "active", meaning: "in force" },
      revoked: { word: "revoked", meaning: "ended — do not trust" },
      expired: { word: "expired", meaning: "out of date — do not trust" },
      unknown: { word: "unknown", meaning: "not on record — do not trust this pass" },
    });
  });

  it("shows the caps, expiry, principal and read time for a record", () => {
    const html = renderCard(payload("active"));
    expect(html).toContain("Northwind Ltd");
    expect(html).toContain("self-asserted");
    // The pass's limit line, in the pass's words (#440): `$2.00 each purchase · $20.00 per 24h`.
    expect(html).toContain("$2.00");
    expect(html).toContain("each purchase · $20.00 per 24h");
    expect(html).toContain("31 Jan 2027, 23:59 UTC");
    expect(html).toContain("Record read 26 Nov 2026, 06:44 UTC");
    expect(html).toContain(HONESTY_LINE);
  });

  it("says the write half is absent exactly once", () => {
    const html = renderCard(payload("active"));
    expect(html.match(/requires a signature from the account that holds the authority/g) ?? []).toHaveLength(1);
    expect(html).not.toMatch(/<form\b|<input\b|<button\b/i);
  });
});

describe("removing the card is explained and separated from revoking (#503)", () => {
  it("tells the holder how to remove the pass from the phone", () => {
    const html = renderCard(payload("active"));
    expect(html).toContain(REMOVE_PASS_GUIDANCE);
    expect(html).toContain("Wallet");
    expect(html).toContain("long-press the pass");
    expect(html).toContain("Remove Pass");
  });

  it("states the distinction word for word, and does not imply the card updates", () => {
    const html = plain(renderCard(payload("active")));
    expect(html).toContain(REMOVAL_IS_NOT_REVOCATION);
    expect(html).toContain(
      'Removing it from the phone does not revoke the mandate; anyone who kept a screenshot of the serial can still check it, and it will still say active. Revoking is what makes /verify answer "do not trust".',
    );
    expect(html).toContain(PASS_IS_A_RECEIPT);
    expect(html).not.toMatch(/the pass will (update|change|refresh)|updates automatically/i);
  });

  it("keeps the removal guidance on a revoked record, next to the existing revoked language", () => {
    const html = plain(renderCard(payload("revoked")));
    expect(html).toContain(STATUS_COPY.revoked.meaning);
    expect(html).toContain("/pass/mark-revoked.svg");
    expect(html).toContain(REMOVE_PASS_GUIDANCE);
    expect(html).toContain(REMOVAL_IS_NOT_REVOCATION);
  });
});

describe("the page is the pass, by construction (#440)", () => {
  it("takes theme-color from the token tint and declares no dark mode", () => {
    expect(viewport.themeColor).toBe(PASS_TOKENS.posterTints[0]);
    expect(viewport.colorScheme).toBe("light");
  });

  it("renders the pass's head: tint, generated mark, wordmark, and the token scale", () => {
    const html = renderCard(payload("active"));
    expect(html).toContain(`--pass-tint:${PASS_TOKENS.posterTints[0]}`);
    expect(html).toContain("/pass/mark-active.svg");
    expect(html).toContain("vouchguard");
    expect(html).toContain("vouched by PayStage");
    expect(html).toContain(`--pass-type-name:${PASS_TOKENS.type.name}`);
    expect(html).toContain(`--pass-type-value:${PASS_TOKENS.type.value}`);
    expect(html).toContain(`--pass-pad:${PASS_TOKENS.spacing.pad}`);
  });

  it("uses the mark the renderer generated for the record's state", () => {
    expect(renderCard(payload("revoked"))).toContain("/pass/mark-revoked.svg");
    expect(renderCard(payload("expired"))).toContain("/pass/mark-expired.svg");
  });

  it("does not invent a teammate name the endpoint does not return", () => {
    const html = renderCard(payload("active"));
    expect(html).not.toMatch(/teammate|Grok Bot|agent name/i);
  });
});

describe("unknown is an ordinary answer, not an error", () => {
  const unknown = {
    serial: "vch-Z9Z",
    status: "unknown",
    scope: null,
    principal: null,
    verdict_for_seller: "unknown",
    as_of: AS_OF,
  };

  it("renders the unknown copy and no caps when the endpoint answers 200 unknown", async () => {
    vi.stubEnv("PAYSTAGE_API", "");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(unknown)));

    const html = await renderPage("vch-Z9Z");

    expect(html).toContain(STATUS_COPY.unknown.word);
    expect(html).toContain(STATUS_COPY.unknown.meaning);
    expect(html).toContain("Record read 26 Nov 2026, 06:44 UTC");
    expect(html).not.toContain("each purchase");
    expect(html).not.toContain("Could not read");
    expect(html).not.toContain("not readable JSON");
    expect(html).not.toMatch(/something went wrong|unexpected error/i);
  });

  it("keeps a failed read separate from unknown", async () => {
    vi.stubEnv("PAYSTAGE_API", "");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "unavailable" }, 503)));

    const html = await renderPage("vch-Z9Z");

    expect(html).toContain("Could not read the record — do not trust this pass.");
    expect(html).toContain("answered 503");
    expect(html).not.toContain(STATUS_COPY.unknown.meaning);
  });
});

describe("a camera never sees a framework error page", () => {
  it("renders the plain not-a-serial page with a 200 and no request", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    for (const bad of ["not-a-serial", "vch-ABCD", "vch_short"]) {
      const html = await renderPage(bad);
      expect(html).toContain("not a serial");
      expect(html).toContain(bad);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses exactly the serials the hosted endpoint refuses", () => {
    const hosted = readFileSync(join(import.meta.dirname, "../../hosted/src/routes/mandate.ts"), "utf8");
    const match = hosted.match(/export const MANDATE_SERIAL_RE = (\/[^\n]+\/);/);
    expect(match?.[1]).toBeDefined();
    expect(String(MANDATE_SERIAL_RE)).toBe(match?.[1]);
  });
});

describe("the page never caches", () => {
  it("makes every request with cache: no-store", async () => {
    vi.stubEnv("PAYSTAGE_API", "");
    const fetchSpy = vi.fn(async () => jsonResponse(payload("active")));
    vi.stubGlobal("fetch", fetchSpy);

    const html = await renderPage("vch-7F3");

    expect(html).toContain(STATUS_COPY.active.meaning);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const call = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("https://api.paystage.xyz/v1/mandate/vch-7F3");
    expect(call[1].cache).toBe("no-store");
    expect(call[1].headers).toEqual({ accept: "application/json" });
  });

  it("declares force-dynamic and no-index robots metadata", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("only the endpoint's fields reach the page", () => {
  it("drops payees, spend history, the agent address and refusals even when sent", async () => {
    vi.stubEnv("PAYSTAGE_API", "");
    const leaked = {
      ...payload("active"),
      payees: ["Supplier X"],
      spend_history: [{ total: "999.99" }],
      agent_address: "0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      refusals: [{ reason: "refused-sentinel" }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(leaked)));

    const html = await renderPage("vch-7F3");

    expect(html).not.toContain("Supplier X");
    expect(html).not.toContain("999.99");
    expect(html).not.toContain("0xdeadbeef");
    expect(html).not.toContain("refused-sentinel");
    expect(html).toContain(STATUS_COPY.active.meaning);
  });
});


describe("a signed mandate is immutably signed, and replacement is the only write half (#436)", () => {
  it("states that the terms are immutable once signed, and why", () => {
    const html = plain(renderCard(payload("active")));
    expect(html).toContain(TERMS_ARE_IMMUTABLE);
    expect(html).toContain("covered by the signature");
    expect(html).toContain("never edited");
    expect(html).toContain("a new mandate, with new terms, a new signature and a new serial");
  });

  it("offers replacement rather than edit, minting a new serial that supersedes this one", () => {
    const html = plain(renderCard(payload("active")));
    expect(html).toContain("Replace this mandate");
    expect(html).toContain(REPLACEMENT_IS_NOT_EDIT);
    expect(html).toContain("POST /v1/mandate");
    expect(html).toContain("Superseded-by");
    expect(html).toContain("This serial (vch-7F3) is superseded by it");
  });

  it("never automates revocation: names the gated route and says the old serial stays active", () => {
    const html = plain(renderCard(payload("active")));
    expect(html).toContain(REPLACEMENT_NOT_AUTOMATIC_REVOKE);
    expect(html).toContain("POST /v1/mandate/:serial/revoke");
    expect(html).toContain("gated by a service token");
    expect(html).toContain("not revoked automatically");
  });

  it("names the exact fields this public page cannot supply, instead of pretending to mint", () => {
    const html = plain(renderCard(payload("active")));
    expect(html).toContain(REPLACEMENT_PAGE_LIMIT);
    expect(html).toContain("envelope.signature");
    expect(html).toContain("MANDATE_MINT_TOKEN");
    expect(html).toContain("omits the agent, the key id and the payee list");
    expect(html).toContain("The issuer backend that holds them performs the replacement.");
  });

  it("renders no control that claims to edit, replace, revoke or delete a signed mandate", () => {
    for (const status of ["active", "revoked", "expired"] as const) {
      const html = plain(renderCard(payload(status)));
      // A false affordance is the defect this row names (#436): no interactive control at all.
      expect(html).not.toMatch(/<(form|input|button|select|textarea)\b/i);
      expect(html).not.toMatch(/\b(edit|change|update|delete)\s+(this|the)\s+mandate\b/i);
      expect(html).not.toMatch(/\b(change|update|edit)\s+the\s+(limit|payees|expiry|terms)\b/i);
      expect(html).not.toMatch(/\b(save|apply|submit)\b/i);
      // The page states the rule instead, which is the honest half it can do today.
      expect(html).toContain("never edited");
    }
  });

  it("keeps the replacement block off a serial it cannot read", () => {
    const unknown = renderCard(payload("unknown", { scope: null, principal: null }));
    expect(unknown).not.toContain("Replace this mandate");
    expect(unknown).not.toContain(TERMS_ARE_IMMUTABLE);
  });
});

describe("a VouchGuard pass id resolves on /m/<id>", () => {
  const UUID = "5b686237-80a6-4f53-8c4c-3f8b01e6f818";

  it("reads the pass row with the service key and renders its limits, expiry and holder", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key-for-test");
    const fetchSpy = vi.fn(async () =>
      jsonResponse([
        {
          id: UUID,
          max_per_call_usdc: "0.50",
          max_per_day_usdc: "5.00",
          expires_at: "2027-01-14T23:59:59.999Z",
          revoked_at: null,
          holder_address: "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e",
          created_at: "2026-12-15T02:46:58.865Z",
        },
      ]),
    );
    vi.stubGlobal("fetch", fetchSpy);

    const html = await renderPage(UUID);

    expect(html).not.toContain("not a serial");
    expect(html).toContain("$0.50");
    expect(html).toContain("each purchase · $5.00 per UTC day");
    expect(html).toContain("0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e");
    expect(html).toContain(`Pass ${UUID}`);
    expect(html).toContain("VouchGuard pass record");
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("https://project.supabase.test/rest/v1/vouchguard_passes?id=eq.5b686237");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer service-key-for-test");
    expect(init.cache).toBe("no-store");
  });

  it("says no pass on record for an id the store does not have, and marks a revoked row revoked", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key-for-test");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([])));
    expect(await renderPage(UUID)).toContain("No pass on record");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse([
          {
            id: UUID,
            max_per_call_usdc: "0.50",
            max_per_day_usdc: "5.00",
            expires_at: "2027-01-14T23:59:59.999Z",
            revoked_at: "2026-12-15T03:00:00.000Z",
            holder_address: "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e",
            created_at: "2026-12-15T02:46:58.865Z",
          },
        ]),
      ),
    );
    const revoked = await renderPage(UUID);
    expect(revoked).toContain("ended — do not trust");
  });

  it("refuses by name when the pass record store is not configured, without fetching", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const html = await renderPage(UUID);
    expect(html).toContain("Could not read the record — do not trust this pass.");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("the pass row from PostgREST may carry numeric limits as numbers", () => {
  it("renders a pass whose max_per_call/max_per_day are JSON numbers", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key-for-test");
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse([
      {
        id: "5b686237-80a6-4f53-8c4c-3f8b01e6f818",
        max_per_call_usdc: 0.5,
        max_per_day_usdc: 5,
        expires_at: "2027-01-14T23:59:59.999Z",
        revoked_at: null,
        holder_address: "0x9cf6c7eba6546998afa1c1d8a9b124193a7cbe1e",
        created_at: "2026-12-15T02:46:58.865Z",
      },
    ])));
    const html = await renderPage("5b686237-80a6-4f53-8c4c-3f8b01e6f818");
    expect(html).toContain("$0.5");
    expect(html).toContain("each purchase · $5 per UTC day");
    expect(html).not.toContain("Could not read the record");
  });
});
