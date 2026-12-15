/**
 * #1226 — a findings predicate that cites another subject must cite a subject with a file.
 *
 * R357 measured the whole findings corpus: 43 distinct R ids are cited by a count with no set phrase in
 * the sentence, 42 of them land on a file that names its own set, and the only dead end is R230 — cited
 * by r280, with no `docs/research/r230-*.md` anywhere. So the durable rule is a missing-file refusal,
 * not a depth limit:
 *
 *   1. A findings predicate that cites `R<n>` must have a matching `docs/research/r<n>-*.md`.
 *   2. The check stops at one hop: it proves the cited subject exists and never chases that subject's
 *      own citations on behalf of the citing file.
 *   3. The back catalogue is grandfathered by subject sequence, exactly as #1187 does: R158 onward is
 *      checked, subjects before R158 are skipped. This is forward-only and never a retro-fit.
 *
 * The predicate is the sentence that explains a population count (the same accepted "names its set"
 * form #1187 reads: a count beside a URL, path or R-id), or a `set:` line in the `## Sets` block. A
 * citation in unrelated prose is not a predicate and is not refused here.
 */

/** Subjects before R158 are grandfathered, the same threshold #1187 uses in the ops findings check. */
export const GRANDFATHER_BEFORE = 158;

/** The subject sequence in `r<N>-*.md`, or 0 when the name does not carry one. */
export function fileSeq(filename) {
  const match = /^r(\d+)-.*\.md$/i.exec(String(filename ?? ''));
  return match ? Number(match[1]) : 0;
}

/** Is this file a findings subject? */
export function isFindingsFile(filename) {
  return fileSeq(filename) > 0;
}

/** Is this subject outside the forward rule because it predates R158? */
export function isGrandfathered(seq) {
  return seq > 0 && seq < GRANDFATHER_BEFORE;
}

/** Population nouns, matching #1187's finding-sets reader so the two checks agree on what a count is. */
const POPULATION_NOUNS = new Set([
  'host', 'hostname', 'seller', 'row', 'transfer', 'payee', 'provider', 'operator', 'block', 'wallet',
  'payer', 'request', 'file', 'state', 'page', 'listing', 'origin', 'resource', 'event', 'call', 'url',
  'site', 'subdomain', 'address', 'claimant', 'group', 'endpoint', 'server', 'offer', 'challenge',
  'buyer', 'directory', 'portal', 'registry', 'member', 'document', 'record', 'subject', 'agent',
  'market', 'county', 'jurisdiction', 'transaction', 'settlement', 'token', 'contract', 'chain',
  'property', 'entry', 'name', 'probe', 'dataset',
]);

/** `sellers` -> `seller`, `entries` -> `entry`; declarations and mentions share it. */
export function normaliseNoun(noun) {
  const n = String(noun ?? '').toLowerCase();
  if (n.endsWith('ies') && n.length > 4) return `${n.slice(0, -3)}y`;
  if (/(?:ses|xes|ches|shes|zes)$/.test(n)) return n.slice(0, -2);
  if (n.endsWith('s') && !n.endsWith('ss') && n.length > 3) return n.slice(0, -1);
  return n;
}

function isPopulationNoun(noun) {
  return POPULATION_NOUNS.has(normaliseNoun(noun));
}

/** Does this line carry a population count (`34 hosts`, `2,361 sellers`, ...)? */
function hasPopulationCount(line) {
  for (const match of line.matchAll(/\b(\d[\d,]*(?:\.\d+)?)\s+([A-Za-z][A-Za-z-]*)\b/g)) {
    if (!isPopulationNoun(match[2])) continue;
    const before = line.slice(Math.max(0, (match.index ?? 0) - 8), match.index ?? 0);
    // A price, id, standard or protocol status is not a count of a population.
    if (/[$#`]$/.test(before)) continue;
    if (/(?:ERC|EIP|BIP|RFC)[- ]$/i.test(before)) continue;
    if (match[1] === '402' && /(?:x|\b402)$/i.test(before)) continue;
    if (match[1] === '402' && ['challenge', 'response', 'body', 'error', 'status', 'payment'].includes(normaliseNoun(match[2]))) continue;
    return true;
  }
  return false;
}

/** R subject ids on one line, e.g. `R230` -> 230. */
function citedIds(line) {
  return [...line.matchAll(/\bR(\d+)\b/gi)].map((match) => Number(match[1]));
}

/**
 * Every citation of another subject in a file's predicates, with its line.
 *
 * A line is a predicate when it is a prose line carrying both a population count and an `R<n>` (the
 * `namesSetInLine` form #1187 accepts), or a `set:` declaration inside `## Sets` naming an `R<n>` as
 * its source. Fenced code and the rest of the Sets block are not prose counts.
 */
export function predicateCitations(body) {
  const out = [];
  let inSets = false;
  let inFence = false;
  String(body ?? '').split('\n').forEach((line, index) => {
    if (/^##\s+/.test(line)) inSets = /^##\s+Sets\b/.test(line);
    if (/^```/.test(line)) { inFence = !inFence; return; }
    if (inFence) return;
    const ids = citedIds(line);
    if (!ids.length) return;
    if (inSets) {
      if (!/^\s*(?:[-*]\s*)?set\s*:/i.test(line)) return;
    } else if (!hasPopulationCount(line)) {
      return;
    }
    for (const cited of ids) out.push({ line: index + 1, cited, text: line.trim() });
  });
  return out;
}

/**
 * Audit a list of findings files ({ name, body }). The available subject set is built from the file
 * names in the same directory. Checking a citation is an existence test on that set only — the cited
 * file's body is never followed for a second hop.
 */
export function auditFindingPredicates(files) {
  const findings = (files ?? []).filter((file) => isFindingsFile(file.name));
  const available = new Set(findings.map((file) => fileSeq(file.name)));
  const problems = [];
  let grandfathered = 0;
  let checked = 0;
  let citations = 0;

  for (const file of findings) {
    const seq = fileSeq(file.name);
    if (isGrandfathered(seq)) {
      grandfathered++;
      continue;
    }
    checked++;
    for (const cite of predicateCitations(file.body)) {
      // A file citing itself is naming its own subject, not another one to resolve.
      if (cite.cited === seq) continue;
      citations++;
      if (!available.has(cite.cited)) {
        problems.push({
          file: file.name,
          line: cite.line,
          cited: `R${cite.cited}`,
          why: `predicate cites R${cite.cited} but docs/research/r${cite.cited}-*.md does not exist`,
        });
      }
    }
  }

  return { findings: findings.length, grandfathered, checked, citations, problems };
}
