import { describe, expect, it } from "vitest";
import { addressKey, clean, nameTokens, ownerKey, ownerKeys, parseAddress, personName } from "../src/normalise.js";

describe("addresses", () => {
  it("expands street types and directions so portal spellings agree", () => {
    expect(addressKey("123 Main St, Albany NY")).toBe("123 MAIN STREET");
    expect(addressKey("123 MAIN STREET")).toBe("123 MAIN STREET");
    expect(addressKey("123 N Main Rd.")).toBe("123 NORTH MAIN ROAD");
    expect(addressKey("817  SYLVAN SHORES DR  SOUTH VIENNA 45369")).toBe("817 SYLVAN SHORES DRIVE");
    expect(addressKey("10068 S CHARLESTON PIKE SOUTH CHARLESTON 45368")).toBe("10068 SOUTH CHARLESTON PIKE");
  });

  it("keeps the unit in the key, however the source writes the designator", () => {
    expect(addressKey("12 Foo Ave Apt 3B")).toBe("12 FOO AVENUE #3B");
    expect(addressKey("12 Foo Avenue #3B, Albany NY")).toBe("12 FOO AVENUE #3B");
    expect(addressKey("12 Foo Ave Apt 3B")).not.toBe(addressKey("12 Foo Ave"));
  });

  it("parses number, street and unit separately", () => {
    expect(parseAddress("12-14 Foo Ave Apt 3B, Albany NY")).toEqual({
      number: "12-14",
      street: "FOO AVENUE",
      unit: "3B",
    });
    expect(parseAddress("   ")).toBeNull();
    expect(addressKey("")).toBeNull();
    expect(addressKey("#5")).toBeNull();
  });

  it("clean() drops punctuation and apostrophes without merging words", () => {
    expect(clean("St. Mary's Rd., Apt. 4")).toBe("ST MARYS RD APT 4");
  });
});

describe("owner keys", () => {
  it("normalises a person to FIRST LAST across middle names, suffixes and comma order", () => {
    expect(ownerKey("Johnson, Mark Wayne")).toBe("MARK JOHNSON");
    expect(ownerKey("Mark W. Johnson")).toBe("MARK JOHNSON");
    expect(ownerKey("Mark W. Johnson Jr.")).toBe("MARK JOHNSON");
    expect(ownerKey("JOHNSON, MARK WAYNE JR")).toBe("MARK JOHNSON");
    expect(personName("Mark", "Johnson", "W", "Jr")).toBe("Mark W Johnson Jr");
    expect(nameTokens("Johnson, Mark Wayne")).toEqual(["JOHNSON", "MARK", "WAYNE"]);
  });

  it("keeps every distinctive word of an entity after the legal form", () => {
    expect(ownerKey("YHB Long Beach LLC")).toBe("YHB LONG BEACH");
    expect(ownerKeys("YHB Long Beach LLC")).toContain("YHB LONG BEACH");
    expect(ownerKeys("YHB Long Beach")).toContain("YHB LONG BEACH");
    expect(ownerKey("Acme Properties, LLC")).toBe("ACME PROPERTIES");
    expect(ownerKey("Acme Holdings LLC")).toBe("ACME HOLDINGS");
    expect(ownerKey("Acme Properties, LLC")).not.toBe(ownerKey("Acme Holdings LLC"));
  });

  it("returns null when nothing distinctive is left", () => {
    expect(ownerKey("")).toBeNull();
    expect(ownerKey("LLC")).toBeNull();
    expect(ownerKey("The of and")).toBeNull();
  });
});
