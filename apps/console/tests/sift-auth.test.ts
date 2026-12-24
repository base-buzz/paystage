import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  authorizeSiftRequest,
  isSiftPath,
  operatorAddresses,
} from "@/lib/sift-auth";
import { seal, SIWE_SESSION_COOKIE } from "@/lib/siwe/session";
import { middleware } from "@/middleware";

/**
 * #668: the private dashboard reuses the existing SIWE session and adds one allowlist. These tests
 * pin the failures that matter: no session, an expired/garbage session, a signed-in wallet that is
 * not an operator, and a deployment that forgot either the signing secret or the allowlist. Every
 * one is a refusal, and the middleware is the thing that refuses before the page runs.
 */

const OPERATOR = "0x1111111111111111111111111111111111111111";
const STRANGER = "0x2222222222222222222222222222222222222222";
const SECRET = "sift-test-signing-secret";

function request(path: string, cookie?: string, host?: string): Request {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = `${SIWE_SESSION_COOKIE}=${cookie}`;
  if (host) headers.host = host;
  return new Request(`https://admin.paystage.xyz${path}`, { headers });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the operator gate", () => {
  it("refuses a request with no session", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const auth = await authorizeSiftRequest(request("/prospects"));
    expect(auth.ok).toBe(false);
    if (!auth.ok) {
      expect(auth.reason).toBe("no_session");
      expect(auth.message).toContain("/signin");
    }
  });

  it("accepts a live session for an allowlisted address", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(OPERATOR, 3600);

    const auth = await authorizeSiftRequest(request("/prospects", token));
    expect(auth).toEqual({ ok: true, address: OPERATOR });
  });

  it("refuses a signed-in wallet that is not on the allowlist", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(STRANGER, 3600);

    const auth = await authorizeSiftRequest(request("/costs", token));
    expect(auth.ok).toBe(false);
    if (!auth.ok) {
      expect(auth.reason).toBe("not_allowlisted");
      expect(auth.message).toContain("SIFT_OPERATOR_ADDRESSES");
    }
  });

  it("fails closed when the allowlist is missing", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", "");
    const token = await seal(OPERATOR, 3600);

    const auth = await authorizeSiftRequest(request("/prospects", token));
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.reason).toBe("gate_unconfigured");
  });

  it("fails closed when the signing secret is missing", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(OPERATOR, 3600);
    vi.stubEnv("SIWE_SESSION_SECRET", "");

    const auth = await authorizeSiftRequest(request("/prospects", token));
    expect(auth.ok).toBe(false);
    if (!auth.ok) expect(auth.reason).toBe("gate_unconfigured");
  });

  it("reads a comma-separated allowlist case-insensitively", () => {
    expect(
      operatorAddresses({ SIFT_OPERATOR_ADDRESSES: ` ${OPERATOR.toUpperCase()}, ${STRANGER} ` } as unknown as NodeJS.ProcessEnv),
    ).toEqual([OPERATOR, STRANGER]);
  });

  it("recognises only the /sift boundary, not a lookalike prefix", () => {
    // The dashboard's paths, without the old `sift` prefix (2026-12-11).
    expect(isSiftPath("/prospects")).toBe(true);
    expect(isSiftPath("/prospects/example.gov")).toBe(true);
    expect(isSiftPath("/products")).toBe(true);
    expect(isSiftPath("/products/anything")).toBe(true);
    expect(isSiftPath("/sellers")).toBe(true);
    expect(isSiftPath("/costs")).toBe(true);
    expect(isSiftPath("/documents")).toBe(true);
    expect(isSiftPath("/documents/docs/plan/loop-architecture.md")).toBe(true);
    expect(isSiftPath("/plan")).toBe(true);
    expect(isSiftPath("/improvements")).toBe(true);
    expect(isSiftPath("/improvementsish")).toBe(false);
    expect(isSiftPath("/documentsish")).toBe(false);
    expect(isSiftPath("/prospectsish")).toBe(false);
    expect(isSiftPath("/productsite")).toBe(false);
    expect(isSiftPath("/console")).toBe(false);
  });
});

describe("the middleware refuses before the page renders", () => {
  it("returns 401 for an unauthenticated /prospects request", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const res = await middleware(new NextRequest("https://admin.paystage.xyz/prospects"));
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const body = await res.text();
    expect(body).toContain("Sift is private");
    expect(body).toContain("/signin");
  });

  it("also gates the clean dashboard URLs", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const res = await middleware(
      new NextRequest("https://admin.paystage.xyz/costs", { headers: { host: "admin.paystage.xyz" } }),
    );
    expect(res.status).toBe(401);
    expect(await res.text()).toContain("Sift is private");
  });

  it("lets an allowlisted session through to the page", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const token = await seal(OPERATOR, 3600);

    const res = await middleware(
      new NextRequest("https://admin.paystage.xyz/prospects", {
        headers: { host: "admin.paystage.xyz", cookie: `${SIWE_SESSION_COOKIE}=${token}` },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("gates /products on the admin host too, with no 404 for an unauthorised visitor", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const unauth = await middleware(
      new NextRequest("https://admin.paystage.xyz/products", { headers: { host: "admin.paystage.xyz" } }),
    );
    expect(unauth.status).toBe(401);
    expect(await unauth.text()).toContain("/signin");

    const token = await seal(OPERATOR, 3600);
    const ok = await middleware(
      new NextRequest("https://admin.paystage.xyz/products", {
        headers: { host: "admin.paystage.xyz", cookie: `${SIWE_SESSION_COOKIE}=${token}` },
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("x-middleware-next")).toBe("1");
  });

  it("gates the admin Documents and Plan pages before their store reads run", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    for (const path of ["/documents", "/documents/docs/plan/loop-architecture.md", "/plan"]) {
      const unauth = await middleware(
        new NextRequest(`https://admin.paystage.xyz${path}`, { headers: { host: "admin.paystage.xyz" } }),
      );
      expect(unauth.status).toBe(401);
      expect(await unauth.text()).toContain("/signin");
    }

    const token = await seal(OPERATOR, 3600);
    const ok = await middleware(
      new NextRequest("https://admin.paystage.xyz/documents", {
        headers: { host: "admin.paystage.xyz", cookie: `${SIWE_SESSION_COOKIE}=${token}` },
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("the board host's public seller list is not the private dashboard", () => {
  it("lets 402board.com/sellers through while gating /sellers on every other host", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const board = await middleware(
      new NextRequest("https://402board.com/sellers", { headers: { host: "402board.com" } }),
    );
    expect(board.status).toBe(200);
    expect(board.headers.get("x-middleware-next")).toBe("1");

    const paystage = await middleware(
      new NextRequest("https://paystage.xyz/sellers", { headers: { host: "paystage.xyz" } }),
    );
    expect(paystage.status).toBe(401);
    const admin = await middleware(
      new NextRequest("https://admin.paystage.xyz/sellers", { headers: { host: "admin.paystage.xyz" } }),
    );
    expect(admin.status).toBe(401);
    const nested = await middleware(
      new NextRequest("https://402board.com/sellers/anything", { headers: { host: "402board.com" } }),
    );
    expect(nested.status).toBe(401);
    const prospects = await middleware(
      new NextRequest("https://402board.com/prospects", { headers: { host: "402board.com" } }),
    );
    expect(prospects.status).toBe(401);
  });
});
