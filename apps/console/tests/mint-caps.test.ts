import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import MintHomePage from "@/app/mint/page";
import { GET as mintLlms } from "@/app/mint/llms.txt/route";
import { INSPECT_MAX_BYTES } from "@/lib/mint/inspect";
import { MAX_UPSTREAM } from "@/lib/hosted-handlers";
import { MINT_BYTE_CAPS_COPY } from "@/lib/mint/limits";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

/**
 * #1280: a seller learns the two byte caps before minting.
 *
 * The mint page used to name only the 256 KB inspection cap. The reply a paid call actually returns is sliced at
 * MAX_UPSTREAM (64 KB), so a seller with a larger dataset met a refusal at inspect with no explanation of what was
 * mintable. Both surfaces carry the sentence, and the numbers in it must equal the constants that enforce them —
 * not a retyped pair.
 */
const ROOT = join(import.meta.dirname, "..");

function plain(html: string): string {
  return html
    .replace(/<!--.*?-->/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function capsFrom(text: string): { inspect: number; reply: number } | null {
  const match = text.match(
    /inspection reads up to (\d+(?:\.\d+)?) KB; a minted reply returns up to (\d+(?:\.\d+)?) KB of the source/i,
  );
  return match ? { inspect: Number(match[1]), reply: Number(match[2]) } : null;
}

const EXPECTED = { inspect: INSPECT_MAX_BYTES / 1024, reply: MAX_UPSTREAM / 1024 };

describe("mint402's byte caps are stated from the constants", () => {
  it("the constants are the 256 KB inspection cap and the 64 KB reply slice", () => {
    expect(INSPECT_MAX_BYTES).toBe(256 * 1024);
    expect(MAX_UPSTREAM).toBe(64 * 1024);
  });

  it("the mint page renders both caps with the constants' numbers", () => {
    const text = plain(renderToStaticMarkup(createElement(MintHomePage)));
    expect(capsFrom(text)).toEqual(EXPECTED);
    expect(text).toContain("a larger dataset can be minted as a snapshot in a size tier.");
  });

  it("the mint's llms.txt carries the same sentence and numbers", async () => {
    const response = await mintLlms();
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/i);
    const text = await response.text();
    expect(text).toContain("# mint402");
    expect(text).toContain("mint402.xyz");
    expect(capsFrom(text)).toEqual(EXPECTED);
    expect(text).toContain(MINT_BYTE_CAPS_COPY);
  });

  it("derives the copy instead of retyping the numbers in the page or the route", () => {
    for (const file of ["src/app/mint/MintWizard.tsx", "src/app/mint/llms.txt/route.ts"]) {
      const source = readFileSync(join(ROOT, file), "utf8");
      expect(source, `${file} types a cap instead of building it from the constants`).not.toMatch(/\b(256|64)\s*KB\b/);
    }
  });

  it("serves the mint's own llms.txt on the mint host", () => {
    const config = readFileSync(join(ROOT, "next.config.ts"), "utf8");
    expect(config).toContain('mintRewrite("/llms.txt", `${MINT_PREFIX}/llms.txt`)');
  });
});
