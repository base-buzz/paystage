import { describe, expect, it } from "vitest";

import {
  OFAC_CONFIRMING_FIELDS,
  OFAC_SCREEN_SCOPE,
  assertOfacScreenResponse,
  isForbiddenScoreFieldName,
  ofacScreenWording,
  validateOfacScreenResponse,
  type OfacScreenResponse,
} from "@/lib/ofac-screen-contract";
import {
  OfacScreenInputError,
  OfacScreenUnavailableError,
  screenOfac,
  type OfacScreenSnapshot,
} from "@/lib/ofac-screen";

/**
 * #2096 — the OFAC screen's response contract.
 *
 * The rows below are fixture records shaped like the publisher's SDN + ALT + ADD joins, not a copy of the
 * committed list (the data-resident handler #2091 owns that snapshot). What is pinned here is the contract:
 * a candidate list with the sourced/confirming fields, `matched_field`/`method`/`snapshot_date` and no score;
 * the exact possible-match and no-match wording; and validation that fails a score-like field or a no-match
 * answer missing the snapshot date or scope.
 */

const SNAPSHOT_DATE = "2026-12-18";

const SNAPSHOT: OfacScreenSnapshot = {
  snapshot_date: SNAPSHOT_DATE,
  records: [
    {
      ent_num: "36",
      name: "AEROCARIBBEAN AIRLINES",
      type: "entity",
      programs: ["CUBA"],
      aliases: [
        { name: "AEROCARIBBEAN", type: "aka" },
        { name: "AERO-CARIBBEAN AIRLINES", type: "fka" },
      ],
      addresses: [
        {
          address: "Ave 23 y 12, Vedado",
          city: "Havana",
          state: null,
          postal_code: null,
          country: "Cuba",
        },
      ],
      remarks: {
        dob: [],
        pob: ["Cuba"],
        nationality: ["Cuba"],
        digital_currency_addresses: [],
        raw: "POB Cuba; nationality Cuba",
      },
    },
    {
      ent_num: "6916",
      name: "ALI, Ahmed Mohammed Hamed",
      type: "individual",
      programs: ["SDGT"],
      aliases: [{ name: "ALI, Ahmed Mohammed", type: "aka" }],
      addresses: [
        {
          address: "Unknown",
          city: null,
          state: null,
          postal_code: null,
          country: "Somalia",
        },
      ],
      remarks: {
        dob: ["1965"],
        pob: ["Somalia"],
        nationality: ["Somalia"],
        digital_currency_addresses: [],
        raw: "DOB 1965; POB Somalia",
      },
    },
    {
      ent_num: "52304",
      name: "MOHAMMED ALI AL THAWR EXCHANGE",
      type: "entity",
      programs: ["SDGT"],
      aliases: [],
      addresses: [
        {
          address: "Sanaa",
          city: "Sanaa",
          state: null,
          postal_code: null,
          country: "Yemen",
        },
      ],
      remarks: {
        dob: [],
        pob: [],
        nationality: [],
        digital_currency_addresses: [],
        raw: "",
      },
    },
    {
      ent_num: "4632",
      name: "BANK MARKAZI JOMHOURI ISLAMI IRAN",
      type: "entity",
      programs: ["IRAN-EO13902"],
      aliases: [{ name: "CENTRAL BANK OF IRAN", type: "aka" }],
      addresses: [
        {
          address: "Tehran",
          city: "Tehran",
          state: null,
          postal_code: null,
          country: "Iran",
        },
      ],
      remarks: {
        dob: [],
        pob: [],
        nationality: ["Iran"],
        digital_currency_addresses: ["TRX TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE"],
        raw: "Digital Currency Address - TRX TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      },
    },
  ],
};

function allKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((item) => allKeys(item, out));
  } else if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      out.push(key);
      allKeys(child, out);
    }
  }
  return out;
}

