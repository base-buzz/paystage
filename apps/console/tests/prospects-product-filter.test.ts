import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const selectRows = vi.hoisted(() => vi.fn());
const selectRowsStrict = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase", () => ({ selectRows, selectRowsStrict }));

import { GET } from "@/app/api/prospects/route";
import { queryProspects } from "@/lib/prospects-query";

/**
 * #1349: `?product=<slug>` narrows the prospects table through the same committed map the Feeds
 * chips use, so the forward edge and the filter cannot disagree.
 */

beforeEach(() => {
  selectRows.mockReset();
  selectRows.mockResolvedValue([]);
  // The prospects query also joins unserved demand (#1011); an empty, successful read keeps these cases about the product filter.
  selectRowsStrict.mockReset();
  selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
});

describe("product filtering on the prospects query", () => {
  it("translates each product slug into its mapped categories", async () => {
    await queryProspects({ product: "screen-entity" });
    expect(selectRows.mock.calls[0]?.[1]).toContain('category=in.("sanctions","court-records")');
  });

  it("uses the exact categories for the other three products", async () => {
    await queryProspects({ product: "litigation-profile" });
    expect(selectRows.mock.calls[0]?.[1]).toContain('category=in.("court-records")');
    selectRows.mockClear();
    await queryProspects({ product: "property-underwrite" });
    expect(selectRows.mock.calls[0]?.[1]).toContain('category=in.("property-tax")');
    selectRows.mockClear();
    await queryProspects({ product: "vessel-risk" });
    expect(selectRows.mock.calls[0]?.[1]).toContain('category=in.("sanctions","shipping")');
  });

  it("returns zero rows for an unknown product instead of silently ignoring the filter", async () => {
    await queryProspects({ product: "not-a-product" });
    expect(selectRows.mock.calls[0]?.[1]).toContain("__no_such_product__");
  });

  it("intersects an explicit category with the product's categories, and reports no overlap honestly", async () => {
    await queryProspects({ product: "screen-entity", categories: ["sanctions", "unclaimed-property"] });
    expect(selectRows.mock.calls[0]?.[1]).toContain('category=in.("sanctions")');
    selectRows.mockClear();
    await queryProspects({ product: "screen-entity", categories: ["unclaimed-property"] });
    expect(selectRows.mock.calls[0]?.[1]).toContain("__no_product_overlap__");
  });
});

describe("the /api/prospects route carries the product parameter through", () => {
  it("accepts ?product= and passes it to the one query module", async () => {
    const res = await GET(new Request("https://admin.local/api/prospects?product=screen-entity"));
    expect(res.status).toBe(200);
    expect(selectRows.mock.calls[0]?.[1]).toContain('category=in.("sanctions","court-records")');
    expect(selectRows.mock.calls[1]?.[1]).toContain('category=in.("sanctions","court-records")');
  });
});
