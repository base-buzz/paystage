import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/lib/siwe/client", () => ({ signInWithWallet: vi.fn() }));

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

import { CreateKeyButton } from "@/components/CreateKeyButton";
import { SiteHeader } from "@/components/SiteHeader";
import { BoardSiteHeader } from "@/components/board-site/BoardSiteChrome";
import { DeckTopBar } from "@/components/deck/DeckTopBar";
import {
  CLAIM_KEY_LABEL,
  CREATE_KEY_LABEL,
  KEY_SHOWN_ONCE_NOTE,
  CLAIM_PAGE_PATH,
} from "@/lib/developer-program";
import {
  claimKeyErrorMessage,
  createDeveloperKey,
  isAllowedClaimHandoffOrigin,
} from "@/lib/create-key";
import { SIWE_SESSION_COOKIE, seal } from "@/lib/siwe/session";
import { POST as appsPost } from "@/app/api/developers/apps/route";
import { POST as claimPost } from "@/app/api/developers/apps/[id]/claim/route";
import { bearerApiKey, hashApiKey } from "../../hosted/src/api-keys";

const CONSOLE = join(import.meta.dirname, "..");
const SECRET = "create-key-cta-test-secret";
const ALICE = "0x1111111111111111111111111111111111111111";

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
  supa.insertRow.mockImplementation(async (table: string, row: Record<string, unknown>) => {
    if (table !== "developer_accounts") return { ok: false, reason: "unreachable" };
    if (db.apps.some((candidate) => candidate.id === row.id)) return { ok: false, reason: "conflict" };
    const saved = { ...(row as (typeof db.apps)[number]) };
    db.apps.push(saved);
    return { ok: true, row: { ...saved } };
  });
  supa.updateRows.mockImplementation(async (table: string, patch: Record<string, unknown>, filter: string) => {
    if (table !== "developer_accounts") return { ok: false, reason: "unreachable" };
    const id = parseEq(filter, "id");
    const onlyAnonymous = /owner_address=is\.null/.test(filter);
    const index = db.apps.findIndex(
      (row) => row.id === id && (!onlyAnonymous || row.owner_address === null),
    );
    if (index === -1) return { ok: false, reason: "not_found" };
    db.apps[index] = { ...db.apps[index]!, ...(patch as Partial<(typeof db.apps)[number]>) };
    return { ok: true, row: { ...db.apps[index]! } };
  });
  vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function request(path: string, options: { method?: string; cookie?: string; body?: unknown; authorization?: string } = {}): Request {
  const headers: Record<string, string> = {};
  if (options.cookie) headers.cookie = `${SIWE_SESSION_COOKIE}=${options.cookie}`;
  if (options.authorization) headers.authorization = options.authorization;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://paystage.xyz${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

describe("#1632 Create Key CTA renders on every property nav", () => {
  it("renders the shared button in the site header for paystage and mint402", () => {
    const paystage = renderToStaticMarkup(createElement(SiteHeader, { property: "paystage" }));
    expect(paystage).toContain(CREATE_KEY_LABEL);
    expect(paystage).toContain("data-create-key");
    expect(paystage).toContain('data-property="paystage.xyz"');
    expect(paystage).toContain("site-actions");
    const mint = renderToStaticMarkup(createElement(SiteHeader, { property: "mint402" }));
    expect(mint).toContain('data-property="mint402.xyz"');
  });

  it("renders the same button in the board chrome and the arena top bar", () => {
    const board = renderToStaticMarkup(createElement(BoardSiteHeader));
    expect(board).toContain(CREATE_KEY_LABEL);
    expect(board).toContain('data-property="402board.com"');
    expect(board).toContain("Add your project");
    expect(board).toContain('href="/list"');
    const deck = renderToStaticMarkup(createElement(DeckTopBar));
    expect(deck).toContain(CREATE_KEY_LABEL);
    expect(deck).toContain('data-property="the402pump.fun"');
  });

  it("keeps the key out of browser storage and clears it on navigation", () => {
    const source = readFileSync(join(CONSOLE, "src/components/CreateKeyButton.tsx"), "utf8");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(code).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
    expect(source).toContain("usePathname");
    expect(source).toContain('addEventListener("pagehide"');
    expect(source).toContain('event.persisted');
    expect(source).toContain(CLAIM_KEY_LABEL);
    expect(source).toContain("KEY_SHOWN_ONCE_NOTE");
    expect(KEY_SHOWN_ONCE_NOTE).toMatch(/shown once/i);
    expect(CLAIM_PAGE_PATH).toBe("/developers/claim");
  });

  it("renders the button when CreateKeyButton is used on its own", () => {
    const html = renderToStaticMarkup(createElement(CreateKeyButton, { property: "intel402.xyz", variant: "inline" }));
    expect(html).toContain(CREATE_KEY_LABEL);
    expect(html).toContain('data-property="intel402.xyz"');
    expect(html).toContain("create-key-cta--inline");
  });
});

describe("#1632 one click without a session returns a key once", () => {
  it("creates an anonymous key on the property with no session, and it is a valid hosted API key", async () => {
    const res = await appsPost(
      request("/api/developers/apps", { method: "POST", body: { property: "402board.com" } }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      ok: boolean;
      key: string;
      app: { id: string; property: string; owner_address: string | null; key_prefix: string };
      account: { id: string };
    };
    expect(body.ok).toBe(true);
    expect(body.key).toMatch(/^psk_[0-9a-f]{48}$/);
    expect(body.app.property).toBe("402board.com");
    expect(body.app.owner_address).toBeNull();
    expect(body.account.id).toBe(body.app.id);
    expect(body.app.key_prefix).toBe(body.key.slice(0, 12));
    // The row stores only the SHA-256 hash, and the hosted API's own hash agrees.
    expect(db.apps).toHaveLength(1);
    expect(db.apps[0]!.key_hash).toBe(createHash("sha256").update(body.key).digest("hex"));
    expect(await hashApiKey(body.key)).toBe(db.apps[0]!.key_hash);
    expect(bearerApiKey(`Bearer ${body.key}`)).toEqual({ state: "present", key: body.key });
    // The response is no-store, and no plaintext key is persisted in the row.
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(JSON.stringify(db.apps[0])).not.toContain(body.key);
  });

  it("a second read cannot return the key again", async () => {
    const created = await appsPost(
      request("/api/developers/apps", { method: "POST", body: { property: "paystage.xyz" } }),
    );
    const createdBody = (await created.json()) as { key: string; app: { id: string } };
    const { GET } = await import("@/app/api/developers/apps/route");
    const response = await GET(
      request("/api/developers/apps", { authorization: `Bearer ${createdBody.key}` }),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { apps: unknown[] };
    expect(JSON.stringify(body)).not.toContain(createdBody.key);
    expect(JSON.stringify(body)).not.toContain("key_hash");
    expect(body.apps).toHaveLength(1);
  });

  it("sends the property only and never stores the key in the browser", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          ok: true,
          key: "psk_" + "a".repeat(48),
          app: { id: "a".repeat(24), property: "intel402.xyz", key_prefix: "psk_aaaaaaaa", name: "api-key" },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }) as typeof fetch;
    const result = await createDeveloperKey("intel402.xyz", fetchImpl);
    expect(result.key).toBe("psk_" + "a".repeat(48));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("/api/developers/apps");
    expect(calls[0]!.init?.credentials).toBe("omit");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ property: "intel402.xyz" });
  });

  it("names a missing store instead of pretending a key was created", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: "not_configured" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    await expect(createDeveloperKey("paystage.xyz", fetchImpl)).rejects.toThrow(/not configured/i);
    expect(claimKeyErrorMessage("conflict", 409)).toMatch(/another wallet/i);
  });
});