describe("OFAC screen response contract", () => {
  it("returns a possible-match candidate list with the sourced and confirming fields, never a score", () => {
    const body = screenOfac(SNAPSHOT, "AEROCARIBBEAN AIRLINES");

    expect(body.verdict).toBe("possible_match");
    expect(body.wording).toBe(
      "possible match — review as of 2026-12-18 (OFAC SDN + consolidated non-SDN, US programmes)",
    );
    expect(body.snapshot_date).toBe(SNAPSHOT_DATE);
    expect(body.scope).toBe("OFAC SDN + consolidated non-SDN, US programmes");
    expect(body.candidate_count).toBe(1);
    expect(body.confirming_fields).toEqual([...OFAC_CONFIRMING_FIELDS]);

    const hit = body.candidates[0]!;
    expect(hit).toMatchObject({
      ent_num: "36",
      name: "AEROCARIBBEAN AIRLINES",
      type: "entity",
      programs: ["CUBA"],
      aliases: [
        { name: "AEROCARIBBEAN", type: "aka" },
        { name: "AERO-CARIBBEAN AIRLINES", type: "fka" },
      ],
      addresses: [
        {
          address: "Ave 23 y 12, Vedado",
          city: "Havana",
          state: null,
          postal_code: null,
          country: "Cuba",
        },
      ],
      remarks: {
        dob: [],
        pob: ["Cuba"],
        nationality: ["Cuba"],
        digital_currency_addresses: [],
        raw: "POB Cuba; nationality Cuba",
      },
      matched_field: "name",
      matched_value: "AEROCARIBBEAN AIRLINES",
      method: "exact",
      snapshot_date: SNAPSHOT_DATE,
    });
    expect(hit.confirming_fields).toEqual(expect.arrayContaining([...OFAC_CONFIRMING_FIELDS]));
    expect(validateOfacScreenResponse(body)).toEqual({ ok: true });
  });

  it("matches an alias exactly and says the alias matched", () => {
    const body = screenOfac(SNAPSHOT, "AERO-CARIBBEAN AIRLINES");
    expect(body.verdict).toBe("possible_match");
    expect(body.candidates[0]).toMatchObject({
      ent_num: "36",
      matched_field: "alias",
      matched_value: "AERO-CARIBBEAN AIRLINES",
      method: "exact",
    });
  });

  it("returns a common name as a deterministic token-subset candidate list, not a single hit", () => {
    const body = screenOfac(SNAPSHOT, "Mohammed Ali");
    expect(body.verdict).toBe("possible_match");
    expect(body.candidates.map((candidate) => candidate.ent_num)).toEqual(["6916", "52304"]);
    expect(body.candidates.every((candidate) => candidate.method === "token")).toBe(true);
    expect(body.candidates.every((candidate) => candidate.snapshot_date === SNAPSHOT_DATE)).toBe(true);
    // A candidate carries DOB/POB/address so a common-name hit can be dismissed without another lookup.
    expect(body.candidates[0]!.remarks).toMatchObject({ dob: ["1965"], pob: ["Somalia"] });
    expect(body.candidates[0]!.addresses[0]!.country).toBe("Somalia");
  });

  it("returns no-match with the exact scoped wording, snapshot date and scope, never an empty answer", () => {
    const body = screenOfac(SNAPSHOT, "Zzzq Nonexistent Person Xyzzy");
    expect(body.verdict).toBe("no_match");
    expect(body.wording).toBe(
      "no match as of 2026-12-18 (OFAC SDN + consolidated non-SDN, US programmes)",
    );
    expect(body.snapshot_date).toBe("2026-12-18");
    expect(body.scope).toBe("OFAC SDN + consolidated non-SDN, US programmes");
    expect(body.candidates).toEqual([]);
    expect(body.candidate_count).toBe(0);
    expect(body.disclaimer).toMatch(/not a clearance/i);
    expect(validateOfacScreenResponse(body)).toEqual({ ok: true });
  });

  it("is deterministic and carries no score-like key anywhere in the response", () => {
    const one = screenOfac(SNAPSHOT, "AEROCARIBBEAN AIRLINES");
    const two = screenOfac(SNAPSHOT, "AEROCARIBBEAN AIRLINES");
    expect(JSON.stringify(one)).toBe(JSON.stringify(two));

    const forbidden = allKeys(one).filter((key) => isForbiddenScoreFieldName(key));
    expect(forbidden).toEqual([]);
    expect(isForbiddenScoreFieldName("risk_score")).toBe(true);
    expect(isForbiddenScoreFieldName("score")).toBe(true);
    expect(isForbiddenScoreFieldName("risk_scores")).toBe(true);
    expect(isForbiddenScoreFieldName("confidence")).toBe(true);
    expect(isForbiddenScoreFieldName("underscore")).toBe(false);
  });

  it("fails a response that carries a risk score field", () => {
    const good = screenOfac(SNAPSHOT, "AEROCARIBBEAN AIRLINES");

    const topLevel = structuredClone(good) as OfacScreenResponse & { risk_score?: number };
    topLevel.risk_score = 0.92;
    const topVerdict = validateOfacScreenResponse(topLevel);
    expect(topVerdict.ok).toBe(false);
    if (!topVerdict.ok) {
      expect(topVerdict.errors.some((issue) => issue.path === "risk_score" && /score/i.test(issue.message))).toBe(
        true,
      );
    }
    expect(() => assertOfacScreenResponse(topLevel)).toThrow(/score/i);

    const onCandidate = structuredClone(good);
    (onCandidate.candidates[0] as unknown as Record<string, unknown>).score = 0.99;
    const candidateVerdict = validateOfacScreenResponse(onCandidate);
    expect(candidateVerdict.ok).toBe(false);
    if (!candidateVerdict.ok) {
      expect(candidateVerdict.errors.some((issue) => /candidates\[0\]\.score/.test(issue.path))).toBe(true);
    }
  });

  it("fails a no-match answer without the snapshot date", () => {
    const noMatch = screenOfac(SNAPSHOT, "Zzzq Nonexistent Person Xyzzy");
    const missingDate = structuredClone(noMatch) as Partial<OfacScreenResponse>;
    delete missingDate.snapshot_date;

    const verdict = validateOfacScreenResponse(missingDate);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(
        verdict.errors.some((issue) => issue.path === "snapshot_date" && /required/i.test(issue.message)),
      ).toBe(true);
    }
    expect(() => assertOfacScreenResponse(missingDate)).toThrow(/snapshot_date/i);
  });

  it("fails a no-match answer without the scope", () => {
    const noMatch = screenOfac(SNAPSHOT, "Zzzq Nonexistent Person Xyzzy");
    const missingScope = structuredClone(noMatch) as Partial<OfacScreenResponse>;
    delete missingScope.scope;

    const verdict = validateOfacScreenResponse(missingScope);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.errors.some((issue) => issue.path === "scope" && /required/i.test(issue.message))).toBe(true);
    }
    expect(() => assertOfacScreenResponse(missingScope)).toThrow(/scope/i);
  });

  it("fails a no-match answer missing both the snapshot date and the scope, and a mismatched wording", () => {
    const noMatch = screenOfac(SNAPSHOT, "Zzzq Nonexistent Person Xyzzy");
    const stripped = structuredClone(noMatch) as Partial<OfacScreenResponse>;
    delete stripped.snapshot_date;
    delete stripped.scope;
    const verdict = validateOfacScreenResponse(stripped);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.errors.some((issue) => issue.path === "snapshot_date")).toBe(true);
      expect(verdict.errors.some((issue) => issue.path === "scope")).toBe(true);
    }

    const wrongWording = structuredClone(noMatch);
    wrongWording.wording = "no match";
    expect(validateOfacScreenResponse(wrongWording).ok).toBe(false);
  });

  it("fails closed when the snapshot is missing, empty or undated — never a no-match", () => {
    expect(() => screenOfac({ ...SNAPSHOT, snapshot_date: "" }, "AEROCARIBBEAN AIRLINES")).toThrow(
      OfacScreenUnavailableError,
    );
    expect(() => screenOfac({ snapshot_date: SNAPSHOT_DATE, records: [] }, "AEROCARIBBEAN AIRLINES")).toThrow(
      OfacScreenUnavailableError,
    );
    expect(() =>
      screenOfac({ snapshot_date: "not-a-date", records: SNAPSHOT.records }, "AEROCARIBBEAN AIRLINES"),
    ).toThrow(/snapshot_date/);
  });

  it("rejects an empty or over-long name instead of screening nothing", () => {
    expect(() => screenOfac(SNAPSHOT, "   ")).toThrow(OfacScreenInputError);
    expect(() => screenOfac(SNAPSHOT, "x".repeat(201))).toThrow(OfacScreenInputError);
  });

  it("derives the wording from the verdict and date, never from a retyped string", () => {
    expect(ofacScreenWording("possible_match", SNAPSHOT_DATE)).toBe(
      `possible match — review as of ${SNAPSHOT_DATE} (${OFAC_SCREEN_SCOPE})`,
    );
    expect(ofacScreenWording("no_match", SNAPSHOT_DATE)).toBe(
      `no match as of ${SNAPSHOT_DATE} (${OFAC_SCREEN_SCOPE})`,
    );
  });
});
