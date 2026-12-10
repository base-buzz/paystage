/** Types for the demo-pass cap derivation (#958). */

export interface PassCapCeiling {
  id: string;
  label: string;
  amount: string;
  amountText: string;
  window: string | null;
  rule: string;
}

export interface PassCapDocument {
  schema: string;
  unit: string;
  caps: PassCapCeiling[];
  pass: {
    serial: string;
    description: string | null;
    archive: string;
    passJsonSha1: string;
    committedOn: string;
  };
  sources: { meaning: string; archive: string; field: string };
}

export declare function derivePassCap(input: { archive: Buffer; committedOn: string }): PassCapDocument;
export declare function validatePassCap(document: unknown): string[];
export declare const PASS_ARCHIVE_FILE: string;
export declare const PASS_JSON_ENTRY: string;
export declare const PASS_MANIFEST_ENTRY: string;
export declare const PASS_CAP_UNIT: string;
