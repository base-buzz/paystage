/**
 * The `/notes` writing surface: measured findings and buyer checklists.
 *
 * Two formats only — a published measurement and a checklist a
 * buyer can act on. An announcement is what the changelog already does. Every entry carries a
 * title, a date and at least one claim bound to a repository file or a check, so a reader can
 * open the proof rather than take the sentence on trust.
 *
 * `validateNotes` is called when this module loads and by the test suite; an entry without a
 * date fails both the build and the test, not just the render.
 */

export type NoteFormat = "checklist" | "measurement";

export type NoteBoundTo =
  | { kind: "file"; path: string }
  | { kind: "check"; path: string };

export interface NoteClaim {
  statement: string;
  boundTo: NoteBoundTo;
}

export interface NoteSection {
  heading: string;
  paragraphs: string[];
}

export interface NoteEntry {
  slug: string;
  title: string;
  /** ISO calendar date, `YYYY-MM-DD`. Required: an undated note is not a note. */
  date: string;
  format: NoteFormat;
  summary: string;
  sections: NoteSection[];
  claims: NoteClaim[];
}

export const GITHUB_BLOB_BASE = "https://github.com/base-buzz/paystage/blob/main/";

export const NOTES: readonly NoteEntry[] = [
  {
    slug: "before-you-pay-an-x402-seller",
    title: "Before you pay an x402 seller: a buyer's checklist",
    date: "2026-12-15",
    format: "checklist",
    summary:
      "Nine checks a buyer or an agent can run before signing an x402 payment, each bound to the file or check that proves it.",
    sections: [
      {
        heading: "How to use this list",
        paragraphs: [
          "Run these checks before signing an x402 payment, against the 402 challenge in front of you rather than a marketing page about the seller. Each item is bound to the repository file or check that makes it true; a failed item is a reason to stop or ask for review, not a score to average.",
          "This is a checklist a buyer can act on, not an announcement. It changes only when the checks behind it change.",
        ],
      },
      {
        heading: "What it cannot tell you",
        paragraphs: [
          "A passing checklist is not a delivery guarantee. The gate decides before the signature, and nothing here reverses a payment that has already settled. The local evaluator runs offline and reports no seller reputation; the hosted API adds domain and certificate age as a proxy, not delivery history. Anything that cannot be bound to a file or a check is not in the list.",
        ],
      },
    ],
    claims: [
      {
        statement:
          "Check the payee against the curated drainer list first: a listed payee returns do_not_pay with the reason `known drainer` before unknown-payee review runs.",
        boundTo: { kind: "file", path: "packages/preflight/src/evaluate.ts" },
      },
      {
        statement:
          "Do not read the drainer list as delivery history or as complete: every entry needs a public https citation and a read date inside 180 days, and the list prefers precision over recall.",
        boundTo: { kind: "check", path: "scripts/check-drainer-citations.mjs" },
      },
      {
        statement:
          "Run the evaluator locally before signing: it returns pay, review or do_not_pay with the rule that fired, and its tests cover each of the three verdicts.",
        boundTo: { kind: "check", path: "packages/preflight/tests/evaluate.test.ts" },
      },
      {
        statement:
          "Confirm the payment actually passes through the gate: an agent that signs directly, or uses a client you have not wrapped, never reaches preflight.",
        boundTo: { kind: "file", path: "docs/LIMITS.md" },
      },
      {
        statement:
          "Register the enforcement policy in the signing client: verdictPolicy runs after the 402 is parsed and before the payload is signed, and refuses any requirement the gate has not approved instead of signing it silently.",
        boundTo: { kind: "file", path: "packages/x402-guarded-client/src/policy.ts" },
      },
      {
        statement:
          "Treat a local pay verdict as a policy result, not a reputation report: the local evaluator makes no network calls and returns no seller_reputation; the hosted API adds domain and certificate age and turns pay into review for hosts under thirty days old.",
        boundTo: { kind: "file", path: "apps/hosted/src/routes/evaluate.ts" },
      },
      {
        statement:
          "Compare the seller's page price with the 402 challenge: a page-derived price is published only when its path answered, and a page/challenge disagreement is shown beside the row rather than averaged away.",
        boundTo: { kind: "check", path: "apps/console/tests/page-path-liveness.test.ts" },
      },
      {
        statement:
          "Verify a receipt offline against the published key: a tampered receipt, an unknown key id or an expired receipt fails verification instead of passing with a note.",
        boundTo: { kind: "check", path: "packages/receipt-verify/tests/verify.test.ts" },
      },
      {
        statement:
          "Do not treat authorisation as settlement: x402 has a settlement_pending state for a transaction that was broadcast but not confirmed, and the response must carry the transaction hash so you can reconcile before retrying.",
        boundTo: { kind: "file", path: "docs/writing/01-a-payment-has-two-jobs.md" },
      },
    ],
  },
  {
    slug: "three-per-call-services-two-resellable",
    title: "Three per-call services: two resellable, one not",
    date: "2026-12-10",
    format: "measurement",
    summary:
      "Only two of the three candidates the repo already priced have a resale path that can be quoted; court-document retrieval is published as not resellable with no margin.",
    sections: [
      {
        heading: "What was measured",
        paragraphs: [
          "The measurement compares the legal-entity lookup, the unclaimed-property screen and court-document retrieval on the one question that decides whether a resale row can exist: is there a quoted right to resell?",
          "The legal-entity lookup (GLEIF, CC0) and the unclaimed-property screen (Wisconsin publishes the register to locators) have one. Court-document retrieval does not, because PACER's fee schedule disclaims redistribution and Docket Alarm's terms forbid reselling, so the row carries no price and no margin.",
        ],
      },
      {
        heading: "How the margin is kept checkable",
        paragraphs: [
          "The $0.00124 per-settlement observation is quoted from its dated source (PayAI, read 2026-12-07) rather than typed into the page. The net margin on every resellable row is derived from our price minus the third-party price minus that fee, and the test recomputes each rendered margin from the same inputs.",
          "Raising a fourth candidate waits for a vendor's resale terms and a per-document price, both read.",
        ],
      },
    ],
    claims: [
      {
        statement:
          "Only two of the three per-call services priced in the repo have a quoted resale path: the legal-entity lookup and the unclaimed-property screen.",
        boundTo: { kind: "check", path: "apps/console/tests/human-services.test.ts" },
      },
      {
        statement:
          "Court-document retrieval is published as not resellable with no margin, because PACER's fee schedule disclaims redistribution and Docket Alarm's terms forbid reselling.",
        boundTo: { kind: "file", path: "apps/console/src/lib/human-services.json" },
      },
      {
        statement:
          "Every rendered margin is recomputed from our price, the third-party price and the $0.00124 settlement cost (PayAI, read 2026-12-07), never from a stored percentage or a typed dollar figure.",
        boundTo: { kind: "file", path: "apps/console/src/lib/human-services.ts" },
      },
      {
        statement:
          "The settlement cost is a dated third-party observation: $0.00124 per payment, read 2026-12-07, with the exact rate line kept beside it.",
        boundTo: { kind: "file", path: "apps/console/src/lib/settlement-cost.source.json" },
      },
    ],
  },
  {
    slug: "oklahoma-name-matches-precision-beside-recall",
    title: "Oklahoma name matches: precision, measured beside recall",
    date: "2026-12-05",
    format: "measurement",
    summary:
      "638 of 1,000 (63.8%) is recall, not a hit rate. Beside it, a sample of 100 recalled names found 16 plausible one-person matches (16.0%, 95% Wilson interval 10.1–24.4%).",
    sections: [
      {
        heading: "The two figures measure different things",
        paragraphs: [
          "Recall is the share of drawn names that returned at least one record by last name plus given-name initial: 638 of 1,000 (63.8%). It is not a hit rate and it was not adjusted.",
          "Precision is the share of recalled names sampled from that frame whose matching record carries the sampled full given name, a usable city and a usable street address: 16 of 100 (16.0%, 95% Wilson interval 10.1–24.4%). The denominators are different on purpose.",
        ],
      },
      {
        heading: "What the pair means for the price input",
        paragraphs: [
          "The 1–5% assumption is untested by this data, not contradicted. It is a claim-probability assumption about a specific person, and neither recall nor precision is a claim probability.",
          "A stricter sensitivity, requiring the sampled full name to resolve to exactly one address, gives 3 of 100 (3.0%, 95% CI 1.0–8.5%). The gap between 16% and 3% is the homonym problem itself.",
        ],
      },
    ],
    claims: [
      {
        statement:
          "Oklahoma name matches are recall, not precision: 638 of 1,000 names (63.8%) returned at least one record, and that figure is not a hit rate.",
        boundTo: { kind: "file", path: "apps/console/src/lib/unclaimed-hit-rate.generated.json" },
      },
      {
        statement:
          "In a random sample of 100 recalled names, 16 (16.0%, 95% Wilson interval 10.1–24.4%) plausibly belong to one person under the full-name-plus-city-and-address rule.",
        boundTo: { kind: "check", path: "scripts/check-unclaimed-hit-rate.mjs" },
      },
      {
        statement:
          "Both published figures are re-derived from their counts and Wilson intervals are recomputed from the same denominator; a zero denominator is an error, not 0%.",
        boundTo: { kind: "check", path: "apps/console/tests/unclaimed-hit-rate.test.ts" },
      },
      {
        statement:
          "The precision figure is a name-to-address corroboration rate, not a verified same-person claim, and it does not move the 1–5% price input.",
        boundTo: { kind: "file", path: "data/r789/precision.json" },
      },
    ],
  },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FORMATS: readonly NoteFormat[] = ["checklist", "measurement"];

/** Strict calendar-date check: `2026-02-31` must fail rather than roll into March. */
export function isValidNoteDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Throw on the first invalid entry, naming every problem found in one pass.
 * Called at module load, by the feed builder and by the test suite.
 */
export function validateNotes(entries: readonly unknown[]): void {
  const problems: string[] = [];
  const slugs = new Set<string>();

  if (!Array.isArray(entries)) {
    throw new Error("notes invalid: entries must be an array");
  }
  if (entries.length === 0) problems.push("no entries: the notes section cannot be empty");

  entries.forEach((raw, index) => {
    const entry = (raw ?? {}) as Partial<NoteEntry>;
    const label = typeof entry.slug === "string" && entry.slug.trim() ? entry.slug : `entry #${index + 1}`;

    if (typeof entry.slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug)) {
      problems.push(`${label}: slug must be lowercase kebab-case`);
    } else if (slugs.has(entry.slug)) {
      problems.push(`${label}: duplicate slug`);
    } else {
      slugs.add(entry.slug);
    }

    if (typeof entry.title !== "string" || !entry.title.trim()) {
      problems.push(`${label}: missing a title`);
    }
    if (entry.date === undefined || entry.date === null || entry.date === "") {
      problems.push(`${label}: missing a date`);
    } else if (!isValidNoteDate(entry.date)) {
      problems.push(`${label}: date must be a real calendar date in YYYY-MM-DD form, got ${JSON.stringify(entry.date)}`);
    }
    if (!FORMATS.includes(entry.format as NoteFormat)) {
      problems.push(`${label}: format must be "checklist" or "measurement"`);
    }
    if (typeof entry.summary !== "string" || !entry.summary.trim()) {
      problems.push(`${label}: missing a summary`);
    }
    if (!Array.isArray(entry.sections) || entry.sections.length === 0) {
      problems.push(`${label}: missing at least one section`);
    }
    if (!Array.isArray(entry.claims) || entry.claims.length === 0) {
      problems.push(`${label}: missing at least one claim bound to a file or a check`);
    } else {
      entry.claims.forEach((claim, claimIndex) => {
        const claimLabel = `${label} claim #${claimIndex + 1}`;
        if (!claim || typeof claim.statement !== "string" || !claim.statement.trim()) {
          problems.push(`${claimLabel}: missing a statement`);
        }
        const bound = claim?.boundTo;
        if (!bound || (bound.kind !== "file" && bound.kind !== "check")) {
          problems.push(`${claimLabel}: not bound to a file or a check`);
          return;
        }
        if (typeof bound.path !== "string" || !bound.path.trim()) {
          problems.push(`${claimLabel}: bound ${bound.kind} has no path`);
        } else if (bound.path.startsWith("/") || bound.path.includes("..")) {
          problems.push(`${claimLabel}: bound ${bound.kind} path must be repository-relative`);
        }
      });
    }
  });

  if (problems.length > 0) throw new Error(`notes invalid:\n- ${problems.join("\n- ")}`);
}

/** The code fails at import as well as in the tests, so a date cannot be dropped by a later edit. */
validateNotes(NOTES);

/** Newest first; ties are broken by slug so the order is stable across builds. */
export function notesNewestFirst(entries: readonly NoteEntry[] = NOTES): NoteEntry[] {
  return [...entries].sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug));
}

export function getNote(slug: string): NoteEntry | undefined {
  return NOTES.find((entry) => entry.slug === slug);
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** `2026-12-15` → `15 December 2026`, deterministic without relying on the host locale. */
export function formatNoteDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
}

export function bindingLabel(boundTo: NoteBoundTo): string {
  return boundTo.kind === "file" ? "File" : "Check";
}

export function bindingHref(boundTo: NoteBoundTo): string {
  return `${GITHUB_BLOB_BASE}${boundTo.path}`;
}

export function notePath(entry: Pick<NoteEntry, "slug">): string {
  return `/notes/${entry.slug}`;
}
