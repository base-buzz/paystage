import { describe, expect, it } from "vitest";

import { GET, POST } from "@/app/api/mint/review/route";

const CSV = "email,product,amount\nA@example.com,Widget,12.50\nB@example.com,Gadget,\n";

describe("/api/mint/review — the paid review endpoint", () => {
  it("GET is itself a 402 with a readable x402 challenge", async () => {
    const response = await GET(new Request("https://mint402.xyz/api/mint/review"));
    expect(response.status).toBe(402);
    expect(response.headers.get("payment-required")).toBeTruthy();
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as {
      x402Version: number;
      error: string;
      review: { private: boolean; price_micro_usd: number };
      accepts: unknown[];
    };
    expect(body.x402Version).toBe(2);
    expect(body.error).toBe("payment_required");
    expect(body.review.private).toBe(true);
    expect(body.review.price_micro_usd).toBeGreaterThan(0);
    expect(body.accepts.length).toBeGreaterThan(0);
  });

  it("POST without payment returns the free mechanical half, never the report", async () => {
    const response = await POST(
      new Request("https://mint402.xyz/api/mint/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "data.csv", content: CSV }),
      }),
    );
    expect(response.status).toBe(402);
    expect(response.headers.get("payment-required")).toBeTruthy();
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const body = (await response.json()) as {
      error: string;
      review: {
        private: boolean;
        free: { row_count: number; columns: string[]; null_density: Record<string, number> };
      };
    };
    expect(body.error).toBe("payment_required");
    expect(body.review.private).toBe(true);
    expect(body.review.free.row_count).toBe(2);
    expect(body.review.free.columns).toEqual(["email", "product", "amount"]);
    expect(body.review.free.null_density).toEqual({ email: 0, product: 0, amount: 0.5 });
    expect(JSON.stringify(body)).not.toContain("A@example.com");
    expect("fixList" in body).toBe(false);
  });

  it("POST accepts a multipart upload and rejects malformed datasets without quoting content", async () => {
    const form = new FormData();
    form.set("file", new File([CSV], "data.csv", { type: "text/csv" }));
    const response = await POST(
      new Request("https://mint402.xyz/api/mint/review", { method: "POST", body: form }),
    );
    expect(response.status).toBe(402);
    const body = (await response.json()) as { review: { free: { row_count: number } } };
    expect(body.review.free.row_count).toBe(2);

    const broken = await POST(
      new Request("https://mint402.xyz/api/mint/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "broken.json", content: '{"rows":[{"name":"secret@example.com"' }),
      }),
    );
    expect(broken.status).toBe(400);
    const brokenBody = (await broken.json()) as { reason: string; detail: string };
    expect(brokenBody.reason).toBe("invalid_dataset");
    expect(JSON.stringify(brokenBody)).not.toContain("secret@example.com");
  });

  it("POST with an unverified payment is still 402 and does not serve a report", async () => {
    const response = await POST(
      new Request("https://mint402.xyz/api/mint/review", {
        method: "POST",
        headers: { "content-type": "application/json", "payment-signature": "not-a-real-signature" },
        body: JSON.stringify({ filename: "data.csv", content: CSV }),
      }),
    );
    expect(response.status).toBe(402);
    const body = (await response.json()) as { error: string; review?: unknown; fixList?: unknown };
    expect(["payment_verification_not_configured", "payment_not_verified"]).toContain(body.error);
    expect(body.review).toBeTruthy();
    expect(body.fixList).toBeUndefined();
  });
});
