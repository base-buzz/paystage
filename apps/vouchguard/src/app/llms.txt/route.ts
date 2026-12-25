import brand from "../../../../../brand.json";

export const dynamic = "force-static";

/**
 * `/llms.txt` for the SME site (#468).
 *
 * This domain's whole argument is *an agent can set this up for you* — and until now it served no agent entry point at
 * all: no `llms.txt`, no well-known descriptor, only HTML. A site that asks an agent to read it has to give the agent
 * something to read.
 */
export function GET() {
  const site = `https://${(brand as { domain: string }).domain}`;
  const name = (brand as { name: string }).name;
  const body = `# ${name}

> A wallet pass that carries an agent's spending limits — per purchase, per window, expiry, revoke — so a person can
> hand an agent a budget instead of a card.

${name} is a reference instance of PayStage, running in ${(brand as { mode: string }).mode} mode. The pass is a record of
authority: it is not a payment card, it holds no money, and it cannot tap to pay.

## What this site is for

- ${site}/ — what a pass is, in one screen
- ${site}/brand — the mark and the kit, MIT, with the six steps to fork it for your own business
- ${site}/verify — check a pass: active, revoked, expired or unknown, with its limits and expiry, no account
- ${site}/dashboard — the passes this instance knows about, read live from the API
- ${site}/pricing — free while in build, and what free does not include
- ${site}/stories — six stories about authority, each labelled live or not built
- ${site}/stories/counterparty-scan — a seller checks a serial before serving
- ${site}/stories/seller-preflight — the seller-side preflight, and the header it still needs
- ${site}/stories/single-use — one payment, one seller, one day; the consumed state it still needs
- ${site}/stories/sub-mandate — a child mandate can only be narrower than its parent
- ${site}/stories/revoke — revoke one serial while a sibling keeps spending
- ${site}/stories/point-in-time — was this valid at a past instant, not just now
- ${site}/ask — one counted question about visible agent spending limits
- ${site}/approve/ — the one-tap standing approval card an agent's request links to at /approve/<id>: cap, period, seller board row (verified payee and deny-list state) and a revoke button (capability URL, noindex)
- ${site}/privacy — what this instance holds, and what deleting it does
- ${site}/terms — what the software is, and what it is not

## Machine-readable

- ${site}/llms.txt — this file
- ${site}/.well-known/vouchguard.json — the descriptor for this issuer
- https://paystage.xyz/llms.txt — the engine's own map (tools, install, API)

## Verify a pass

${site}/verify?serial=<serial> answers **active**, **revoked**, **expired** or **unknown** — no account needed, works
in any phone browser, and accepts a bare serial or the link from the pass's QR. Unknown means do not trust it. The page
reads the same source as ${site}/.well-known/vouchguard.json: \`https://api.paystage.xyz/v1/mandate/<serial>\`.

## Wallets

Apple Wallet only: the pass is a signed \`.pkpass\`. Google Wallet, Samsung Wallet and other wallet apps cannot hold this
pass yet. ${site}/verify works in any phone browser.

## Source

- https://github.com/base-buzz/paystage — MIT, the whole kit and the pass generator
- The print in the mark is Lucide \`fingerprint-pattern\` (ISC); the ticket is ours.
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}
