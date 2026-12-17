import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import MintHomePage from "@/app/mint/page";
import { DEFAULT_MINT_PAY_TO, mintPayTo } from "@/lib/mint/config";
import { inspectSource } from "@/lib/mint/inspect";
import { MINT_TEMPLATES } from "@/lib/mint/templates";
import { validateUrl } from "@/lib/mint/url-guard";
import walk from "@/lib/mint/first-walk.json";

const CONFIGURED = "0x3333333333333333333333333333333333333333";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("mint402 template gallery", () => {
  it("offers 3–5 labelled public https templates with unique ids and URLs", () => {
    expect(MINT_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    expect(MINT_TEMPLATES.length).toBeLessThanOrEqual(5);
    expect(new Set(MINT_TEMPLATES.map((template) => template.id)).size).toBe(MINT_TEMPLATES.length);
    expect(new Set(MINT_TEMPLATES.map((template) => template.url)).size).toBe(MINT_TEMPLATES.length);
    for (const template of MINT_TEMPLATES) {
      expect(template.label.trim().length).toBeGreaterThan(0);
      expect(template.source.trim().length).toBeGreaterThan(0);
      expect(template.what.trim().length).toBeGreaterThan(0);
      const validated = validateUrl(template.url);
      expect(validated.ok).toBe(true);
      expect(new URL(template.url).protocol).toBe("https:");
    }
  });

  it("inspects every template successfully", async () => {
    for (const template of MINT_TEMPLATES) {
      const result = await inspectSource(template.url, {
        fetch: (async (input: RequestInfo | URL) => {
          if (String(input) === template.url) {
            return new Response(JSON.stringify({ ok: true, template: template.id }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
        }) as typeof fetch,
        resolve: async () => ["93.184.216.34"],
      });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.status).toBe(200);
      expect(result.finalUrl).toBe(template.url);
      expect(result.bodyKind).toBe("json");
    }
  });

  it("renders each template as a one-click fill button", () => {
    const html = renderToStaticMarkup(createElement(MintHomePage)).replaceAll("&amp;", "&");
    expect(html).toContain("Template URLs");
    for (const template of MINT_TEMPLATES) {
      expect(html).toContain(template.label);
      expect(html).toContain(template.url);
      expect(html).toContain(`data-template-url="${template.url}"`);
    }
  });
});

describe("mint402 payTo on the page", () => {
  it("names the configured payTo in a sentence and keeps the first-mint walk", () => {
    const html = renderToStaticMarkup(createElement(MintHomePage));
    const payTo = mintPayTo();
    expect(payTo).toBe(DEFAULT_MINT_PAY_TO);
    expect(html).toContain(payTo);
    expect(html).toContain("402 challenge");
    expect(html).toContain('id="pay-to-note"');
    expect(html).toContain('id="first-mint"');
    expect(html.replaceAll("&amp;", "&")).toContain(walk.source.url);
  });

  it("renders MINT402_PAY_TO as the page's payTo when configured", () => {
    vi.stubEnv("MINT402_PAY_TO", CONFIGURED);
    expect(mintPayTo()).toBe(CONFIGURED);
    const html = renderToStaticMarkup(createElement(MintHomePage));
    expect(html).toContain(CONFIGURED);
    expect(html).not.toContain(DEFAULT_MINT_PAY_TO);
    const note = /id="pay-to-note"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    expect(note).toContain(CONFIGURED);
    expect(note).toContain("402 challenge");
  });
});
