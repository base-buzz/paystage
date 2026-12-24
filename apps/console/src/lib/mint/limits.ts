/**
 * The two byte caps a seller meets on mint402, in one place.
 *
 * `INSPECT_MAX_BYTES` is the inspection cap: `/api/mint/inspect` refuses a source over it with `body_too_large`
 * rather than truncating it. `MAX_UPSTREAM` is the reply slice: a paid `fetch:` call returns the first
 * `MAX_UPSTREAM` bytes of the source. Both are enforced elsewhere, and both are stated before minting on the mint
 * page and in mint402.xyz's `llms.txt`, built from these constants so the copy cannot drift from the limits.
 *
 * The seller-facing sentence is generated below from both constants, so a change to either cap moves the copy with
 * it.
 */
export const INSPECT_MAX_BYTES = 256 * 1024;
export const MAX_UPSTREAM = 65_536;

/** 1 KB = 1024 bytes, the unit the constants are written in. */
function kb(bytes: number): string {
  const value = bytes / 1024;
  return `${Number.isInteger(value) ? value : value.toFixed(1)} KB`;
}

export const INSPECT_CAP_LABEL = kb(INSPECT_MAX_BYTES);
export const REPLY_CAP_LABEL = kb(MAX_UPSTREAM);

/** The seller-facing sentence shared by the mint page and the mint's `llms.txt`. */
export const MINT_BYTE_CAPS_COPY =
  `Inspection reads up to ${INSPECT_CAP_LABEL}; a minted reply returns up to ${REPLY_CAP_LABEL} of the source; ` +
  `a larger dataset can be minted as a snapshot in a size tier.`;
