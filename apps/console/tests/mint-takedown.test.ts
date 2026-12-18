import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The registry and takedown store transitively import `server-only`.
vi.mock("server-only", () => ({}));

const { GET: hostedGET, POST: hostedPOST } = await import("@/app/api/hosted/[slug]/route");
const { listHostedEndpoints, readHostedEndpoint } = await import("@/lib/hosted-registry");
const { ReceiptView } = await import("@/app/mint/[id]/ReceiptView");
const { evaluateReceipt } = await import("@/lib/mint/receipt");
const { activeTakedownFor, listActiveTakedowns, createTakedown, restoreTakedown } = await import(
  "@/lib/mint/takedown-store"
);
const {
  composeSuspensionNotice,
  isActiveTakedown,
  parseTakedownRequest,
  publicSuspension,
  suspensionFromResponseBody,
} = await import("@/lib/mint/takedown");

import type { MintRequestRow } from "@/lib/mint/receipt";
import type { TakedownRecord, TakedownRequest } from "@/lib/mint/takedown";

const PAY_TO_A = "0x1111111111111111111111111111111111111111";
const PAY_TO_B = "0x2222222222222222222222222222222222222222";
const SECRET_CONTACT = "abuse-desk-case-99814@example.test";
const SECRET_NOTE = "operator note: complaint copy stored under record id";

const HOSTED = [
  {
    slug: "mint-aaaa",
    price_micro_usd: 10_000,
    handler: "echo",
    pay_to: PAY_TO_A,
    network: "eip155:8453",
    created_at: "2026-12-15T00:00:00.000Z",
  },
  {
    slug: "mint-bbbb",
    price_micro_usd: 2_000_000,
    handler: "json",
    pay_to: PAY_TO_B,
    network: "eip155:8453",
    created_at: "2026-12-15T00:00:00.000Z",
  },
];

function takedown(overrides: Partial<TakedownRecord> = {}): TakedownRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    endpoint_slug: "mint-aaaa",
    requested_by: "Cloudflare Trust & Safety",
    requester_contact: SECRET_CONTACT,
    request_channel: "host",
    received_at: "2026-12-15T06:00:00.000Z",
    demand: "remove the endpoint that resells the source",
    deadline_at: "2026-12-15T12:00:00.000Z",
    action: "suspended",
    reason: "complaint identified this endpoint as reselling the source without authorisation",
    removed: "hosted 402 endpoint /api/hosted/mint-aaaa, its listing entry and its receipt challenge",
    acting_operator: "0x3333333333333333333333333333333333333333",
    acted_at: "2026-12-15T06:05:00.000Z",
    seller_notice: "Your endpoint mint-aaaa was suspended after a complaint. Reply with rights evidence.",
    seller_notified_at: "2026-12-15T06:05:00.000Z",
    seller_notified_via: "receipt_page",
    restored_at: null,
    restored_by: null,
    restore_reason: null,
    notes: SECRET_NOTE,
    ...overrides,
  };
}

const RESTORED_B = takedown({
  id: "22222222-2222-4222-8222-222222222222",
  endpoint_slug: "mint-bbbb",
  requested_by: "Porkbun abuse",
  request_channel: "registrar",
  restored_at: "2026-12-15T06:30:00.000Z",
  restored_by: "0x3333333333333333333333333333333333333333",
  restore_reason: "complainant withdrew",
});

const DECLINED_B = takedown({
  id: "33333333-3333-4333-8333-333333333333",
  endpoint_slug: "mint-bbbb",
  action: "declined",
  removed: "none — complaint declined; no endpoint or listing removed",
  seller_notice: null,
  seller_notified_at: null,
  seller_notified_via: null,
});

