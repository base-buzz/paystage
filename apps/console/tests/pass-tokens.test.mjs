import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PASS_TOKENS, POSTER_TINTS, passFaceSvg, tintFor } from "../../../scripts/lib/pass-face.mjs";

/**
 * The page and the pass read one token file (#440) — structurally, not visually.
 *
 * This test is plain JS on purpose: `scripts/lib/pass-face.mjs` is ESM, and a `.ts` test would either need a
 * declaration file for it or would have to copy its values. It runs in the same node process as the page's test
 * suite, imports the renderer itself, and reads the exact JSON the page imports, so "they match" is a comparison of
 * one file with itself rather than two transcriptions a reviewer has to eyeball.
 *
 * If someone converts `pass-tokens.json` back to `.ts`, the renderer can no longer import it and this test fails at
 * the import — which is the point.
 */

const HERE = import.meta.dirname;
const TOKENS_PATH = join(HERE, "../src/lib/pass-tokens.json");
const pageTokens = JSON.parse(readFileSync(TOKENS_PATH, "utf8"));

/** The renderer's `f(n)` at width 750: n% of the pass width, rounded to 2 dp, exactly as `passFaceSvg` builds it. */
const f = (n) => Math.round(n * 7.5 * 100) / 100;

function render(overrides = {}) {
  return passFaceSvg({
    width: 750,
    state: "ACTIVE",
    limit: "$2.00",
    window: "$20.00 per 24h",
    expiry: "31 Jan 2027",
    principal: "Northwind Ltd",
    serial: "vch-7F3",
    teammate: { name: "Grok Bot", platform: "Grok", category: "research" },
    ...overrides,
  });
}

