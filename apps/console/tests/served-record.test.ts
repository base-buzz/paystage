import { describe, expect, it } from "vitest";

import {
  MissingSnapshotIdError,
  assertServedRecord,
  findServedRecord,
  type ServedRecord,
} from "@/lib/served-record";

const HASH = `sha256:${"a".repeat(64)}`;

function record(overrides: Partial<ServedRecord> = {}): ServedRecord {
  return {
    dataset: "demo-portal",
    key: "1",
    snapshot_id: `demo-portal@2026-12-03#${HASH}`,
    snapshot_date: "2026-12-03",
    content_hash: HASH,
    snapshot_file: "docs/state/socrata/demo-portal/2026-12-03.json",
    values: { id: "1", name: "alpha" },
    ...overrides,
  };
}

describe("#669 served records", () => {
  it("accepts a record whose snapshot_id carries its own hash and date", () => {
    expect(() => assertServedRecord(record())).not.toThrow();
  });

  it("refuses a record with no snapshot_id", () => {
    const stripped = record();
    delete (stripped as Partial<ServedRecord>).snapshot_id;
    expect(() => assertServedRecord(stripped)).toThrow(MissingSnapshotIdError);
  });

  it("refuses an id that names a different hash", () => {
    expect(() => assertServedRecord(record({ snapshot_id: `demo-portal@2026-12-03#sha256:${"0".repeat(64)}` }))).toThrow(
      MissingSnapshotIdError,
    );
  });

  it("resolves the newest capture on or before the date, never a later one", () => {
    const older = record({ snapshot_date: "2026-11-26", snapshot_id: `demo-portal@2026-11-26#${HASH}` });
    const newer = record();
    expect(findServedRecord([newer, older], { dataset: "demo-portal", key: "1", date: "2026-12-01" })?.snapshot_date).toBe(
      "2026-11-26",
    );
    expect(findServedRecord([newer, older], { dataset: "demo-portal", key: "1", date: "2026-12-03" })?.snapshot_date).toBe(
      "2026-12-03",
    );
    expect(findServedRecord([newer, older], { dataset: "demo-portal", key: "2", date: "2026-12-03" })).toBeNull();
  });
});