const ROW: MintRequestRow = {
  id: "3f2a9c1b-0000-4000-8000-000000000000",
  created_at: "2026-12-15T00:00:00.000Z",
  source_url: "https://example.com/data",
  final_url: "https://example.com/data",
  status_code: 200,
  content_type: "text/html; charset=utf-8",
  title: "Example data",
  bytes: 120,
  endpoint_slug: "mint-aaaa",
  endpoint_url: "https://mint402.xyz/api/hosted/mint-aaaa",
  listing_url: "https://mint402.xyz/operators#endpoint-mint-aaaa",
  price_micro_usd: 10_000,
  price_basis: "p50–p90 basis",
  pay_to: PAY_TO_A,
  network: "eip155:8453",
  first_challenge_status: null,
  first_challenge_header: null,
  first_challenge_at: null,
};

const dirs: string[] = [];

function fixtureFiles(rows: TakedownRecord[] = [takedown(), RESTORED_B, DECLINED_B]) {
  const dir = mkdtempSync(join(tmpdir(), "mint-takedown-"));
  dirs.push(dir);
  const hosted = join(dir, "hosted.json");
  const takedowns = join(dir, "takedowns.json");
  writeFileSync(hosted, JSON.stringify({ endpoints: HOSTED }, null, 2));
  writeFileSync(takedowns, JSON.stringify({ takedowns: rows }, null, 2));
  vi.stubEnv("HOSTED_ENDPOINTS_FILE", hosted);
  vi.stubEnv("MINT_TAKEDOWNS_FILE", takedowns);
  return { dir, hosted, takedowns };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function validRequest(overrides: Partial<TakedownRequest> = {}): TakedownRequest {
  return {
    endpointSlug: "mint-aaaa",
    requestedBy: "Cloudflare Trust & Safety",
    requesterContact: SECRET_CONTACT,
    requestChannel: "host",
    receivedAt: "2026-12-15T06:00:00.000Z",
    demand: "remove the endpoint that resells the source",
    deadlineAt: "2026-12-15T12:00:00.000Z",
    action: "suspended",
    reason: "complaint identified this endpoint as reselling the source without authorisation",
    removed: "hosted 402 endpoint /api/hosted/mint-aaaa, its listing entry and its receipt challenge",
    sellerNotice: "Your endpoint was suspended after a complaint. Reply with rights evidence.",
    sellerNotifiedVia: "receipt_page",
    notes: SECRET_NOTE,
    ...overrides,
  };
}

describe("parseTakedownRequest", () => {
  it("accepts a complete complaint and normalises timestamps and the slug", () => {
    const parsed = parseTakedownRequest({
      endpointSlug: "MINT-AAAA",
      requestedBy: "  Cloudflare Trust & Safety  ",
      requestChannel: "host",
      receivedAt: "2026-12-15T08:00:00+02:00",
      deadlineAt: "2026-12-15T12:00:00Z",
      demand: "remove the endpoint",
      action: "suspended",
      reason: "reselling a source without authorisation",
      removed: "the hosted endpoint, listing entry and receipt challenge",
      sellerNotice: "Your endpoint was suspended.",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.request.endpointSlug).toBe("mint-aaaa");
    expect(parsed.request.requestedBy).toBe("Cloudflare Trust & Safety");
    expect(parsed.request.receivedAt).toBe("2026-12-15T06:00:00.000Z");
    expect(parsed.request.sellerNotifiedVia).toBe("receipt_page");
    expect(parsed.request.notes).toBeNull();
  });

  it("names every missing field the done-when requires, rather than saving a blank record", () => {
    const parsed = parseTakedownRequest({});
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    const errors = parsed.errors.join(" ");
    expect(errors).toContain("endpointSlug");
    expect(errors).toContain("requestedBy");
    expect(errors).toContain("requestChannel");
    expect(errors).toContain("receivedAt");
    expect(errors).toContain("demand");
    expect(errors).toContain("action");
    expect(errors).toContain("reason");
    expect(errors).toContain("removed");
  });

  it("requires a seller notice for a suspension and refuses one on a declined complaint", () => {
    const noNotice = parseTakedownRequest({
      ...validRequest(),
      sellerNotice: null,
    });
    expect(noNotice.ok).toBe(false);
    if (!noNotice.ok) expect(noNotice.errors.join(" ")).toContain("sellerNotice");

    const declined = parseTakedownRequest({
      ...validRequest(),
      action: "declined",
      removed: "none — complaint declined; no endpoint or listing removed",
      sellerNotice: null,
      sellerNotifiedVia: null,
    });
    expect(declined.ok).toBe(true);
    if (!declined.ok) return;
    expect(declined.request.action).toBe("declined");
    expect(declined.request.sellerNotice).toBeNull();
    expect(declined.request.sellerNotifiedVia).toBeNull();

    const declinedWithVia = parseTakedownRequest({
      ...validRequest(),
      action: "declined",
      removed: "none",
      sellerNotice: null,
      sellerNotifiedVia: "receipt_page",
    });
    expect(declinedWithVia.ok).toBe(false);
    if (!declinedWithVia.ok) expect(declinedWithVia.errors.join(" ")).toContain("only valid for a suspended action");
  });

  it("rejects an invalid deadline and an unknown channel", () => {
    const parsed = parseTakedownRequest({
      ...validRequest(),
      deadlineAt: "tomorrow",
      requestChannel: "friends",
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.join(" ")).toContain("deadlineAt");
    expect(parsed.errors.join(" ")).toContain("requestChannel");
  });
});

describe("the public notice never publishes requester contact or operator notes", () => {
  it("projects a suspension without the private fields", () => {
    const projection = publicSuspension(takedown());
    const json = JSON.stringify(projection);
    expect(json).not.toContain(SECRET_CONTACT);
    expect(json).not.toContain(SECRET_NOTE);
    expect(projection.recordId).toBe("11111111-1111-4111-8111-111111111111");
    expect(projection.removed).toContain("/api/hosted/mint-aaaa");
    expect(projection.sellerNotice).toContain("suspended after a complaint");
  });

  it("puts who asked, when, what was removed and why into the seller sentence", () => {
    const sentence = composeSuspensionNotice(takedown());
    expect(sentence).toContain("Cloudflare Trust & Safety");
    expect(sentence).toContain("2026-12-15T06:00:00.000Z");
    expect(sentence).toContain("Removed:");
    expect(sentence).toContain("Reason:");
    expect(sentence).toContain("Takedown record 11111111-1111-4111-8111-111111111111");
    expect(sentence).not.toContain(SECRET_CONTACT);
    expect(sentence).not.toContain(SECRET_NOTE);
  });

  it("parses the 451 body the hosted route serves, including suspended_at as acted_at", () => {
    const parsed = suspensionFromResponseBody(
      {
        ok: false,
        error: "endpoint_suspended",
        slug: "mint-aaaa",
        notice_id: "11111111-1111-4111-8111-111111111111",
        suspended_at: "2026-12-15T06:05:00.000Z",
        requested_by: "Cloudflare Trust & Safety",
        request_channel: "host",
        received_at: "2026-12-15T06:00:00.000Z",
        deadline_at: "2026-12-15T12:00:00.000Z",
        reason: "reselling a source without authorisation",
        removed: "the hosted endpoint, listing entry and receipt challenge",
        seller_notice: "Your endpoint was suspended.",
      },
      "2026-12-15T07:00:00.000Z",
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.actedAt).toBe("2026-12-15T06:05:00.000Z");
    expect(parsed?.sellerNotice).toBe("Your endpoint was suspended.");
    expect(parsed?.detail).toContain("Takedown record 11111111-1111-4111-8111-111111111111");
  });
});

describe("the register is read before and after a complaint, per endpoint", () => {
  it("returns only the active suspension for the named slug", async () => {
    fixtureFiles();

    const active = await activeTakedownFor("mint-aaaa");
    expect(active.ok).toBe(true);
    if (!active.ok) return;
    expect(active.takedown?.id).toBe("11111111-1111-4111-8111-111111111111");

    const restored = await activeTakedownFor("mint-bbbb");
    expect(restored).toEqual({ ok: true, takedown: null });

    const unknown = await activeTakedownFor("mint-cccc");
    expect(unknown).toEqual({ ok: true, takedown: null });
  });

  it("lists exactly the live suspensions", async () => {
    fixtureFiles();
    const listed = await listActiveTakedowns();
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect([...listed.bySlug.keys()]).toEqual(["mint-aaaa"]);
  });

  it("omits the suspended row from the public listing and leaves the others in place", async () => {
    fixtureFiles();
    const listed = await listHostedEndpoints();
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.source).toBe("file");
    expect(listed.rows.map((row) => row.slug)).toEqual(["mint-bbbb"]);
    expect(listed.rows[0]?.price_micro_usd).toBe(2_000_000);
    expect(listed.rows[0]?.pay_to).toBe(PAY_TO_B);

    const read = await readHostedEndpoint("mint-aaaa");
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.endpoint?.slug).toBe("mint-aaaa");
  });

  it("fails closed when the takedown register cannot be read", async () => {
    fixtureFiles();
    vi.stubEnv("MINT_TAKEDOWNS_FILE", "/definitely/not/here/takedowns.json");

    const one = await activeTakedownFor("mint-aaaa");
    expect(one).toEqual({ ok: false, reason: "unreadable" });

    const listed = await listHostedEndpoints();
    expect(listed).toEqual({ ok: false, reason: "unreadable" });
  });

  it("lets one endpoint be suspended and restored while the other row is untouched", async () => {
    const { hosted } = fixtureFiles([]);
    const before = readFileSync(hosted, "utf8");
    const now = new Date("2026-12-15T06:05:00.000Z");

    const created = await createTakedown(validRequest(), "0x3333333333333333333333333333333333333333", now);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.row.endpoint_slug).toBe("mint-aaaa");
    expect(created.row.acting_operator).toBe("0x3333333333333333333333333333333333333333");
    expect(created.row.seller_notified_at).toBe("2026-12-15T06:05:00.000Z");
    expect(created.row.seller_notified_via).toBe("receipt_page");

    const live = await activeTakedownFor("mint-aaaa");
    expect(live.ok).toBe(true);
    if (live.ok) expect(live.takedown?.id).toBe(created.row.id);
    expect(await activeTakedownFor("mint-bbbb")).toEqual({ ok: true, takedown: null });
    expect(readFileSync(hosted, "utf8")).toBe(before);

    const duplicate = await createTakedown(validRequest(), "0x3333333333333333333333333333333333333333", now);
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.reason).toBe("conflict");

    const restored = await restoreTakedown(
      created.row.id,
      "0x3333333333333333333333333333333333333333",
      "seller provided licence evidence",
      new Date("2026-12-15T06:30:00.000Z"),
    );
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.row.restored_at).toBe("2026-12-15T06:30:00.000Z");
    expect(restored.row.restore_reason).toBe("seller provided licence evidence");
    expect(await activeTakedownFor("mint-aaaa")).toEqual({ ok: true, takedown: null });
    expect(readFileSync(hosted, "utf8")).toBe(before);
  });

  it("can record a declined complaint without suspending the endpoint", async () => {
    fixtureFiles([]);
    const created = await createTakedown(
      validRequest({
        action: "declined",
        removed: "none — complaint declined; no endpoint or listing removed",
        sellerNotice: null,
        sellerNotifiedVia: null,
      }),
      "0x3333333333333333333333333333333333333333",
      new Date("2026-12-15T06:10:00.000Z"),
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.row.action).toBe("declined");
    expect(created.row.seller_notice).toBeNull();
    expect(await activeTakedownFor("mint-aaaa")).toEqual({ ok: true, takedown: null });
    const listed = await listHostedEndpoints();
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.rows.map((row) => row.slug)).toEqual(["mint-aaaa", "mint-bbbb"]);
  });
});

