import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// `pageview.ts` is server-only; the unit tests import it directly, with the client guard dissolved.
vi.mock("server-only", () => ({}));

import { classifyUserAgent, isValidPageviewPath, recordPageview } from "@/lib/pageview";
import { PAGEVIEW_URL_MAX_LENGTH, parsePageviewUrl } from "@/lib/pageview-contract";
import { POST } from "@/app/api/pageview/route";

const REAL_AGENTS = [
  "curl/8.7.1",
  "python-requests/2.32.3",
  "ChatGPT-User/1.0",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
];

const REAL_BROWSERS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
];

const REAL_CRAWLERS = [
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
];

describe("classifyUserAgent", () => {
  it.each(REAL_AGENTS.map((ua) => [ua, "agent"] as const))("agent: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it.each(REAL_BROWSERS.map((ua) => [ua, "browser"] as const))("browser: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it.each(REAL_CRAWLERS.map((ua) => [ua, "crawler"] as const))("crawler: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it.each([
    [undefined, "unknown"],
    [null, "unknown"],
    ["", "unknown"],
    ["   ", "unknown"],
    ["Mozilla/5.0", "unknown"],
    ["SomeRandomClient/1.0", "unknown"],
  ] as const)("unknown: %s", (ua, expected) => {
    expect(classifyUserAgent(ua)).toBe(expected);
  });

  it("never returns the raw string as a class", () => {
    const ua = "curl/8.7.1";
    expect(classifyUserAgent(ua)).not.toContain("curl/8.7.1");
  });
});

describe("isValidPageviewPath", () => {
  it.each(["//evil.example", "http://evil.example/", "https://evil.example/", "", " ", "relative/path", "/" + "a".repeat(200)])(
    "rejects %s",
    (path) => {
      expect(isValidPageviewPath(path)).toBe(false);
    },
  );

  it.each(["/", "/pricing", "/why?x=1", "/" + "a".repeat(199)])("accepts %s", (path) => {
    expect(isValidPageviewPath(path)).toBe(true);
  });
});

describe("parsePageviewUrl", () => {
  it("accepts our own hosts and stores https://host/path, without the query or fragment", () => {
    expect(parsePageviewUrl("https://paystage.xyz/pricing?utm_source=x#top")).toEqual({
      ok: true,
      url: "https://paystage.xyz/pricing",
    });
    expect(parsePageviewUrl("https://www.402board.com/")).toEqual({ ok: true, url: "https://402board.com/" });
    expect(parsePageviewUrl("https://the402pump.fun/arena")).toEqual({ ok: true, url: "https://the402pump.fun/arena" });
    expect(parsePageviewUrl("https://paystage.xyz")).toEqual({ ok: true, url: "https://paystage.xyz/" });
  });

  it("treats absent and empty as nullable, which is valid", () => {
    for (const value of [null, undefined, ""]) {
      expect(parsePageviewUrl(value)).toEqual({ ok: true, url: null });
    }
  });

  it("accepts the request's own host, even one that is not a project domain", () => {
    expect(parsePageviewUrl("https://preview.workers.dev/board", "preview.workers.dev")).toEqual({
      ok: true,
      url: "https://preview.workers.dev/board",
    });
  });

  it.each([
    "javascript:alert(1)",
    "//evil.example",
    "http://paystage.xyz/",
    "https://evil.example/",
    "https://user:pass@paystage.xyz/",
    "https://paystage.xyz/" + "a".repeat(PAGEVIEW_URL_MAX_LENGTH),
    "\u0000https://paystage.xyz/",
    42,
  ])("rejects %s without producing a value", (value) => {
    expect(parsePageviewUrl(value).ok).toBe(false);
  });

  it("rejects a 5000-character value before it can reach the database", () => {
    expect(parsePageviewUrl("https://paystage.xyz/" + "a".repeat(5000)).ok).toBe(false);
  });
});