describe("#1632 SIWE claim binds the wallet to the key", () => {
  it("claims with a signed session and the key, and refuses without either proof", async () => {
    const created = await appsPost(
      request("/api/developers/apps", { method: "POST", body: { property: "vouchguard.app" } }),
    );
    const body = (await created.json()) as { key: string; app: { id: string } };
    const cookie = await seal(ALICE, 3600);

    const noSession = await claimPost(
      request(`/api/developers/apps/${body.app.id}/claim`, {
        method: "POST",
        authorization: `Bearer ${body.key}`,
      }),
      { params: Promise.resolve({ id: body.app.id }) },
    );
    expect(noSession.status).toBe(401);

    const noKey = await claimPost(
      request(`/api/developers/apps/${body.app.id}/claim`, { method: "POST", cookie }),
      { params: Promise.resolve({ id: body.app.id }) },
    );
    expect(noKey.status).toBe(401);

    const wrongKey = await claimPost(
      request(`/api/developers/apps/${body.app.id}/claim`, {
        method: "POST",
        cookie,
        authorization: `Bearer psk_${"b".repeat(48)}`,
      }),
      { params: Promise.resolve({ id: body.app.id }) },
    );
    expect(wrongKey.status).toBe(404);

    const claimed = await claimPost(
      request(`/api/developers/apps/${body.app.id}/claim`, {
        method: "POST",
        cookie,
        authorization: `Bearer ${body.key}`,
      }),
      { params: Promise.resolve({ id: body.app.id }) },
    );
    expect(claimed.status).toBe(200);
    const claimedBody = (await claimed.json()) as { app: { owner_address: string } };
    expect(claimedBody.app.owner_address).toBe(ALICE);
    expect(db.apps[0]!.owner_address).toBe(ALICE);
    expect(db.apps[0]!.claimed_at).not.toBeNull();
  });

  it("only allows the vouchguard origins to hand a key to the claim page", () => {
    expect(isAllowedClaimHandoffOrigin("https://vouchguard.app", false)).toBe(true);
    expect(isAllowedClaimHandoffOrigin("https://www.vouchguard.app", false)).toBe(true);
    expect(isAllowedClaimHandoffOrigin("https://evil.example", false)).toBe(false);
    expect(isAllowedClaimHandoffOrigin("http://127.0.0.1:3101", false)).toBe(false);
    expect(isAllowedClaimHandoffOrigin("http://127.0.0.1:3101", true)).toBe(true);
    expect(isAllowedClaimHandoffOrigin("javascript:alert(1)", true)).toBe(false);
  });
});