describe("/api/hosted/<slug> against the register", () => {
  it("answers 451 for the suspended slug with the recorded notice", async () => {
    fixtureFiles();
    const res = await hostedGET(new Request("https://mint402.xyz/api/hosted/mint-aaaa"), {
      params: Promise.resolve({ slug: "mint-aaaa" }),
    });
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(451);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("x-takedown-id")).toBe("11111111-1111-4111-8111-111111111111");
    expect(body.error).toBe("endpoint_suspended");
    expect(body.notice_id).toBe("11111111-1111-4111-8111-111111111111");
    expect(body.requested_by).toBe("Cloudflare Trust & Safety");
    expect(body.request_channel).toBe("host");
    expect(body.received_at).toBe("2026-12-15T06:00:00.000Z");
    expect(body.deadline_at).toBe("2026-12-15T12:00:00.000Z");
    expect(body.reason).toContain("reselling");
    expect(body.removed).toContain("/api/hosted/mint-aaaa");
    expect(body.seller_notice).toContain("suspended after a complaint");
    expect(JSON.stringify(body)).not.toContain(SECRET_CONTACT);
    expect(JSON.stringify(body)).not.toContain(SECRET_NOTE);
  });

  it("refuses a paid POST to the suspended slug before payment can buy an answer", async () => {
    fixtureFiles();
    const res = await hostedPOST(
      new Request("https://mint402.xyz/api/hosted/mint-aaaa", {
        method: "POST",
        headers: { "content-type": "application/json", "payment-signature": "fake-signature" },
        body: JSON.stringify({ hello: "world" }),
      }),
      { params: Promise.resolve({ slug: "mint-aaaa" }) },
    );
    expect(res.status).toBe(451);
    expect(((await res.json()) as Record<string, unknown>).error).toBe("endpoint_suspended");
  });

  it("leaves the other endpoint answering its own 402 challenge", async () => {
    fixtureFiles();
    const res = await hostedGET(new Request("https://mint402.xyz/api/hosted/mint-bbbb"), {
      params: Promise.resolve({ slug: "mint-bbbb" }),
    });
    const body = (await res.json()) as Record<string, unknown>;

    expect(res.status).toBe(402);
    const header = res.headers.get("payment-required");
    expect(header).toBeTruthy();
    const decoded = decodePaymentRequiredHeader(header!);
    expect(decoded.resource.url).toBe("https://mint402.xyz/api/hosted/mint-bbbb");
    const accept = decoded.accepts[0]!;
    expect(accept.amount).toBe("2000000");
    expect(accept.payTo.toLowerCase()).toBe(PAY_TO_B);
    expect(body.price_micro_usd).toBe(2_000_000);
    expect(body.handler).toBe("json");
  });
});

