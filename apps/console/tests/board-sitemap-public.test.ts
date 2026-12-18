import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BOARD_PAGES } from "@/lib/board-site";
import { middleware } from "@/middleware";

/**
 * #1159: every URL 402board.com puts in its sitemap answers an anonymous request.
 *
 * The board and the private Sift dashboard share the path `/sellers` on one Worker, told apart by Host.
 * On 402board.com it is the public seller table; on admin.paystage.xyz, paystage.xyz and sift402.com it is
 * the operator dashboard and must stay closed. These tests pin both halves: a regression in either direction
 * is visible without a deployment, and a new board page that collides with a Sift path is caught here.
 */

const OPERATOR = "0x1111111111111111111111111111111111111111";
const SECRET = "board-sitemap-test-secret";

function request(path: string, host = "402board.com", cookie?: string): NextRequest {
  const headers: Record<string, string> = { host };
  if (cookie) headers.cookie = cookie;
  return new NextRequest(`https://${host}${path}`, { headers });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the 402board sitemap is public", () => {
  it.each(BOARD_PAGES.filter((page) => page.indexable !== false).map((page) => page.path))(
    "%s answers anonymously on 402board.com",
    async (path) => {
      vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
      vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

      const res = await middleware(request(path));
      expect(res.status, path).not.toBe(401);
      expect(res.status, path).not.toBe(404);
      expect(res.headers.get("x-middleware-next"), path).toBe("1");
    },
  );

  it("keeps the public seller list in the sitemap and out of the robots Disallow", () => {
    const sellers = BOARD_PAGES.find((page) => page.path === "/sellers");
    expect(sellers, "/sellers must stay in the page inventory").toBeDefined();
    expect(sellers?.indexable, "/sellers answers anonymously and must be advertised").not.toBe(false);
  });

  it("a seller card listed by the sitemap answers anonymously on 402board.com", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    const res = await middleware(request("/seller/0x1111111111111111111111111111111111111111"));
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(404);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("/sellers answers anonymously even when the Sift gate is unconfigured", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", "");
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", "");

    const res = await middleware(request("/sellers"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("still gates /sellers on the admin host, paystage.xyz and sift402.com", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);

    for (const host of ["admin.paystage.xyz", "paystage.xyz", "sift402.com"]) {
      const res = await middleware(request("/sellers", host));
      expect(res.status, host).toBe(401);
      expect(await res.text(), host).toContain("Sift is private");
    }
  });

  it("still allows an operator session through to the Sift /sellers page", async () => {
    vi.stubEnv("SIWE_SESSION_SECRET", SECRET);
    vi.stubEnv("SIFT_OPERATOR_ADDRESSES", OPERATOR);
    const { seal, SIWE_SESSION_COOKIE } = await import("@/lib/siwe/session");
    const token = await seal(OPERATOR, 3600);

    const res = await middleware(request("/sellers", "admin.paystage.xyz", `${SIWE_SESSION_COOKIE}=${token}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});
