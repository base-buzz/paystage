import { describe, expect, it } from "vitest";
import { Hono } from "hono";

import { createIntel402Routes } from "../src/routes/intel402.js";
import {
  SELLER_COUNT_CAPTURE_DATE,
  SELLER_COUNT_POPULATION,
  SNAPSHOT,
  categorySlugs,
} from "../src/intel402-catalogue.js";

/**
 * #962 — the intel402 JSON carries the population and capture date beside every `sellers` count.
 *
 * A count in a JSON body is read by clients that never see the page's prose, so the two fields must be in the
 * body itself: `countPopulation` says which unit `sellers` counts (host listings, never distinct payees) and
 * `captureDate` is the checked-sellers snapshot date. The test reads the same routes a buyer calls.
 */

function app(): Hono {
  const instance = new Hono();
  instance.route("/", createIntel402Routes({ network: "eip155:8453" }));
  return instance;
}

type SellerCount = {
  sellers: number;
  countPopulation: string;
  captureDate: string;
};

describe("#962 intel402 category JSON labels its seller count", () => {
  it("puts countPopulation and captureDate beside the category sellers count", async () => {
    const slug = categorySlugs()[0]!;
    const response = await app().request(`/v1/intel402/category?c=${slug}`, { method: "POST" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { answer: SellerCount };

    expect(Number.isInteger(body.answer.sellers)).toBe(true);
    expect(body.answer.sellers).toBeGreaterThan(0);
    expect(body.answer.countPopulation).toBe(SELLER_COUNT_POPULATION);
    expect(body.answer.countPopulation).toContain("host listings");
    expect(body.answer.captureDate).toBe(SELLER_COUNT_CAPTURE_DATE);
    expect(body.answer.captureDate).toBe(SNAPSHOT.verifiedOn);
    expect(body.answer.captureDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("puts the same two fields beside the category block in the seller answer", async () => {
    const host = SNAPSHOT.rows[0]!.host;
    const response = await app().request(`/v1/intel402/seller?host=${host}`, { method: "POST" });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { answer: { category: SellerCount } };

    expect(Number.isInteger(body.answer.category.sellers)).toBe(true);
    expect(body.answer.category.countPopulation).toBe(SELLER_COUNT_POPULATION);
    expect(body.answer.category.captureDate).toBe(SELLER_COUNT_CAPTURE_DATE);
  });
});