describe("receipt page on a suspended endpoint", () => {
  it("stops before the wire and prints the suspension notice with no receipt", async () => {
    const fetchSpy = vi.fn(async () => new Response("should not be called", { status: 402 }));
    const outcome = await evaluateReceipt(ROW, {
      fetch: fetchSpy as unknown as typeof fetch,
      takedown: { ok: true, takedown: takedown() },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("suspended");
    expect(outcome.status).toBe(451);
    expect(outcome.checkedAt).toBeTruthy();
    expect(outcome.suspension?.recordId).toBe("11111111-1111-4111-8111-111111111111");
    expect(outcome.detail).toContain("Removed:");
    expect(outcome.detail).toContain("Your endpoint mint-aaaa was suspended after a complaint.");
    expect(outcome.detail).not.toContain(SECRET_CONTACT);
    expect(outcome.detail).not.toContain(SECRET_NOTE);

    const markup = renderToStaticMarkup(createElement(ReceiptView, { row: ROW, outcome }));
    expect(markup).toContain("No receipt was issued");
    expect(markup).toContain("This endpoint is suspended");
    expect(markup).toContain("11111111-1111-4111-8111-111111111111");
    expect(markup).toContain("Your endpoint mint-aaaa was suspended after a complaint.");
    expect(markup).not.toContain("..");
    expect(markup).not.toContain(SECRET_CONTACT);
    expect(markup).not.toContain(SECRET_NOTE);
    expect(markup).not.toContain("PAYMENT-REQUIRED");
  });

  it("issues no receipt when the register cannot be read", async () => {
    const fetchSpy = vi.fn(async () => new Response("should not be called", { status: 402 }));
    const outcome = await evaluateReceipt(ROW, {
      fetch: fetchSpy as unknown as typeof fetch,
      takedown: { ok: false, reason: "unreadable" },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("suspension_unreadable");
    expect(outcome.detail).toContain("takedown register could not be read");
  });

  it("recognises a 451 from the wire as a suspension, not an unreadable challenge", async () => {
    const outcome = await evaluateReceipt(ROW, {
      fetch: (async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: "endpoint_suspended",
            slug: "mint-aaaa",
            notice_id: "11111111-1111-4111-8111-111111111111",
            suspended_at: "2026-12-15T06:05:00.000Z",
            requested_by: "Cloudflare Trust & Safety",
            request_channel: "host",
            received_at: "2026-12-15T06:00:00.000Z",
            reason: "reselling a source without authorisation",
            removed: "the hosted endpoint, listing entry and receipt challenge",
            seller_notice: "Your endpoint was suspended.",
          }),
          { status: 451, headers: { "content-type": "application/json" } },
        )) as unknown as typeof fetch,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("suspended");
    expect(outcome.suspension?.actedAt).toBe("2026-12-15T06:05:00.000Z");
  });

  it("does not treat a declined record as a suspension", () => {
    expect(isActiveTakedown(DECLINED_B)).toBe(false);
    expect(isActiveTakedown(RESTORED_B)).toBe(false);
    expect(isActiveTakedown(takedown())).toBe(true);
  });
});

describe("the register and escalation contacts exist before the first complaint", () => {
  it("ships the pre-created table, one-live-suspension index and RLS", () => {
    const sql = readFileSync(new URL("../sql/mint_takedowns.sql", import.meta.url), "utf8");
    expect(sql).toContain("create table if not exists public.mint_takedowns");
    expect(sql).toContain("references public.hosted_endpoints(slug)");
    expect(sql).toContain("create unique index if not exists mint_takedowns_one_active_per_endpoint");
    expect(sql).toContain("where action = 'suspended' and restored_at is null");
    expect(sql).toContain("alter table public.mint_takedowns enable row level security");
    expect(sql).toContain("requested_by text not null");
    expect(sql).toContain("received_at timestamptz not null");
    expect(sql).toContain("removed text not null");
    expect(sql).toContain("reason text not null");
  });

  it("writes down host, payment processor and registrar with an owner for each", () => {
    const contacts = readFileSync(new URL("../../../docs/mint402-escalation-contacts.md", import.meta.url), "utf8");
    expect(contacts).toContain("who owns it");
    expect(contacts.toLowerCase()).toContain("cloudflare");
    expect(contacts.toLowerCase()).toContain("coinbase cdp");
    expect(contacts.toLowerCase()).toContain("porkbun");
    expect(contacts).toContain("https://abuse.cloudflare.com/");
    expect(contacts).toContain("docs.cdp.coinbase.com/x402/support/faq");
    expect(contacts).toContain("abuse@porkbun.com");
    expect(contacts.match(/\*\*Operator\*\*/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it("links the runbook to the register, contacts and the reactive-only boundary", () => {
    const runbook = readFileSync(
      new URL("../../../docs/runbooks/mint402-takedown.md", import.meta.url),
      "utf8",
    );
    expect(runbook).toContain("apps/console/sql/mint_takedowns.sql");
    expect(runbook).toContain("../mint402-escalation-contacts.md");
    expect(runbook).toContain("not a moderation queue");
    expect(runbook).toContain("Never suspend by host pattern or a list");
    expect(runbook).toContain("/api/admin/mint/takedowns");
  });
});
