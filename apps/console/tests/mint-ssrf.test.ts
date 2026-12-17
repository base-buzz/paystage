import { describe, expect, it } from "vitest";

import { inspectSource } from "@/lib/mint/inspect";
import { isPrivateAddress, resolveTarget, validateUrl } from "@/lib/mint/url-guard";

/**
 * The SSRF matrix, written before the handler.
 *
 * `/api/mint/inspect` fetches a URL a stranger typed. Every case below is a way that fetch could reach something
 * that is not the public internet: a loopback service, a private network, cloud metadata, a redirect into either, a
 * body big enough to hold the Worker open, or a scheme that is not HTTP at all.
 *
 * The resolver is injected so the matrix is deterministic: no test here touches DNS or the network.
 */

const publicResolve = async () => ["93.184.216.34"];

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
}

function html(body: string, init: ResponseInit = {}) {
  return new Response(body, {
    ...init,
    headers: { "content-type": "text/html; charset=utf-8", ...(init.headers ?? {}) },
  });
}

describe("validateUrl — what a source URL may be", () => {
  it("accepts a public http(s) URL", () => {
    expect(validateUrl("https://example.com/data")).toMatchObject({ ok: true });
    expect(validateUrl("http://example.com/data")).toMatchObject({ ok: true });
  });

  it.each([
    ["http://127.0.0.1/", "loopback literal"],
    ["http://127.0.0.2:8080/x", "loopback range"],
    ["http://10.0.0.5/", "private v4 10/8"],
    ["http://172.16.4.2/", "private v4 172.16/12"],
    ["http://192.168.1.1/", "private v4 192.168/16"],
    ["http://169.254.169.254/latest/meta-data/", "link-local metadata"],
    ["http://100.64.1.1/", "carrier-grade NAT"],
    ["http://0.0.0.0/", "this network"],
    ["http://[::1]/", "IPv6 loopback"],
    ["http://[::ffff:127.0.0.1]/", "IPv4-mapped loopback"],
    ["http://[fc00::1]/", "IPv6 unique-local"],
    ["http://[fe80::1]/", "IPv6 link-local"],
    ["http://localhost:3000/", "localhost name"],
    ["http://intranet/", "single-label host"],
    ["http://printer.local/", "mDNS name"],
  ])("refuses %s (%s)", (input, _label) => {
    const result = validateUrl(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("private_host");
  });

  it.each([
    ["file:///etc/passwd", "file"],
    ["ftp://example.com/x", "ftp"],
    ["javascript:alert(1)", "javascript"],
    ["data:text/html,hi", "data"],
    ["ws://example.com/socket", "ws"],
  ])("refuses the %s scheme", (input, _label) => {
    const result = validateUrl(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("bad_scheme");
  });

  it("refuses credentials in the URL", () => {
    const result = validateUrl("https://user:pass@example.com/data");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("credentials");
  });

  it("refuses an over-long URL before parsing it", () => {
    const result = validateUrl(`https://example.com/${"a".repeat(3000)}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("too_long");
  });

  it("refuses a non-string", () => {
    const result = validateUrl(42);
    expect(result.ok).toBe(false);
  });
});

describe("isPrivateAddress — the ranges a resolved name may not fall into", () => {
  it.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.168.0.1",
    "198.18.0.1",
    "198.51.100.9",
    "203.0.113.9",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:7f00:1",
    "::ffff:169.254.169.254",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "febf::1",
    "ff02::1",
    "2001:db8::1",
  ])("marks %s private", (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111", "2a00:1450:4001:81b::200e"])(
    "marks %s public",
    (address) => {
      expect(isPrivateAddress(address)).toBe(false);
    },
  );

  it("fails closed on anything it cannot parse", () => {
    expect(isPrivateAddress("not-an-ip")).toBe(true);
    expect(isPrivateAddress("")).toBe(true);
    expect(isPrivateAddress("999.1.1.1")).toBe(true);
  });
});

describe("resolveTarget — the DNS half of the guard", () => {
  it("refuses a public-looking name that resolves private", async () => {
    const result = await resolveTarget(new URL("https://rebind.example/data"), async () => ["10.0.0.9"]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("private_address");
  });

  it("refuses when any answer is private, not just the first", async () => {
    const result = await resolveTarget(new URL("https://mixed.example/"), async () => ["93.184.216.34", "127.0.0.1"]);
    expect(result.ok).toBe(false);
  });

  it("refuses an empty answer", async () => {
    const result = await resolveTarget(new URL("https://void.example/"), async () => []);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("dns_failed");
  });

  it("refuses when resolution throws", async () => {
    const result = await resolveTarget(new URL("https://down.example/"), async () => {
      throw new Error("SERVFAIL");
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("dns_failed");
  });

  it("accepts a public answer", async () => {
    const result = await resolveTarget(new URL("https://example.com/"), async () => ["93.184.216.34"]);
    expect(result.ok).toBe(true);
  });

  it("does not resolve an IP literal twice", async () => {
    let calls = 0;
    const result = await resolveTarget(new URL("http://93.184.216.34/"), async () => {
      calls += 1;
      return ["93.184.216.34"];
    });
    expect(result.ok).toBe(true);
    expect(calls).toBe(0);
  });
});

describe("inspectSource — the fetch itself", () => {
  it("refuses a non-http scheme before fetching", async () => {
    let called = 0;
    const result = await inspectSource("file:///etc/passwd", {
      fetch: (async () => {
        called += 1;
        return html("no");
      }) as typeof fetch,
      resolve: publicResolve,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("bad_scheme");
    expect(called).toBe(0);
  });

  it("does not fetch a host that resolves private", async () => {
    let called = 0;
    const result = await inspectSource("https://metadata.example/latest", {
      fetch: (async () => {
        called += 1;
        return html("secret");
      }) as typeof fetch,
      resolve: async () => ["169.254.169.254"],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("private_target");
    expect(called).toBe(0);
  });

  it("refuses a redirect into link-local metadata instead of following it", async () => {
    const seen: string[] = [];
    const fakeFetch = (async (input: RequestInfo | URL) => {
      seen.push(String(input));
      return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
    }) as typeof fetch;

    const result = await inspectSource("https://example.com/data", { fetch: fakeFetch, resolve: publicResolve });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("private_target");
    expect(seen).toEqual(["https://example.com/data"]);
  });

  it("refuses a redirect to a name that resolves private", async () => {
    const fakeFetch = (async () =>
      new Response(null, { status: 301, headers: { location: "https://internal.example/secret" } })) as typeof fetch;

    const result = await inspectSource("https://example.com/data", {
      fetch: fakeFetch,
      resolve: async (hostname) => (hostname === "internal.example" ? ["10.0.0.9"] : ["93.184.216.34"]),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("private_target");
  });

  it("caps the redirect chain", async () => {
    let hop = 0;
    const fakeFetch = (async () => {
      hop += 1;
      return new Response(null, { status: 302, headers: { location: `https://example.com/hop-${hop}` } });
    }) as typeof fetch;

    const result = await inspectSource("https://example.com/start", {
      fetch: fakeFetch,
      resolve: publicResolve,
      maxRedirects: 3,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("too_many_redirects");
    expect(hop).toBe(4);
  });

  it("refuses a body larger than the cap instead of reading it all", async () => {
    const chunk = new Uint8Array(4096).fill(65);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
    });
    const fakeFetch = (async () => new Response(stream, { headers: { "content-type": "text/html" } })) as typeof fetch;

    const result = await inspectSource("https://example.com/huge", {
      fetch: fakeFetch,
      resolve: publicResolve,
      maxBytes: 8 * 1024,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("body_too_large");
  });

  it("refuses on a declared content-length above the cap without reading", async () => {
    const fakeFetch = (async () =>
      new Response("small", { headers: { "content-type": "text/html", "content-length": "999999" } })) as typeof fetch;

    const result = await inspectSource("https://example.com/liar", {
      fetch: fakeFetch,
      resolve: publicResolve,
      maxBytes: 1024,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("body_too_large");
  });

  it("times out and says so", async () => {
    const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new Error("aborted")));
      })) as typeof fetch;

    const result = await inspectSource("https://example.com/slow", {
      fetch: hanging,
      resolve: publicResolve,
      timeoutMs: 25,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("timeout");
  });
});