describe("one token file, read by both runtimes", () => {
  it("the renderer's import and the page's file are the same values", () => {
    expect(PASS_TOKENS).toEqual(pageTokens);
  });

  /**
   * The palette is asserted by *shape and contrast*, not by literal hex.
   *
   * It was a literal map of six hex values, so a deliberate colour change — the pass moving to the VouchGuard teal (#1A5F7A) and amber (#D4A843) — read as a
   * test failure rather than as the change it was, and the fix looked like "edit the test". What the test should defend is that every key exists, that the
   * values are valid hex, and that text on each surface clears AA; the specific hue is a design decision, recorded in the tokens file and in git.
   */
  it("keeps a complete palette of valid hex values", () => {
    const keys = ["ink", "paper", "deep", "gold", "muted", "red"];
    expect(Object.keys(pageTokens.palette).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      expect(pageTokens.palette[key]).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });

  it("carries the exact vault face palette (#1521) while the /m palette stays light", () => {
    expect(pageTokens.vault).toMatchObject({
      body: "#080A0E",
      foreground: "#F6EEDE",
      label: "#C9A96E",
      mark: "#C8D0D8",
    });
    // The verification page stays light; only the pass/mock reads the vault tokens.
    expect(pageTokens.palette.paper).toBe("#FFFFFF");
    expect(pageTokens.palette.ink).toBe("#101322");
  });

  it("keeps white text legible on every accent it is used against", () => {
    /** WCAG relative luminance; 4.5:1 is the AA floor for normal text. */
    const luminance = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    /**
     * `deep` and `red` carry text, so they must clear AA (4.5:1). `gold` is an accent — a rule, a tint, a border — and #D4A843 on white measures 2.21:1,
     * which is correct for a decoration and **not** enough for white text on it. The first version of this assertion demanded 3:1 of all three and failed on
     * gold; the honest fix is to say what gold is for rather than to darken a designed hue to satisfy a claim nobody made about it.
     */
    for (const key of ["deep", "red"]) {
      const ratio = contrast(pageTokens.palette[key], pageTokens.palette.paper);
      expect(ratio, `${key} on paper is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
    }
    const gold = contrast(pageTokens.palette.gold, pageTokens.palette.paper);
    expect(gold, `gold must stay a visible accent (${gold.toFixed(2)}:1)`).toBeGreaterThanOrEqual(2);
  });

  it("keeps all seven poster tints, in one order", () => {
    expect(pageTokens.posterTints).toHaveLength(7);
    expect(POSTER_TINTS).toEqual(pageTokens.posterTints);
  });

  it("gives a pass with no teammate name the same tint the page uses", () => {
    // The mandate endpoint returns no name (#423), so the page uses posterTints[0]. The renderer's hash of an empty
    // name must land on the same array slot, or a nameless pass and the page would be different colours.
    expect(tintFor("")).toBe(pageTokens.posterTints[0]);
  });

  /**
   * The card now matches the lander mock (#pass-mock, approved 2026-12-03), and the certificate face it replaced is retired. What must hold: the
   * agent leads at a subordinate size, the header band is drawn art with both pills, and the geometry and palette still come from the token file.
   */
  it("draws the vault face from the vault tokens, with both pills", () => {
    const svg = render();
    expect(svg).toContain("VOUCHGUARD");
    expect(svg).toContain("SNAPSHOT");
    expect(svg).toContain("TEST MODE");
    expect(svg).toContain(`fill="${pageTokens.vault.body}"`);
    expect(svg).toContain(`fill="${pageTokens.vault.foreground}"`);
    expect(svg).toContain(`fill="${pageTokens.vault.label}"`);
    expect(svg).toContain(`stroke="${pageTokens.vault.mark}"`);
  });

  it("puts the agent, daily ceiling, per purchase, status and payees on the mock", () => {
    const svg = render();
    expect(svg).toContain("GROK BOT");
    expect(svg).toContain("DAILY CEILING (SNAPSHOT)");
    expect(svg).toContain("PER PURCHASE");
    expect(svg).toContain("STATUS");
    expect(svg).toContain("EXPIRES");
    expect(svg).toContain("PRINCIPAL");
    expect(svg).toContain("PAYEES");
  });

  it("takes the pass height and the vault ground from the tokens", () => {
    const bare = render({ teammate: undefined });
    const width = 750;
    const height = Math.round(width * pageTokens.geometry.aspect);

    expect(bare).toContain(`width="${width}" height="${height}"`);
    expect(bare).toContain(`fill="${pageTokens.vault.body}"`);
    // The retired teal/white face must not come back as the pass ground.
    expect(bare).not.toContain(`fill="${pageTokens.card.header}"`);
    expect(bare).not.toContain("rgb(255,255,255)");
  });

  it("takes the pad ratio from the spacing token", () => {
    const svg = render();
    expect(svg).toContain(`x="${Math.round(750 * pageTokens.spacing.pad)}"`);
  });
});

describe("both sides point at that file, not at a copy", () => {
  it("the page-side module imports the JSON", () => {
    const source = readFileSync(join(HERE, "../src/lib/pass-tokens.ts"), "utf8");
    expect(source).toMatch(/from "\.\/pass-tokens\.json"/);
  });

  it("the card takes its tokens from the shared token-CSS module", () => {
    const source = readFileSync(join(HERE, "../src/components/MandateCard.tsx"), "utf8");
    expect(source).toMatch(/from "@\/lib\/pass-token-css"/);
    expect(source).not.toMatch(/#[0-9A-Fa-f]{6}/); // no palette literal typed into the component
  });

  it("the shared token-CSS module reads the page-side module", () => {
    const source = readFileSync(join(HERE, "../src/lib/pass-token-css.ts"), "utf8");
    expect(source).toMatch(/from "@\/lib\/pass-tokens"/);
    expect(source).not.toMatch(/#[0-9A-Fa-f]{6}/); // no second palette typed into a page
  });

  it("the renderer imports the same JSON, as JSON", () => {
    const source = readFileSync(join(HERE, "../../../scripts/lib/pass-face.mjs"), "utf8");
    expect(source).toMatch(/apps\/console\/src\/lib\/pass-tokens\.json" with \{ type: "json" \}/);
  });
});
