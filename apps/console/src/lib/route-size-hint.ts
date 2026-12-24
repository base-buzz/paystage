/**
 * #1301: the advertised size hint on a route row.
 *
 * 225 route descriptions across 33 hosts state a count ("8 pages", "up to 5 pages", "up to 100 results",
 * "first ~48 items", mostly x402helper and nginx402). No discovery index carries a size field; a description's
 * limit is the seller's own sentence and most are page/result limits, not bytes. So this is parsed from the
 * description, shown as **advertised**, and never claimed as a measured payload size.
 */

export interface SizeHint {
  /** The seller's own words, trimmed to the matched phrase (e.g. `up to 100 results`). */
  text: string;
  /** The count the sentence states. */
  number: number;
  /** The unit the sentence uses, singular (e.g. `result`). */
  unit: string;
}

export const SIZE_HINT_NOT_STATED = "not stated";

/**
 * What a size hint is, in the words the route view prints beside it. A description's limit is prose the seller wrote;
 * it is not a measurement of what the endpoint returns.
 */
export const SIZE_HINT_NOTE =
  "A size hint is parsed from the seller's description — an advertised limit in its own words (a page or result count), not a measured payload size and not a promise the endpoint honours it.";

/** The units a seller states a limit in. A number without one of these is not a size hint. */
const UNIT =
  "(pages?|results?|items?|rows?|records?|entries|documents?|videos?|comments?|posts?|markets?|endpoints?|characters?|tokens?|tweets?|transactions?|blocks?|lines?|points?|cities?|files?|images?|articles?|leads?|profiles?|listings?|requests?|responses?)";

/** `first ~48 items`, `up to 100 results`, `max 5 pages`, `8 pages` — the number and the unit, with its qualifier. */
const SIZE_HINT_RE = new RegExp(
  `(?:\\b(?:up to|at most|max(?:imum)?|first|top|limit(?:ed)? to)\\s+)?(?:~|about |around |approx\\.? )?(\\d[\\d,]*)\\s+${UNIT}\\b`,
  "i",
);

/** Parse the advertised size hint out of a route description. Null when the description states no count. */
export function parseSizeHint(description: string | null | undefined): SizeHint | null {
  if (!description) return null;
  const match = SIZE_HINT_RE.exec(description);
  if (!match) return null;
  const number = Number(match[1].replaceAll(",", ""));
  if (!Number.isFinite(number) || number <= 0) return null;
  const raw = match[0].replace(/\s+/g, " ").trim();
  const unit = match[2].toLowerCase().replace(/s$/, "");
  return { text: raw, number, unit };
}

/** The label the route view prints for a hint: `advertised: up to 100 results`. */
export function sizeHintLabel(hint: SizeHint): string {
  return `advertised: ${hint.text}`;
}
