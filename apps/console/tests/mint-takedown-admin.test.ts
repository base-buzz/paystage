import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The admin and hosted routes transitively import `server-only` and the registry helpers.
vi.mock("server-only", () => ({}));

import { GET as adminGET, POST as adminPOST } from "@/app/api/admin/mint/takedowns/route";
import { POST as restorePOST } from "@/app/api/admin/mint/takedowns/[id]/restore/route";
import { GET as hostedGET } from "@/app/api/hosted/[slug]/route";
import { SIWE_SESSION_COOKIE, seal } from "@/lib/siwe/session";

const OPERATOR = "0x1111111111111111111111111111111111111111";
const SECRET = "takedown-admin-test-secret";
const PAY_TO_A = "0x1111111111111111111111111111111111111111";
const PAY_TO_B = "0x2222222222222222222222222222222222222222";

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

const VALID_BODY = {
  endpointSlug: "mint-aaaa",
  requestedBy: "Cloudflare Trust & Safety",
  requesterContact: "abuse form case #7781",
  requestChannel: "host",
  receivedAt: "2026-12-15T06:00:00.000Z",
  deadlineAt: "2026-12-15T12:00:00.000Z",
  demand: "remove the endpoint that resells the source",
  action: "suspended",
  reason: "complaint identified this endpoint as reselling the source without authorisation",
  removed: "hosted 402 endpoint /api/hosted/mint-aaaa, its listing entry and its receipt challenge",
  sellerNotice: "Your endpoint mint-aaaa was suspended after a complaint. Reply with rights evidence.",
  notes: "operator kept the complaint copy under the record id",
};

let dir: string;
let hostedFile: string;
let takedownsFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mint-takedown-admin-"));
  hostedFile = join(dir, "hosted.json");
  takedownsFile = join(dir, "takedowns.json");
  writeFileSync(hostedFile, JSON.stringify({ endpoints: HOSTED }, null, 2));
  writeFileSync(takedownsFile, JSON.stringify({ takedowns: [] }, null, 2));
  vi.stubEnv("HOSTED_ENDPOINTS_FILE", hostedFile);
  vi.stubEnv("MINT_TAKEDOWNS_FILE", takedownsFile);
  vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
  vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function cookie(): Promise<string> {
  const token = await seal(OPERATOR, 3600);
  return `${SIWE_SESSION_COOKIE}=${token}`;
}

