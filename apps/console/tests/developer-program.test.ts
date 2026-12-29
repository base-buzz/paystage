import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { privateKeyToAccount } from "viem/accounts";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("server-only", () => ({}));

const db = vi.hoisted(() => ({
  configured: true,
  members: [] as Array<{ address: string; created_at: string }>,
  apps: [] as Array<{
    id: string;
    owner_address: string | null;
    property: string;
    name: string;
    key_prefix: string;
    key_hash: string;
    created_at: string;
    claimed_at: string | null;
    rotated_at: string | null;
    revoked_at: string | null;
  }>,
}));

const supa = vi.hoisted(() => ({
  isSupabaseConfigured: vi.fn(),
  selectRowsStrict: vi.fn(),
  upsertRow: vi.fn(),
  insertRow: vi.fn(),
  updateRows: vi.fn(),
}));
vi.mock("@/lib/supabase", () => supa);

import {
  DEVELOPER_PROPERTIES,
  DEVELOPER_PROPERTY_IDS,
  generateAppKey,
  groupAppsByProperty,
  parseAppInput,
  type DeveloperApp,
} from "@/lib/developer-program";
import {
  DEVELOPER_RESOURCES,
  paidResourceCount,
} from "@/lib/developer-resources";
import { SIWE_SESSION_COOKIE, seal } from "@/lib/siwe/session";
import { DeveloperResourceList } from "@/components/developers/DeveloperResourceList";
import { DeveloperAppsView } from "@/components/developers/DeveloperAppsView";
import { GET as membershipGet, POST as membershipPost } from "@/app/api/developers/membership/route";
import { GET as nonceGet } from "@/app/api/siwe/nonce/route";
import { POST as verifyPost } from "@/app/api/siwe/verify/route";
import DeveloperResourcesPage from "@/app/developers/resources/page";
import { GET as appsGet, POST as appsPost } from "@/app/api/developers/apps/route";
import { POST as revokePost } from "@/app/api/developers/apps/[id]/revoke/route";
import { POST as rotatePost } from "@/app/api/developers/apps/[id]/rotate/route";
import { POST as claimPost } from "@/app/api/developers/apps/[id]/claim/route";
import { DELETE as appDelete } from "@/app/api/developers/apps/[id]/route";
import { derivePublicRoutes } from "../../../scripts/check-route-docs.mjs";

/**
 * The developer program (#1171).
 *
 * The persistence tests go through the real routes with an in-memory PostgREST mock, so the cookie
 * and the database are both exercised: a valid cookie without a membership row is not a member, and
 * a key is returned once without ever being stored in plaintext.
 */

const SECRET = "developer-program-test-secret";
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";

function parseEq(query: string, name: string): string | undefined {
  const match = new RegExp(`${name}=eq\\.([^&]+)`).exec(query);
  return match ? decodeURIComponent(match[1]!) : undefined;
}

