/**
 * The advertised size hint in a route description (#1301).
 *
 * A route description is the seller's own prose. Some descriptions state a count — "8 pages",
 * "up to 100 results", "first ~48 items", "billed per 100 rows" — and that count is a **hint the
 * seller advertises**, never a measured payload size. Most hints are page/result/item limits, not
 * bytes; the atlas carries no payload-size field.
 *
 * `parseSizeHint` returns the matched phrase (`text`), the numeric value (`number`) and its unit
 * (`unit`), or `null` when the description states no count. It keeps the seller's words (including
 * qualifiers such as "up to" or "~") so the route view can print `advertised: up to 100 results`
 * instead of inventing a measurement.
 */

/** Count units seen in the atlas prose hints. `sources` is plural-only because "2-4 source URLs" is a range. */
const UNIT_PATTERN = String.raw`pages?|results?|items?|rows?|records?|entr(?:y|ies)|sources`;

/**
 * Optional limit wording before the number. Word qualifiers need whitespace after them; the
 * `≤`/`<=` signs do not ("≤20 pages").
 */
const QUALIFIER_PATTERN = String.raw`(?:(?:up to|at most|billed per|priced per|per|maximum|max\.?|limit(?: of)?|first|last|latest|top|about|around|approximately)\s+|(?:≤|<=)\s*)?`;

const SIZE_HINT = new RegExp(
  String.raw`(?<![\w.,/-])(?<phrase>${QUALIFIER_PATTERN}~?\s*(?<number>\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:[-–]\s*)?(?<unit>${UNIT_PATTERN}))\b`,
  "gi",
);

/** A four-digit year in front of a result/title noun is a year, not a size hint ("World Cup 2026 results"). */
const YEAR = /^(?:19|20)\d{2}$/;

function looksLikeYear(description, match) {
  const number = match.groups.number.replace(/,/g, "");
  if (!YEAR.test(number)) return false;
  const before = description.slice(0, match.index).trimEnd();
  const previousWord = before.match(/([A-Za-z][A-Za-z'’-]*)$/)?.[1] ?? "";
  return previousWord !== "" && /^[A-Z]/.test(previousWord);
}

/**
 * @param {string | null | undefined} description
 * @returns {{ text: string, number: number, unit: string } | null}
 */
export function parseSizeHint(description) {
  if (typeof description !== "string" || description.trim() === "") return null;
  // Search each candidate from left to right; a false-positive year does not hide a later real hint.
  SIZE_HINT.lastIndex = 0;
  for (let match = SIZE_HINT.exec(description); match; match = SIZE_HINT.exec(description)) {
    if (looksLikeYear(description, match)) continue;
    const phrase = match.groups.phrase.trim().replace(/\s+/g, " ");
    const number = Number(match.groups.number.replace(/,/g, ""));
    const unit = match.groups.unit.toLowerCase();
    const text = phrase.slice(0, phrase.length - match.groups.unit.length) + unit;
    return { text, number, unit };
  }
  return null;
}

/** The view's label for one route row: `advertised: up to 100 results`, or `not stated`. */
export function sizeHintLabel(hint) {
  return hint ? `advertised: ${hint.text}` : "not stated";
}
