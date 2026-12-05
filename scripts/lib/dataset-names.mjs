/**
 * #724 — the naming rule, offline and pure so both the guard and its test can use it.
 *
 * R84 measured that three published lists measure three different things: a state's **escheated
 * property** file (~10% of residents), municipal **uncashed cheques** (~0.1%) and a **name lookup**
 * index (no amounts). Selling one as another misrepresents all three, so the product is named
 * unclaimed property and a page may not use that phrase for a cheque list.
 *
 * The classification is NOT re-invented here: it reads the facts the #723 artefact already recorded
 * for each dataset (`name`, `tabular`, `amountColumns`, `ownerColumns`) and applies R84's categories:
 *
 *   - a cheque list is named for cheques or carries a `check_amount`-style column;
 *   - a dataset with no amount column, no owner column, or no tabular rows is a name lookup;
 *   - anything else is the escheated-property list.
 *
 * `unclaimed money` is never a product name — it is the phrase the cheque list uses.
 */

export const CLASS_IDS = ["escheated-property", "uncashed-cheques", "name-lookup"];

const CHEQUE_NAME = /\b(?:cheques?|checks?|payroll)\b/i;
const CHEQUE_COLUMN = /check_?amount|cheque_?amount/i;
const PROPERTY_PHRASE = /\bunclaimed[\s-]?property\b/i;
const CHEQUE_PHRASE = /\bunclaimed[\s-]?money\b/i;
/** A sentence that draws the distinction is allowed; a sentence that sells one as the other is not. */
const CONTRAST = /\b(?:not|never|separate|separately|distinct|different|rather than|not the same)\b/i;

/** Classify one #723 hit into one of the three #724 classes. */
export function classifyDataset({ name = "", tabular = true, amountColumns = [], ownerColumns = [] } = {}) {
  const amounts = amountColumns ?? [];
  const owners = ownerColumns ?? [];
  if (CHEQUE_NAME.test(String(name)) || amounts.some((column) => CHEQUE_COLUMN.test(String(column)))) {
    return "uncashed-cheques";
  }
  if (!tabular || amounts.length === 0 || owners.length === 0) return "name-lookup";
  return "escheated-property";
}

/** The lower-case strings that name a cheque dataset on a page. */
export function chequeDatasetKeys(hit) {
  const keys = new Set();
  if (hit?.name) keys.add(String(hit.name).toLowerCase());
  if (hit?.resourceId) keys.add(String(hit.resourceId).toLowerCase());
  return [...keys];
}

/** Split rendered or source prose into sentences so a contrast in one sentence is not read as a claim in another. */
export function sentences(text) {
  return String(text ?? "")
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Find a page that uses "unclaimed property" for a cheque dataset. Pure: `pages` is
 * `[{ path, text }]`, `chequeKeys` is the list from `chequeDatasetKeys`.
 */
export function findMisnamedPages({ pages = [], chequeKeys = [] } = {}) {
  const problems = [];
  const keys = chequeKeys.map((key) => String(key).toLowerCase()).filter((key) => key.length > 3);
  for (const page of pages) {
    for (const sentence of sentences(page.text)) {
      if (!PROPERTY_PHRASE.test(sentence)) continue;
      const matched = keys.find((key) => sentence.toLowerCase().includes(key));
      if (!matched) continue;
      if (CONTRAST.test(sentence)) continue;
      problems.push(`${page.path}: calls "${matched}" unclaimed property — it is an uncashed-cheques dataset`);
    }
  }
  return problems;
}

/** The product's own name may not be a cheque phrase. */
export function findForbiddenName(value, label = "name") {
  return CHEQUE_PHRASE.test(String(value ?? "")) ? `${label}: "${value}" is an unclaimed-money name; the product is unclaimed property` : null;
}