beforeEach(() => {
  db.configured = true;
  db.members = [];
  db.apps = [];

  supa.isSupabaseConfigured.mockImplementation(() => db.configured);

  supa.selectRowsStrict.mockImplementation(async (table: string, query: string) => {
    if (table === "developer_members") {
      const address = parseEq(query, "address");
      return { ok: true, rows: db.members.filter((row) => row.address === address) };
    }
    if (table === "developer_accounts") {
      const owner = parseEq(query, "owner_address");
      const id = parseEq(query, "id");
      const keyHash = parseEq(query, "key_hash");
      const rows = db.apps
        .filter(
          (row) =>
            (owner === undefined || row.owner_address === owner) &&
            (id === undefined || row.id === id) &&
            (keyHash === undefined || row.key_hash === keyHash),
        )
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((row) => ({ ...row }));
      return { ok: true, rows: /limit=1/.test(query) ? rows.slice(0, 1) : rows };
    }
    return { ok: false, reason: "unreachable" };
  });

  supa.upsertRow.mockImplementation(
    async (table: string, row: Record<string, unknown>) => {
      if (table !== "developer_members") return null;
      const address = String(row.address);
      const existing = db.members.find((candidate) => candidate.address === address);
      if (existing) return { ...existing };
      const saved = { address, created_at: new Date().toISOString() };
      db.members.push(saved);
      return { ...saved };
    },
  );

  supa.insertRow.mockImplementation(async (table: string, row: Record<string, unknown>) => {
    if (table !== "developer_accounts") return { ok: false, reason: "unreachable" };
    if (db.apps.some((candidate) => candidate.id === row.id)) return { ok: false, reason: "conflict" };
    const saved = { ...(row as (typeof db.apps)[number]) };
    db.apps.push(saved);
    return { ok: true, row: { ...saved } };
  });

  supa.updateRows.mockImplementation(
    async (table: string, patch: Record<string, unknown>, filter: string) => {
      if (table !== "developer_accounts") return { ok: false, reason: "unreachable" };
      const id = parseEq(filter, "id");
      const owner = parseEq(filter, "owner_address");
      const onlyAnonymous = /owner_address=is\.null/.test(filter);
      const index = db.apps.findIndex(
        (row) =>
          row.id === id &&
          (owner === undefined || row.owner_address === owner) &&
          (!onlyAnonymous || row.owner_address === null),
      );
      if (index === -1) return { ok: false, reason: "not_found" };
      db.apps[index] = { ...db.apps[index]!, ...(patch as Partial<(typeof db.apps)[number]>) };
      return { ok: true, row: { ...db.apps[index]! } };
    },
  );

  vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function cookieFor(address: string): Promise<string> {
  return seal(address, 3600);
}

function request(
  path: string,
  options: { method?: string; cookie?: string; body?: unknown; authorization?: string; headers?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.cookie) headers.cookie = `${SIWE_SESSION_COOKIE}=${options.cookie}`;
  if (options.authorization) headers.authorization = options.authorization;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);
  return new Request(`https://paystage.xyz${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(body !== undefined ? { body } : {}),
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

describe("developer program inputs and keys", () => {
  it("lists the six public properties and excludes the private admin host", () => {
    expect(DEVELOPER_PROPERTY_IDS).toEqual([
      "paystage.xyz",
      "402board.com",
      "intel402.xyz",
      "the402pump.fun",
      "vouchguard.app",
      "mint402.xyz",
    ]);
  });

  it("never coerces an invalid property or name", () => {
    expect(parseAppInput({ property: "paystage.xyz", name: "  checkout-agent  " })).toEqual({
      ok: true,
      value: { property: "paystage.xyz", name: "checkout-agent" },
    });
    expect(parseAppInput(null)).toEqual({ ok: false, error: "invalid_property" });
    expect(parseAppInput({ property: "evil.example", name: "app" })).toEqual({ ok: false, error: "invalid_property" });
    expect(parseAppInput({ property: "paystage.xyz", name: "" })).toEqual({ ok: false, error: "invalid_name" });
    expect(parseAppInput({ property: "paystage.xyz", name: "   " })).toEqual({ ok: false, error: "invalid_name" });
    expect(parseAppInput({ property: "paystage.xyz", name: "x".repeat(61) })).toEqual({
      ok: false,
      error: "invalid_name",
    });
    expect(parseAppInput({ property: "paystage.xyz", name: "line\nbreak" })).toEqual({
      ok: false,
      error: "invalid_name",
    });
  });

  it("generates a fresh key and stores only its hash", async () => {
    const first = await generateAppKey();
    const second = await generateAppKey();
    expect(first.key).toMatch(/^psk_[0-9a-f]{48}$/);
    expect(first.key).not.toBe(second.key);
    expect(first.prefix).toBe(first.key.slice(0, 12));
    expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.hash).toBe(createHash("sha256").update(first.key).digest("hex"));
    expect(first.hash).not.toContain(first.key);
  });

  it("groups apps by property in the fixed property order, including empty properties", () => {
    const apps: DeveloperApp[] = [
      { id: "a".repeat(24), property: "402board.com", name: "board", key_prefix: "psk_aaaaaaaa", created_at: "2026-12-10T00:00:00.000Z", revoked_at: null },
    ];
    const grouped = groupAppsByProperty(apps);
    expect(grouped).toHaveLength(DEVELOPER_PROPERTIES.length);
    expect(grouped.map((group) => group.property.id)).toEqual([...DEVELOPER_PROPERTY_IDS]);
    expect(grouped.find((group) => group.property.id === "402board.com")!.apps).toHaveLength(1);
    expect(grouped.find((group) => group.property.id === "paystage.xyz")!.apps).toEqual([]);
  });
});

describe("membership is stored server-side against the address", () => {
  it("has a one-click join with no body and no form fields", async () => {
    const res = await membershipPost(request("/api/developers/membership", { method: "POST" }));
    expect(res.status).toBe(401);
    expect(db.members).toHaveLength(0);

    const cookie = await cookieFor(ALICE);
    const joined = await membershipPost(
      request("/api/developers/membership", { method: "POST", cookie }),
    );
    expect(joined.status).toBe(200);
    const body = await json(joined);
    expect(body.ok).toBe(true);
    expect(body.member).toMatchObject({ address: ALICE });
    expect(typeof (body.member as { created_at: unknown }).created_at).toBe("string");
    expect(db.members).toEqual([{ address: ALICE, created_at: (body.member as { created_at: string }).created_at }]);
  });

  it("reads membership from the database, not from the cookie", async () => {
    const cookie = await cookieFor(ALICE);
    // A valid session before joining is not a member.
    const before = await membershipGet(request("/api/developers/membership", { cookie }));
    expect(before.status).toBe(200);
    expect(await json(before)).toMatchObject({ member: false, address: ALICE });

    await membershipPost(request("/api/developers/membership", { method: "POST", cookie }));
    // A fresh cookie for the same address still reads the server row.
    const freshCookie = await cookieFor(ALICE);
    const after = await membershipGet(request("/api/developers/membership", { cookie: freshCookie }));
    expect(await json(after)).toMatchObject({ member: true, address: ALICE });

    // Losing the server row loses membership even while the cookie is valid.
    db.members = [];
    const gone = await membershipGet(request("/api/developers/membership", { cookie }));
    expect(await json(gone)).toMatchObject({ member: false, address: ALICE });
  });

  it("returns a signed-out answer without a session and refuses join without one", async () => {
    const res = await membershipGet(request("/api/developers/membership"));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ member: false, address: null });
  });

  it("fails closed with 503 when storage is not configured", async () => {
    db.configured = false;
    const cookie = await cookieFor(ALICE);
    const res = await membershipPost(request("/api/developers/membership", { method: "POST", cookie }));
    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ error: "not_configured" });
    expect(db.members).toHaveLength(0);
  });
});

describe("a stranger signs once and lands on the resources list", () => {
  it("goes nonce -> signature -> verify -> membership -> resources", async () => {
    const account = privateKeyToAccount(
      "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    );
    const nonceRes = await nonceGet(
      new Request("https://paystage.xyz/api/siwe/nonce", { method: "GET" }),
    );
    expect(nonceRes.status).toBe(200);
    const nonceBody = (await nonceRes.json()) as { nonce: string; domain: string };
    expect(nonceBody.domain).toBe("paystage.xyz");
    const nonceCookie = /paystage_siwe_nonce=([^;]+)/.exec(nonceRes.headers.get("set-cookie") ?? "")?.[1];
    expect(nonceCookie).toBeTruthy();

    const message = [
      `${nonceBody.domain} wants you to sign in with your Ethereum account:`,
      account.address,
      "",
      "Join the PayStage developer program with this wallet.",
      "",
      "URI: https://paystage.xyz/developers",
      "Version: 1",
      "Chain ID: 8453",
      `Nonce: ${nonceBody.nonce}`,
      `Issued At: ${new Date().toISOString()}`,
    ].join("\n");
    const signature = await account.signMessage({ message });

    const verifyRes = await verifyPost(
      new Request("https://paystage.xyz/api/siwe/verify", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `paystage_siwe_nonce=${nonceCookie}`,
        },
        body: JSON.stringify({ message, signature }),
      }),
    );
    expect(verifyRes.status).toBe(200);
    const sessionCookie = /paystage_siwe_session=([^;]+)/.exec(verifyRes.headers.get("set-cookie") ?? "")?.[1];
    expect(sessionCookie).toBeTruthy();

    const address = account.address.toLowerCase();
    expect(db.members).toHaveLength(0);
    const joinRes = await membershipPost(
      request("/api/developers/membership", {
        method: "POST",
        cookie: sessionCookie,
        body: { address: "0x9999999999999999999999999999999999999999" },
      }),
    );
    expect(joinRes.status).toBe(200);
    // The body cannot name another wallet: the address comes only from the sealed session.
    expect(db.members).toEqual([
      { address, created_at: ((await json(joinRes)).member as { created_at: string }).created_at },
    ]);

    const statusRes = await membershipGet(
      request("/api/developers/membership", { cookie: sessionCookie }),
    );
    expect(await json(statusRes)).toMatchObject({ member: true, address });

    // The landing screen after joining is the resources list, and it renders every resource.
    const html = renderToStaticMarkup(await DeveloperResourcesPage());
    expect(html).toContain("/v1/evaluate_mcp_payment");
    expect(html).toContain("$0.002 USDC per call");
    expect(html).toContain(`>${DEVELOPER_RESOURCES.length}</strong> resources`);
  });
});

describe("app records are created, shown and revoked per property", () => {
  async function joinAlice(): Promise<string> {
    const cookie = await cookieFor(ALICE);
    const res = await membershipPost(request("/api/developers/membership", { method: "POST", cookie }));
    expect(res.status).toBe(200);
    return cookie;
  }

  it("requires both a live session and a server-side membership row", async () => {
    const cookie = await cookieFor(ALICE);

    const signedOut = await appsGet(request("/api/developers/apps"));
    expect(signedOut.status).toBe(401);

    // The cookie is valid, but no membership row exists yet.
    const notMember = await appsGet(request("/api/developers/apps", { cookie }));
    expect(notMember.status).toBe(403);
    expect(await json(notMember)).toEqual({ error: "not_a_member" });

    const create = await appsPost(
      request("/api/developers/apps", { method: "POST", cookie, body: { property: "paystage.xyz", name: "x" } }),
    );
    expect(create.status).toBe(403);
    expect(db.apps).toHaveLength(0);
  });

  it("creates one app per property, returns the key once, and shows the records back", async () => {
    const cookie = await joinAlice();

    const first = await appsPost(
      request("/api/developers/apps", {
        method: "POST",
        cookie,
        body: { property: "paystage.xyz", name: "checkout-agent" },
      }),
    );
    expect(first.status).toBe(201);
    const firstBody = await json(first);
    const firstApp = firstBody.app as DeveloperApp;
    const key = firstBody.key as string;
    expect(firstApp).toMatchObject({
      property: "paystage.xyz",
      name: "checkout-agent",
      revoked_at: null,
    });
    expect(firstApp.key_prefix).toBe(key.slice(0, 12));
    expect(key).toMatch(/^psk_[0-9a-f]{48}$/);
    expect(firstApp).not.toHaveProperty("key_hash");
    expect(firstApp).not.toHaveProperty("address");

    // Only the hash is stored; the full key appears nowhere in the row.
    const row = db.apps.find((candidate) => candidate.id === firstApp.id)!;
    expect(row.key_hash).toBe(createHash("sha256").update(key).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(key);

    const second = await appsPost(
      request("/api/developers/apps", {
        method: "POST",
        cookie,
        body: { property: "402board.com", name: "seller-rank-bot" },
      }),
    );
    expect(second.status).toBe(201);

    const listed = await appsGet(request("/api/developers/apps", { cookie }));
    expect(listed.status).toBe(200);
    const apps = (await json(listed)).apps as DeveloperApp[];
    expect(apps).toHaveLength(2);
    expect(apps.map((app) => app.property).sort()).toEqual(["402board.com", "paystage.xyz"]);
    expect(JSON.stringify(apps)).not.toContain(key);

    const filtered = await appsGet(request("/api/developers/apps?property=402board.com", { cookie }));
    const filteredApps = (await json(filtered)).apps as DeveloperApp[];
    expect(filteredApps).toHaveLength(1);
    expect(filteredApps[0]!.property).toBe("402board.com");

    const badFilter = await appsGet(request("/api/developers/apps?property=evil.example", { cookie }));
    expect(badFilter.status).toBe(400);
  });

  it("rejects invalid input without writing a row", async () => {
    const cookie = await joinAlice();
    for (const body of [
      { property: "evil.example", name: "app" },
      { property: "paystage.xyz", name: "" },
      { property: "paystage.xyz", name: "x".repeat(61) },
    ]) {
      const res = await appsPost(request("/api/developers/apps", { method: "POST", cookie, body }));
      expect(res.status).toBe(400);
    }
    expect(db.apps).toHaveLength(0);
  });

  it("revokes only the caller's own app and keeps the revoked record listed", async () => {
    const cookie = await joinAlice();
    const created = await appsPost(
      request("/api/developers/apps", {
        method: "POST",
        cookie,
        body: { property: "vouchguard.app", name: "pass-check" },
      }),
    );
    const app = (await json(created)).app as DeveloperApp;

    const revoked = await revokePost(
      request(`/api/developers/apps/${app.id}/revoke`, { method: "POST", cookie }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(revoked.status).toBe(200);
    const revokedApp = (await json(revoked)).app as DeveloperApp;
    expect(revokedApp.revoked_at).toBeTruthy();
    expect(db.apps[0]!.revoked_at).toBe(revokedApp.revoked_at);

    // Idempotent: a second revoke keeps the first timestamp.
    const again = await revokePost(
      request(`/api/developers/apps/${app.id}/revoke`, { method: "POST", cookie }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(again.status).toBe(200);
    expect(((await json(again)).app as DeveloperApp).revoked_at).toBe(revokedApp.revoked_at);

    // Revoked records stay listed, with the revoke date.
    const listed = await appsGet(request("/api/developers/apps", { cookie }));
    const apps = (await json(listed)).apps as DeveloperApp[];
    expect(apps).toHaveLength(1);
    expect(apps[0]!.revoked_at).toBe(revokedApp.revoked_at);

    // Another member cannot revoke Alice's app, and the row is unchanged.
    const bobCookie = await cookieFor(BOB);
    await membershipPost(request("/api/developers/membership", { method: "POST", cookie: bobCookie }));
    const bobAttempt = await appDelete(
      request(`/api/developers/apps/${app.id}`, { method: "DELETE", cookie: bobCookie }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(bobAttempt.status).toBe(404);
    expect(db.apps[0]!.revoked_at).toBe(revokedApp.revoked_at);

    // Bob's own list is empty.
    const bobList = await appsGet(request("/api/developers/apps", { cookie: bobCookie }));
    expect((await json(bobList)).apps).toEqual([]);
  });

  it("refuses a malformed app id before touching the store", async () => {
    const cookie = await joinAlice();
    const res = await revokePost(
      request("/api/developers/apps/not-an-id/revoke", { method: "POST", cookie }),
      { params: Promise.resolve({ id: "not-an-id" }) },
    );
    expect(res.status).toBe(400);
  });
});

describe("a key is an account created with no session (#1631)", () => {
  it("creates a key with no cookie and no body; owner_address stays null", async () => {
    const created = await appsPost(
      request("/api/developers/apps", {
        method: "POST",
        body: { owner_address: BOB },
      }),
    );
    expect(created.status).toBe(201);
    const body = await json(created);
    const key = body.key as string;
    const app = body.app as DeveloperApp;
    expect(key).toMatch(/^psk_[0-9a-f]{48}$/);
    expect(app).toMatchObject({
      property: "paystage.xyz",
      name: "api-key",
      key_prefix: key.slice(0, 12),
      owner_address: null,
      claimed: false,
      revoked_at: null,
    });
    // A body cannot set the owner: only a signed SIWE claim can.
    expect(db.apps).toHaveLength(1);
    expect(db.apps[0]!.owner_address).toBeNull();
    expect(db.apps[0]!.claimed_at).toBeNull();
    expect(db.apps[0]!.key_hash).toBe(createHash("sha256").update(key).digest("hex"));
    expect(JSON.stringify(body)).not.toContain(db.apps[0]!.key_hash);

    const listed = await appsGet(
      request("/api/developers/apps", { authorization: `Bearer ${key}` }),
    );
    expect(listed.status).toBe(200);
    expect(((await json(listed)).apps as DeveloperApp[])[0]!.id).toBe(app.id);

    const bad = await appsGet(
      request("/api/developers/apps", { authorization: "Bearer psk_" + "0".repeat(48) }),
    );
    expect(bad.status).toBe(401);
    expect(await json(bad)).toMatchObject({ error: "invalid_api_key" });

    const malformed = await appsGet(
      request("/api/developers/apps", { authorization: "Bearer psk_not-a-key" }),
    );
    expect(malformed.status).toBe(401);
  });

  it("claims an anonymous key only with a signed SIWE session and the key itself", async () => {
    const created = await appsPost(request("/api/developers/apps", { method: "POST", body: {} }));
    const body = await json(created);
    const app = body.app as DeveloperApp;
    const key = body.key as string;
    const cookie = await cookieFor(ALICE);

    const noSession = await claimPost(
      request(`/api/developers/apps/${app.id}/claim`, {
        method: "POST",
        authorization: `Bearer ${key}`,
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(noSession.status).toBe(401);

    const wrongKey = await claimPost(
      request(`/api/developers/apps/${app.id}/claim`, {
        method: "POST",
        cookie,
        authorization: "Bearer psk_" + "f".repeat(48),
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(wrongKey.status).toBe(404);

    const claimed = await claimPost(
      request(`/api/developers/apps/${app.id}/claim`, {
        method: "POST",
        cookie,
        authorization: `Bearer ${key}`,
        body: { owner_address: BOB },
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(claimed.status).toBe(200);
    const claimedApp = (await json(claimed)).app as DeveloperApp;
    expect(claimedApp.owner_address).toBe(ALICE);
    expect(claimedApp.claimed).toBe(true);
    expect(db.apps[0]!.owner_address).toBe(ALICE);
    expect(db.apps[0]!.claimed_at).toBeTruthy();

    // Idempotent for the same wallet; another wallet conflicts.
    const again = await claimPost(
      request(`/api/developers/apps/${app.id}/claim`, {
        method: "POST",
        cookie: await cookieFor(ALICE),
        authorization: `Bearer ${key}`,
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(again.status).toBe(200);

    const bob = await claimPost(
      request(`/api/developers/apps/${app.id}/claim`, {
        method: "POST",
        cookie: await cookieFor(BOB),
        authorization: `Bearer ${key}`,
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(bob.status).toBe(409);
    expect(db.apps[0]!.owner_address).toBe(ALICE);
  });

  it("rotates the key and invalidates the old one immediately", async () => {
    const created = await appsPost(request("/api/developers/apps", { method: "POST", body: {} }));
    const body = await json(created);
    const app = body.app as DeveloperApp;
    const oldKey = body.key as string;

    const rotated = await rotatePost(
      request(`/api/developers/apps/${app.id}/rotate`, {
        method: "POST",
        authorization: `Bearer ${oldKey}`,
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(rotated.status).toBe(200);
    const rotatedBody = await json(rotated);
    const newKey = rotatedBody.key as string;
    expect(newKey).toMatch(/^psk_[0-9a-f]{48}$/);
    expect(newKey).not.toBe(oldKey);
    expect(db.apps[0]!.key_hash).toBe(createHash("sha256").update(newKey).digest("hex"));
    expect(db.apps[0]!.key_prefix).toBe(newKey.slice(0, 12));
    expect(db.apps[0]!.rotated_at).toBeTruthy();

    const oldList = await appsGet(
      request("/api/developers/apps", { authorization: `Bearer ${oldKey}` }),
    );
    expect(oldList.status).toBe(401);
    const newList = await appsGet(
      request("/api/developers/apps", { authorization: `Bearer ${newKey}` }),
    );
    expect(newList.status).toBe(200);
  });

  it("revokes and rotates a claimed account from the owner session, and an anonymous key by itself", async () => {
    const created = await appsPost(request("/api/developers/apps", { method: "POST", body: {} }));
    const body = await json(created);
    const app = body.app as DeveloperApp;
    const key = body.key as string;
    const registered = await appsPost(
      request("/api/developers/apps", {
        method: "POST",
        cookie: await cookieFor(ALICE),
      }),
    );
    expect(registered.status).toBe(403); // membership row still required for the session path
    const cookie = await cookieFor(ALICE);
    await membershipPost(request("/api/developers/membership", { method: "POST", cookie }));

    const claimed = await claimPost(
      request(`/api/developers/apps/${app.id}/claim`, {
        method: "POST",
        cookie,
        authorization: `Bearer ${key}`,
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(claimed.status).toBe(200);

    const rotated = await rotatePost(
      request(`/api/developers/apps/${app.id}/rotate`, { method: "POST", cookie }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(rotated.status).toBe(200);
    const newKey = (await json(rotated)).key as string;

    const revoked = await revokePost(
      request(`/api/developers/apps/${app.id}/revoke`, {
        method: "POST",
        authorization: `Bearer ${newKey}`,
      }),
      { params: Promise.resolve({ id: app.id }) },
    );
    expect(revoked.status).toBe(200);
    expect(((await json(revoked)).app as DeveloperApp).revoked_at).toBeTruthy();

    const after = await appsGet(
      request("/api/developers/apps", { authorization: `Bearer ${newKey}` }),
    );
    expect(after.status).toBe(401);
    expect(await json(after)).toMatchObject({ error: "revoked_api_key" });
  });
});

describe("the resources list covers every hosted endpoint", () => {
  it("includes every public hosted route derived from app.ts", () => {
    const hosted = derivePublicRoutes();
    expect(hosted.length).toBeGreaterThan(20);
    const listed = new Set(DEVELOPER_RESOURCES.map((resource) => `${resource.method} ${resource.host}${resource.path}`));
    const missing = hosted
      .filter((route) => route.path.startsWith("/") && !route.path.startsWith("/v1/nz/entity"))
      .filter((route) => {
        const method = route.method.toUpperCase();
        const apiHost = DEVELOPER_RESOURCES.some(
          (resource) =>
            resource.host === "api.paystage.xyz" &&
            resource.path === route.path &&
            (resource.method === method || resource.method === "ALL"),
        );
        return !apiHost;
      })
      .map((route) => `${route.method.toUpperCase()} ${route.path}`);
    expect(missing).toEqual([]);
    expect(listed.size).toBe(DEVELOPER_RESOURCES.length);
  });

  it("gives every resource a price, a free allowance and a copy-paste curl", () => {
    expect(DEVELOPER_RESOURCES.length).toBeGreaterThanOrEqual(40);
    for (const resource of DEVELOPER_RESOURCES) {
      expect(resource.title.trim()).not.toBe("");
      expect(resource.description.trim()).not.toBe("");
      expect(resource.price.trim()).not.toBe("");
      expect(resource.freeAllowance.trim()).not.toBe("");
      expect(resource.curl.startsWith("curl ")).toBe(true);
      expect(resource.curl).toContain("https://");
      expect(resource.url.startsWith("https://")).toBe(true);
    }
  });

  it("states the real prices and free allowances", () => {
    const byId = new Map(DEVELOPER_RESOURCES.map((resource) => [resource.id, resource]));
    expect(byId.get("evaluate-mcp-payment")!.price).toBe("$0.002 USDC per call");
    expect(byId.get("evaluate-mcp-payment")!.freeAllowance).toContain("1,000");
    expect(byId.get("evaluate-mcp-payment-paid-alias")!.freeAllowance).toBe("None — always challenges an unpaid caller");
    expect(byId.get("evaluate-outstanding-auths")!.freeAllowance.startsWith("None")).toBe(true);
    expect(byId.get("intel402-seller")!.price).toBe("$0.02 USDC per call");
    expect(byId.get("intel402-category")!.price).toBe("$0.03 USDC per call");
    expect(byId.get("intel402-cost-paid")!.price).toBe("$0.01 USDC per call");
    expect(byId.get("gleif-entity")!.price).toBe("$0.05 USDC per resolved entity");
    expect(byId.get("gleif-entity")!.freeAllowance).toContain("before payment");
    expect(byId.get("property-underwrite")!.price).toBe("$0.05 USDC per call");
    expect(byId.get("property-underwrite")!.freeAllowance).toContain("25 calls/day");
    expect(paidResourceCount()).toBeGreaterThanOrEqual(7);
  });

  it("does not publish the release-gated MBIE route", () => {
    expect(DEVELOPER_RESOURCES.some((resource) => resource.path === "/v1/nz/entity")).toBe(false);
  });

  it("renders one list with prices, allowances and curls", () => {
    const html = renderToStaticMarkup(createElement(DeveloperResourceList));
    expect(html).toContain("Every PayStage resource");
    expect(html).toContain("/v1/evaluate_mcp_payment");
    expect(html).toContain("$0.002 USDC per call");
    expect(html).toContain("1,000 calls/day per key account per Worker instance");
    expect(html).toContain("curl -s -X POST https://api.paystage.xyz/v1/evaluate_mcp_payment");
    expect(html).toContain("Every PayStage resource");
  });
});

describe("the screens never ask for an email", () => {
  const ROOT = fileURLToPath(new URL("..", import.meta.url));

  function files(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) files(full, out);
      else out.push(full);
    }
    return out;
  }

  it("has no email input or wording anywhere in the developer program sources", () => {
    const targets = [
      join(ROOT, "src/app/developers"),
      join(ROOT, "src/components/developers"),
      join(ROOT, "src/app/api/developers"),
      join(ROOT, "src/lib/developer-program.ts"),
      join(ROOT, "src/lib/developer-resources.ts"),
      join(ROOT, "src/lib/developer-store.ts"),
      join(ROOT, "src/lib/developer-auth.ts"),
      join(ROOT, "src/lib/developer-api.ts"),
      join(ROOT, "sql/developer_program.sql"),
    ];
    const all = targets.flatMap((target) => {
      const stat = statSync(target);
      return stat.isDirectory() ? files(target, []) : [target];
    });
    for (const file of all) {
      const source = readFileSync(file, "utf8");
      expect(source, file).not.toMatch(/\bemail\b/i);
      expect(source, file).not.toMatch(/type\s*=\s*["']email["']/i);
    }
  });

  it("renders no email input on the apps view in any state", () => {
    const states = [
      { storage: "ok" as const, address: null, isMember: false, initialApps: [] },
      { storage: "not_configured" as const, address: ALICE, isMember: false, initialApps: [] },
      { storage: "ok" as const, address: ALICE, isMember: false, initialApps: [] },
      {
        storage: "ok" as const,
        address: ALICE,
        isMember: true,
        initialApps: [
          {
            id: "a".repeat(24),
            property: "paystage.xyz",
            name: "checkout-agent",
            key_prefix: "psk_12345678",
            created_at: "2026-12-10T00:00:00.000Z",
            revoked_at: null,
          },
          {
            id: "b".repeat(24),
            property: "402board.com",
            name: "revoked-app",
            key_prefix: "psk_87654321",
            created_at: "2026-12-09T00:00:00.000Z",
            revoked_at: "2026-12-12T00:00:00.000Z",
          },
        ],
      },
    ];

    for (const props of states.slice(0, 3)) {
      const html = renderToStaticMarkup(createElement(DeveloperAppsView, props));
      expect(html).not.toMatch(/type\s*=\s*["']email["']/i);
      expect(html).not.toMatch(/\bemail\b/i);
      expect(html).not.toContain("<input");
    }

    const memberHtml = renderToStaticMarkup(createElement(DeveloperAppsView, states[3]!));
    expect(memberHtml).not.toMatch(/type\s*=\s*["']email["']/i);
    expect(memberHtml.match(/<input/g)?.length).toBe(DEVELOPER_PROPERTIES.length);
    expect(memberHtml).toContain('type="text"');
    expect(memberHtml).toContain("checkout-agent");
    expect(memberHtml).toContain("revoked-app");
    expect(memberHtml).toContain("psk_12345678");
    expect(memberHtml).toContain("Revoke");
    expect(memberHtml).toContain("revoked 2026-12-12");
    // All six properties have a section, even where no app exists yet.
    for (const property of DEVELOPER_PROPERTIES) {
      expect(memberHtml).toContain(`data-property="${property.id}"`);
    }
    // The active app has a revoke control; the revoked one does not.
    expect(memberHtml.match(/>Revoke</g)).toHaveLength(1);
  });

  it("shows the join prompt rather than app data when there is no membership row", () => {
    const html = renderToStaticMarkup(
      createElement(DeveloperAppsView, {
        storage: "ok",
        address: ALICE,
        isMember: false,
        initialApps: [],
      }),
    );
    expect(html).toContain("Not a member yet");
    expect(html).not.toContain("Create app");
  });
});
