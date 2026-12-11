/**
 * The provenance block carried by the two data-derived answers (#964).
 *
 * Both answers are derived from somebody else's register, and both already carry the raw material for
 * this block: GLEIF's resolution has a `fetchedAt` and the Golden Copy publish date, and the MBIE
 * record has `provenance.observedAt`/`sourceVersion` and `freshness`. This type is the one place that
 * names the three fields a reader — or a test — can check without knowing which upstream it came from:
 *
 *   - `source`  the URL where the source has one, otherwise the register/list name;
 *   - `version` the stored or published dataset version, or `null` when the source supplied none.
 *               **Never a composed or guessed string** — a version this host made up is not a version;
 *   - `readAt`  when the data was **read from the source**, copied out of the stored record or the
 *               resolution, never read from the clock while the response is being built. The time of
 *               the response is not the time of the read, and conflating them would be a false date.
 *
 * `readAt` is an ISO-8601 timestamp. The routes bind it with the exact upstream value so a caller can
 * compare it with `version`; a test asserts it parses and is not later than the moment of the fetch.
 */
export interface ProvenanceBlock {
  source: string;
  version: string | null;
  readAt: string;
}
