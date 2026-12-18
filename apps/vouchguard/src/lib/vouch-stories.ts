/**
 * The six Vouch stories worth building (#424).
 *
 * The source list was 24 stories across six actors, each carrying what the product allows, what a rule blocks, and
 * whether the block is real or self-imposed. The six below are the ones that list itself put in build order:
 * counterparty scan, seller preflight, single-use pass, sub-mandate chain, revoke, and point-in-time verification.
 *
 * This file is only the index: each story's page carries the argument, because a story is a page, not a row in a
 * table. The status is here so the index and the test agree on which stories are live and which are still a sketch.
 *
 * Two words are load-bearing:
 *   - `live` means a person can use the rule today at the engine, not that a screen for it exists.
 *   - `not built` means the rule has no mechanism behind it yet; the page still shows the rule it would exercise.
 *
 * The one rule we keep is NO_ACCOUNT_RULE. Three enterprise stories wait on it, and they wait on purpose.
 */

export type StoryStatus = "live" | "not built";
export type BlockKind = "real" | "self-imposed" | "mixed";

export interface VouchStory {
  /** Route under /stories and the test's identifier. */
  slug: string;
  n: number;
  title: string;
  /** The person or program the story is about. */
  actor: string;
  /** One sentence a reader can repeat. */
  premise: string;
  /** The rule the story exercises, in one sentence. */
  rule: string;
  block: BlockKind;
  status: StoryStatus;
  /** Why the status is what it is, in one sentence. */
  statusNote: string;
}

/**
 * The rule we keep. It is the reason three enterprise stories are not on this list: a key-held index of mandates
 * would make "no account, no email" conditional, and an agent cannot fill in a signup form.
 */
export const NO_ACCOUNT_RULE =
  "No account layer: no email, no signup, and no index of the mandates you issued. A seller checks a serial, not a session.";

export const VOUCH_STORIES: readonly VouchStory[] = [
  {
    slug: "counterparty-scan",
    n: 1,
    title: "A stranger scans the pass",
    actor: "a seller who has never heard of us",
    premise: "The agent presents a serial; the seller checks it before serving, without trusting the agent.",
    rule: "A scan is a public, read-only answer: active, revoked, expired or unknown — and unknown is a complete answer, not an error.",
    block: "self-imposed",
    status: "live",
    statusNote: "The endpoint and the page are live; the only real requirement is a network request, not a login.",
  },
  {
    slug: "seller-preflight",
    n: 2,
    title: "The seller preflights the request",
    actor: "a seller's server, before it serves a paid resource",
    premise: "The seller reads the serial from the incoming request and checks it before doing any work.",
    rule: "A seller can check authority with one public read and no onboarding; the header is a convenience, not an account.",
    block: "mixed",
    status: "not built",
    statusNote:
      "The public read is live; the X-Vouch-Serial header a seller could preflight from is not in the request path yet.",
  },
  {
    slug: "single-use",
    n: 3,
    title: "This agent may pay this seller once",
    actor: "a principal granting one purchase",
    premise: '"This agent may pay this seller once, $5, today" — the clearest sentence the product can demonstrate.',
    rule: "One use needs a consumed state recorded at settlement; a per-payment cap bounds the amount, not the count.",
    block: "real",
    status: "not built",
    statusNote: "No consumed state exists, so a second payment inside the window is still within the mandate.",
  },
  {
    slug: "sub-mandate",
    n: 4,
    title: "An agent hires a second agent",
    actor: "an agent delegating part of its own authority",
    premise: "The first agent gives a sub-agent a narrower cap, and the parent's ceiling still holds.",
    rule: "A child mandate must be a subset of its parent: no wider cap, no later expiry, no payee the parent cannot pay.",
    block: "real",
    status: "not built",
    statusNote: "The mandate has no parent serial and the evaluator keeps no parent spend, so a widening child is legal.",
  },
  {
    slug: "revoke",
    n: 5,
    title: "Revoke the whole pass, or one agent",
    actor: "a principal who has changed their mind",
    premise: "One pass is revoked while a sibling agent keeps spending, and the next scan sees the change.",
    rule: "Revocation is a signed statement that names one serial, outranks expiry, and cannot be undone by a cache.",
    block: "mixed",
    status: "live",
    statusNote: "The signed revoke route is live per serial and a pass owner can revoke a stored VouchGuard pass from its dashboard; the hosted mandate route still needs an operator token.",
  },
  {
    slug: "point-in-time",
    n: 6,
    title: "Was this valid at 14:02 on 3 February?",
    actor: "an auditor reading a receipt after the fact",
    premise: "A receipt names a payment and a time; the auditor asks what the pass said at that moment, not now.",
    rule: "A historical question needs stored transitions; today's status cannot be read backwards, and a guess is not evidence.",
    block: "real",
    status: "not built",
    statusNote: "Every answer carries as_of for the present, but no history is stored, so a past state cannot be reconstructed.",
  },
] as const;

export function storyHref(story: Pick<VouchStory, "slug">): string {
  return `/stories/${story.slug}`;
}