function adminRequest(path: string, body: unknown, sessionCookie?: string, method = "POST"): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (sessionCookie) headers.cookie = sessionCookie;
  return new Request(`https://admin.paystage.xyz${path}`, {
    method,
    headers,
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
}

async function hosted(slug: string): Promise<Response> {
  return hostedGET(new Request(`https://mint402.xyz/api/hosted/${slug}`), {
    params: Promise.resolve({ slug }),
  });
}

function rowsInRegister(): Array<Record<string, unknown>> {
  const parsed = JSON.parse(readFileSync(takedownsFile, "utf8")) as { takedowns?: Array<Record<string, unknown>> };
  return parsed.takedowns ?? [];
}

describe("POST /api/admin/mint/takedowns", () => {
  it("refuses an unauthenticated caller and writes nothing", async () => {
    const res = await adminPOST(adminRequest("/api/admin/mint/takedowns", VALID_BODY));
    expect(res.status).toBe(401);
    expect(rowsInRegister()).toHaveLength(0);
  });

  it("enters one record and suspends only that endpoint; other endpoints keep their 402", async () => {
    const beforeHosted = readFileSync(hostedFile, "utf8");
    const res = await adminPOST(adminRequest("/api/admin/mint/takedowns", VALID_BODY, await cookie()));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { ok: boolean; suspended: boolean; record: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.suspended).toBe(true);
    expect(body.record.endpoint_slug).toBe("mint-aaaa");
    expect(body.record.requested_by).toBe("Cloudflare Trust & Safety");
    expect(body.record.request_channel).toBe("host");
    expect(body.record.received_at).toBe("2026-12-15T06:00:00.000Z");
    expect(body.record.deadline_at).toBe("2026-12-15T12:00:00.000Z");
    expect(body.record.demand).toContain("remove the endpoint");
    expect(body.record.reason).toContain("reselling the source");
    expect(body.record.removed).toContain("/api/hosted/mint-aaaa");
    expect(body.record.acting_operator).toBe(OPERATOR);
    expect(body.record.seller_notice).toContain("suspended after a complaint");
    expect(body.record.seller_notified_via).toBe("receipt_page");
    expect(typeof body.record.seller_notified_at).toBe("string");
    expect(body.record.acted_at).toBe(body.record.seller_notified_at);

    const recordId = String(body.record.id);
    const rows = rowsInRegister();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(recordId);
    expect(rows[0]?.endpoint_slug).toBe("mint-aaaa");
    // The hosted-endpoint rows for every endpoint (including the suspended one) are not edited by a takedown.
    expect(readFileSync(hostedFile, "utf8")).toBe(beforeHosted);

    const suspended = await hosted("mint-aaaa");
    expect(suspended.status).toBe(451);
    const notice = (await suspended.json()) as Record<string, unknown>;
    expect(notice.error).toBe("endpoint_suspended");
    expect(notice.notice_id).toBe(recordId);
    expect(notice.seller_notice).toContain("suspended after a complaint");
    expect(suspended.headers.get("x-takedown-id")).toBe(recordId);

    const other = await hosted("mint-bbbb");
    expect(other.status).toBe(402);
    expect(other.headers.get("payment-required")).toBeTruthy();
    expect(((await other.json()) as Record<string, unknown>).handler).toBe("json");

    const readBack = await adminGET(
      adminRequest(`/api/admin/mint/takedowns?endpoint=mint-aaaa`, null, await cookie(), "GET"),
    );
    expect(readBack.status).toBe(200);
    const active = (await readBack.json()) as { active: { id: string } };
    expect(active.active.id).toBe(recordId);
  });

  it("refuses a second live suspension for the same endpoint with 409 and keeps the first row", async () => {
    const session = await cookie();
    const first = await adminPOST(adminRequest("/api/admin/mint/takedowns", VALID_BODY, session));
    expect(first.status).toBe(201);

    const second = await adminPOST(adminRequest("/api/admin/mint/takedowns", VALID_BODY, session));
    expect(second.status).toBe(409);
    const body = (await second.json()) as { error: string; detail: string };
    expect(body.error).toBe("conflict");
    expect(body.detail).toContain("already has a live suspension");
    expect(rowsInRegister()).toHaveLength(1);
  });

  it("records a declined complaint without suspending anything", async () => {
    const session = await cookie();
    const res = await adminPOST(
      adminRequest(
        "/api/admin/mint/takedowns",
        {
          ...VALID_BODY,
          action: "declined",
          removed: "none — complaint declined; no endpoint or listing removed",
          sellerNotice: undefined,
          sellerNotifiedVia: undefined,
        },
        session,
      ),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { suspended: boolean; record: Record<string, unknown> };
    expect(body.suspended).toBe(false);
    expect(body.record.action).toBe("declined");
    expect(body.record.seller_notice).toBeNull();
    expect(body.record.seller_notified_at).toBeNull();

    expect((await hosted("mint-aaaa")).status).toBe(402);
    const listed = await adminGET(adminRequest("/api/admin/mint/takedowns", null, session, "GET"));
    expect(listed.status).toBe(200);
    const listBody = (await listed.json()) as { rows: Array<Record<string, unknown>> };
    expect(listBody.rows).toHaveLength(1);
    expect(listBody.rows[0]?.action).toBe("declined");
  });

  it("refuses a complaint naming an unknown endpoint and never creates a row", async () => {
    const res = await adminPOST(
      adminRequest("/api/admin/mint/takedowns", { ...VALID_BODY, endpointSlug: "mint-zzzz" }, await cookie()),
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe("unknown_endpoint");
    expect(rowsInRegister()).toHaveLength(0);
  });

  it("refuses an incomplete record with the fields the done-when requires", async () => {
    const res = await adminPOST(
      adminRequest("/api/admin/mint/takedowns", { ...VALID_BODY, demand: "", reason: "" }, await cookie()),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { errors: string[] };
    expect(body.errors.join(" ")).toContain("demand");
    expect(body.errors.join(" ")).toContain("reason");
    expect(rowsInRegister()).toHaveLength(0);
  });
});

describe("POST /api/admin/mint/takedowns/<id>/restore", () => {
  it("lifts the suspension with who/when/why recorded, keeps the complaint, and restores only that endpoint", async () => {
    const session = await cookie();
    const created = await adminPOST(adminRequest("/api/admin/mint/takedowns", VALID_BODY, session));
    const body = (await created.json()) as { record: { id: string } };
    const id = body.record.id;
    expect((await hosted("mint-aaaa")).status).toBe(451);

    const res = await restorePOST(
      adminRequest(`/api/admin/mint/takedowns/${id}/restore`, { reason: "complainant withdrew; licence evidence supplied" }, session),
      { params: Promise.resolve({ id }) },
    );
    expect(res.status).toBe(200);
    const restored = (await res.json()) as { record: Record<string, unknown> };
    expect(restored.record.restored_by).toBe(OPERATOR);
    expect(restored.record.restore_reason).toContain("licence evidence");
    expect(typeof restored.record.restored_at).toBe("string");
    expect(restored.record.requested_by).toBe("Cloudflare Trust & Safety");

    const rows = rowsInRegister();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(id);
    expect(rows[0]?.restored_at).toBe(restored.record.restored_at);

    expect((await hosted("mint-aaaa")).status).toBe(402);
    expect((await hosted("mint-bbbb")).status).toBe(402);

    const again = await restorePOST(
      adminRequest(`/api/admin/mint/takedowns/${id}/restore`, { reason: "second restore" }, session),
      { params: Promise.resolve({ id }) },
    );
    expect(again.status).toBe(404);
  });

  it("rejects a reasonless or malformed restore", async () => {
    const session = await cookie();
    const created = await adminPOST(adminRequest("/api/admin/mint/takedowns", VALID_BODY, session));
    const id = ((await created.json()) as { record: { id: string } }).record.id;

    const noReason = await restorePOST(
      adminRequest(`/api/admin/mint/takedowns/${id}/restore`, {}, session),
      { params: Promise.resolve({ id }) },
    );
    expect(noReason.status).toBe(400);

    const badId = await restorePOST(
      adminRequest(`/api/admin/mint/takedowns/not-a-uuid/restore`, { reason: "x" }, session),
      { params: Promise.resolve({ id: "not-a-uuid" }) },
    );
    expect(badId.status).toBe(400);

    const missing = await restorePOST(
      adminRequest(`/api/admin/mint/takedowns/44444444-4444-4444-8444-444444444444/restore`, { reason: "x" }, session),
      { params: Promise.resolve({ id: "44444444-4444-4444-8444-444444444444" }) },
    );
    expect(missing.status).toBe(404);
  });
});
