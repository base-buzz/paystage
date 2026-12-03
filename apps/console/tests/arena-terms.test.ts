/**
 * #655: the small legal surfaces named before a wallet is named in public.
 *
 * A bounty, a badge and a public log that names addresses are three claims a reader could take as promises. The terms page
 * has to answer four questions in plain words: what a bounty is, what a badge is, what may be published about a wallet and
 * in what words, and how a dispute is raised.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import TermsPage from "@/app/terms/page";

const html = renderToStaticMarkup(createElement(TermsPage));
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the arena terms", () => {
  it("says a bounty is a score, not property", () => {
    expect(text).toContain("Bounties, badges and the arena");
    expect(text).toMatch(/bounty[^.]*scored task/i);
    expect(text).toContain("not property");
    expect(text).toContain("no cash value");
  });

  it("says what a badge is and that it carries no money", () => {
    expect(text).toMatch(/badge[^.]*(recognition|achievement)/i);
    expect(text).toMatch(/no monetary value/i);
    expect(text).toContain("No prize pool exists in season one");
  });

  it("says what may be published about a wallet, and refuses to grade the person", () => {
    expect(text).toContain("What we may publish about a wallet");
    expect(text).toContain("payee address");
    expect(text).toContain("do not publish a judgement about the person");
  });

  it("states how a dispute is raised and what the remedy is", () => {
    expect(text).toContain("Raising a dispute");
    expect(text).toContain("correction to the record");
    expect(text).toMatch(/no legal entity/i);
  });

  it("names behaviour, not a person, in the exploit log", () => {
    expect(text).toContain("The exploit log");
    expect(text).toMatch(/do not name an individual/i);
  });
});