function post(body: string, userAgent = "curl/8.7.1"): Request {
  return new Request("https://paystage.xyz/api/pageview", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": userAgent },
    body,
  });
}

describe("POST /api/pageview", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    vi.unstubAllGlobals();
  });

  it("writes one landing row with the UA class, never the raw UA", async () => {
    const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    const res = await POST(post(JSON.stringify({ path: "/" }), ua));

    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.supabase.co/rest/v1/events");
    const row = JSON.parse(String(init.body));
    expect(row).toMatchObject({
      source: "landing",
      tool: "view",
      decision: "view",
      channel: "landing",
      caller_provenance: "browser",
    });
    expect(JSON.stringify(row)).not.toContain("Macintosh");
  });

  it("stores a valid referrer and destination, with the query string stripped", async () => {
    const res = await POST(
      post(
        JSON.stringify({
          path: "/",
          referrer: "https://paystage.xyz/pricing?utm_source=board#top",
          destination: "https://402board.com/",
        }),
      ),
    );

    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const row = JSON.parse(String(init.body));
    expect(row.referrer).toBe("https://paystage.xyz/pricing");
    expect(row.destination).toBe("https://402board.com/");
  });

  it("accepts a same-origin destination and an absent referrer", async () => {
    const res = await POST(post(JSON.stringify({ path: "/", destination: "https://paystage.xyz/" })));
    expect(res.status).toBe(204);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const row = JSON.parse(String(init.body));
    expect(row.destination).toBe("https://paystage.xyz/");
    expect(row.referrer).toBeNull();
  });

  it("records an event that carries neither field — both columns are nullable", async () => {
    const res = await POST(post(JSON.stringify({ path: "/", referrer: null, destination: null })));
    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const row = JSON.parse(String(init.body));
    expect(row.referrer).toBeNull();
    expect(row.destination).toBeNull();
  });

  it("writes exactly the documented fields — no cookie, IP, raw user agent or identifier", async () => {
    await POST(post(JSON.stringify({ path: "/" })));
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const row = JSON.parse(String(init.body));
    expect(Object.keys(row).sort()).toEqual([
      "caller_provenance",
      "channel",
      "decision",
      "destination",
      "network",
      "reason_codes",
      "referrer",
      "source",
      "tool",
    ]);
  });

  it("rejects a hostile referrer or destination — 204, and no row is attempted", async () => {
    const hostile = ["javascript:alert(1)", "//evil.example", "https://evil.example/", "a".repeat(5000)];
    for (const value of hostile) {
      for (const field of ["referrer", "destination"]) {
        const res = await POST(post(JSON.stringify({ path: "/", [field]: value })));
        expect(res.status).toBe(204);
      }
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects //evil, an absolute URL and an empty path — 204, and no row is attempted", async () => {
    for (const path of ["//evil.example", "http://evil.example/", ""]) {
      const res = await POST(post(JSON.stringify({ path })));
      expect(res.status).toBe(204);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 204 and swallows a database error", async () => {
    fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const res = await POST(post(JSON.stringify({ path: "/" })));
    expect(res.status).toBe(204);
  });

  it("returns 204 when the insert is refused", async () => {
    fetchMock.mockResolvedValue(new Response("check constraint", { status: 400 }));
    const res = await POST(post(JSON.stringify({ path: "/" })));
    expect(res.status).toBe(204);
  });

  it("returns 204 when the service key is missing", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const res = await POST(post(JSON.stringify({ path: "/" })));
    expect(res.status).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 204 for a malformed body", async () => {
    const res = await POST(post("not json"));
    expect(res.status).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("recordPageview", () => {
  it("reports false rather than throwing when the network is down", async () => {
    const ok = await recordPageview(
      { path: "/", userAgent: "curl/8.7.1" },
      { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" },
      () => Promise.reject(new Error("offline")),
    );
    expect(ok).toBe(false);
  });
});
