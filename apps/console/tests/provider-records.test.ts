import { describe, expect, it } from "vitest";

import {
  PROVIDER_PATHS,
  allProviderRecordProblems,
  providerPathsSentence,
  providerRecordProblems,
  type ProviderPathRecord,
} from "@/lib/provider-paths";

/**
 * #777 / R126 — a provider record carries a resource path read from its page URL, with the read date.
 *
 * R126 found 98% of the "live" hosts at exactly 100.0 uptime and 6 of 25 not answering 200 at their
 * root. The record therefore states what was measured: a path, the date its page was read, and an
 * answer state that is `unchecked` when the date or the path is missing.
 */
describe("provider records carry a path and its read date (#777)", () => {
  it("gives every record a path, a URL, a read date and a measured answer", () => {
    expect(PROVIDER_PATHS.providers.length).toBeGreaterThan(0);
    expect(allProviderRecordProblems()).toEqual([]);
    for (const provider of PROVIDER_PATHS.providers) {
      expect(provider.pathReadOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (provider.paths.length > 0) {
        expect(provider.path).toMatch(/^\//);
        expect(provider.pathUrl).toMatch(/^https:\/\//);
        expect(["answered", "not-answered"]).toContain(provider.answerState);
      } else {
        expect(provider.answerState).toBe("unchecked");
      }
      if (provider.answerState === "answered") expect(provider.answeredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("fails a record with no path or no read date rather than publishing a bare flag", () => {
    const record = PROVIDER_PATHS.providers.find((provider) => provider.paths.length > 0) as ProviderPathRecord;
    expect(providerRecordProblems(record)).toEqual([]);

    const noPath = { ...record, path: null, pathUrl: null } as unknown as ProviderPathRecord;
    expect(providerRecordProblems(noPath).join(" ")).toMatch(/no resource path/);

    const noDate = { ...record, pathReadOn: null } as unknown as ProviderPathRecord;
    expect(providerRecordProblems(noDate).join(" ")).toMatch(/no read date/);

    const bareLive = { ...record, answerState: "live" } as unknown as ProviderPathRecord;
    expect(providerRecordProblems(bareLive).join(" ")).toMatch(/expected answered/);
  });

  it("publishes the measurement, never uptime72h or a bare live verdict", () => {
    const sentence = providerPathsSentence();
    expect(sentence.toLowerCase()).not.toContain("uptime72h");
    expect(sentence).not.toMatch(/\blive\b/i);
    expect(sentence).toContain(PROVIDER_PATHS.sampledOn as string);
  });
});
