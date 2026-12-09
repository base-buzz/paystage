/**
 * Sample an API response by offset stride or by a seeded uniform draw — never by prefix (#918).
 *
 * R918 found the shape this module exists to refuse: a script reads a population from the
 * observatory (or from an artefact captured from it), takes `rows.slice(0, n)`, and publishes the
 * result as a sample of the population. A prefix is not a sample of a list whose order means
 * something. The observatory's listings are ranked (transfers, calls, price), its captures append
 * in discovery order, and its provider lists are sorted by host — so the first n rows are the
 * busiest end, the oldest end, or the alphabetical head, and a number read off them is a fact
 * about the head published as a fact about the whole.
 *
 * ## Ordering this module assumes
 *
 * Input order is whatever the caller passes; the sampler never reorders the population before
 * choosing (it only sorts the *chosen indices* for a readable, repeatable output order). The
 * caller must therefore know what its input order is:
 *
 *  - **Meaningful order** (ranked by transfers/calls/price, newest first, etc.): a prefix is
 *    biased toward the head. `stride` still spreads across the ranking; `uniform` is the draw
 *    that does not depend on the ranking at all. `prefix` is refused.
 *  - **Arbitrary order** (JSON object iteration, fetch completion order): either mode is valid,
 *    but the stride positions change when the capture order changes. Sort into a stable,
 *    measurement-independent order first — host ascending is the convention in this repo — so
 *    the same population yields the same sample on the next run.
 *  - **Already sorted for presentation** (e.g. `targets.sort((a, b) => a.host.localeCompare(b.host))`):
 *    keep that sort, then stride. Do **not** replace it with a prefix slice.
 *
 * If the input is unsorted and the caller needs a reproducible sample, the caller must sort it
 * deterministically before calling. An unsorted input is not an error — a random uniform draw is
 * still reproducible from its seed — but a stride over an unsorted list is only as stable as the
 * list's order is, and the module cannot tell you what that order means.
 *
 * ## Sampling contract
 *
 *  - `n` is the number of rows wanted. The caller passes the **whole population** and `n`; it must
 *    never slice first. A pre-sliced array is indistinguishable from a genuinely smaller
 *    population, so the tool cannot detect that mistake — it can only refuse the explicit
 *    `prefix` request and state the contract here.
 *  - `stride` picks every `k = ceil(rows.length / n)`-th row, starting at offset 0 (stable and
 *    documented). The chosen count is `ceil(rows.length / k)`, which is `n` for a population well
 *    above `n` (100 rows, n=10 → indices 0, 10, … 90). When `n` is close to the population size
 *    the stride may pick fewer than `n`; pass `n = rows.length` to read the whole population.
 *  - `uniform` draws `n` distinct rows with a seeded mulberry32 PRNG. The same seed reproduces the
 *    same rows; a different seed gives a different draw. The seed is derived from the passed
 *    `seed` string, so it is reproducible from the command line without storing RNG state.
 *  - `prefix` throws `PrefixSampleRefused`, whose message names the bias. Unknown modes throw too.
 *
 * No dependencies: mulberry32 and FNV-1a are inlined below.
 */

/** The only modes that describe a sample. A prefix is deliberately absent from this list. */
export const SAMPLE_MODES = Object.freeze(["stride", "uniform"]);

/**
 * The one refusal text, exported so a caller or a test can assert the message without copying it.
 * It names the mechanism (`rows.slice(0, n)`) and the consequence (a head published as the whole).
 */
export const PREFIX_REFUSED_MESSAGE =
  "prefix sample refused: rows.slice(0, n) reads only the head of a list whose order is meaningful " +
  "(ranked by transfers, price, recency or host), so the head is measured and the population is " +
  "described — pass the whole population with mode 'stride' (every ceil(len/n)-th row from offset 0) " +
  "or mode 'uniform' (seeded draw), never a prefix";

/** Thrown when a caller asks for `mode: "prefix"` (or an alias of it). */
export class PrefixSampleRefused extends Error {
  constructor() {
    super(PREFIX_REFUSED_MESSAGE);
    this.name = "PrefixSampleRefused";
  }
}

/** FNV-1a over the seed string, 32-bit. Small, deterministic, and enough to seed mulberry32. */
function seedState(seed) {
  const text = String(seed);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32: 32-bit state, uniform in [0, 1), no dependency. */
function mulberry32(state) {
  let a = state >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The indices a stride with `n` takes from a population of `length`. Exported for the test/README. */
export function strideIndices(length, n) {
  if (!Number.isInteger(length) || length < 0) throw new TypeError("strideIndices: length must be a non-negative integer");
  if (!Number.isInteger(n) || n < 1) throw new TypeError("strideIndices: n must be a positive integer");
  if (length === 0) return [];
  const k = Math.ceil(length / n);
  const indices = [];
  for (let index = 0; index < length; index += k) indices.push(index);
  return indices;
}

/**
 * Sample `rows` by `mode` ("stride" or "uniform"), refusing a prefix by construction.
 *
 * @param {readonly unknown[]} rows The **whole** population, in whatever order the caller documents.
 * @param {object} options
 * @param {number} [options.n] Rows wanted; defaults to the population size (i.e. read everything).
 * @param {"stride"|"uniform"} [options.mode] Defaults to "stride".
 * @param {string|number} [options.seed] Required for "uniform"; ignored by "stride".
 * @returns {unknown[]} The chosen rows, in ascending source-index order (stable output).
 */
export function sampleRows(rows, { n = rows?.length, mode = "stride", seed } = {}) {
  if (!Array.isArray(rows)) throw new TypeError("sampleRows: rows must be an array (the whole population)");
  const normalized = String(mode).trim().toLowerCase();
  if (normalized === "prefix" || normalized === "head" || normalized === "first" || normalized === "slice") {
    throw new PrefixSampleRefused();
  }
  if (!SAMPLE_MODES.includes(normalized)) {
    throw new TypeError(`sampleRows: mode must be one of ${SAMPLE_MODES.join(", ")} (got ${JSON.stringify(mode)})`);
  }
  if (!Number.isInteger(n) || n < 1) throw new TypeError("sampleRows: n must be a positive integer");

  if (rows.length === 0) return [];
  if (rows.length <= n) return rows.slice();

  if (normalized === "stride") {
    return strideIndices(rows.length, n).map((index) => rows[index]);
  }

  if (seed === undefined || seed === null || String(seed).length === 0) {
    throw new TypeError("sampleRows: mode 'uniform' needs a seed so the draw is reproducible");
  }
  const random = mulberry32(seedState(seed));
  const pool = Array.from({ length: rows.length }, (_, index) => index);
  for (let i = 0; i < n; i += 1) {
    const j = i + Math.floor(random() * (rows.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool
    .slice(0, n)
    .sort((a, b) => a - b)
    .map((index) => rows[index]);
}
