# Seller outreach kit — manual, 50 at a time, with a reply log

The one-page note tells a seller a finding about their own business that they cannot see from their own 402 challenge: **how many distinct payer wallets paid their payee in the 7-day capture and how concentrated those wallets are.** It is not a pitch and there is no ask beyond a reply.

The kit is three files and two commands. It never sends anything: there is no mail client, no socket and no bulk loop.

| what | where |
|---|---|
| generator | `scripts/gen-seller-outreach.mjs` |
| manual reply log | `scripts/seller-outreach-log.mjs` |
| pure rules + tests | `scripts/lib/seller-outreach.mjs`, `scripts/seller-outreach.test.mjs` |
| generated notes (top 50) | `docs/outreach/seller-notes.generated.json`, `docs/outreach/top-50.md` |
| append-only contact/reply log | `docs/outreach/reply-log.jsonl` |
| recorded reply rate | `docs/outreach/reply-rate.json` |

## Inputs and definition

- **Sellers** are distinct payees from the committed payee sweep (`apps/console/src/lib/payee-sweep.generated.json`), joined to the dated 7-day volume capture (`apps/console/src/lib/market-payees.volume.json`). Alias hostnames sharing one payee collapse to one seller; identical `(transfers7d, income7dUsd, payers7d)` observations collapse once, the same rule as the payee market.
- **Ranking** is de-duplicated 7-day transfers (`transfers7d`), top 50. The top 50 re-derive to the payee market's top 50 by transfers.
- **Every note carries four fields**: `payee`, `transfers7d`, `payers7d`, and `top1Share`. `top1Share` is the measured top-1 payer share from `market-payer-concentration.generated.json` (a **6-hour on-chain sample**, with its distinct-payer count and window beside it), is `100.0%` only when the capture reports one payer, and is `not measured yet for this payee` otherwise — never zero, never invented.
- **Payer counts are wallet counts**, never buyers, customers or users.
- **Prior contact:** the four correction notes recorded in `/work/ops/docs/state/outreach-log.jsonl` on 2026-12-01 are seeded as the `correction-2026-12-01` campaign, so those sellers (and every alias of their payee) can never be contacted twice by this kit.

## 1 · Generate and verify

```bash
node scripts/gen-seller-outreach.mjs          # write docs/outreach/seller-notes.generated.json + top-50.md
node scripts/gen-seller-outreach.mjs --check  # exit 10 when the committed notes drift from the inputs
```

Pick one seller's note or print the next batch:

```bash
node scripts/gen-seller-outreach.mjs --note ax1-new.vercel.app
node scripts/gen-seller-outreach.mjs --queue --out docs/outreach/next-batch.md
```

`--queue` returns at most **50 uncontacted sellers**, in rank order, skipping every seller (and alias host) ever contacted in any campaign. `--limit` over 50 is refused.

## 2 · Identity gate — name the sender before the first send

The row's gate is **identity**: the note speaks for the project to third parties. **Nothing is sent by this repo, and no send can be recorded until the operator names the sending identity** — the mailbox/account the note is actually sent from. Pass it as `--identity` to every `--sent`. The note itself is signed `— the project team` (never a personal name) and links to `https://402board.com/?channel=seller-note` so the channel can be read later.

## 3 · Send manually, 50 at a time

1. Open `docs/outreach/next-batch.md` (or run `--queue`).
2. For each seller, find their public contact channel (their own site, `llms.txt`, GitHub, etc.) and **hand-send one note**. Do not bulk mail, do not cc, do not automate.
3. Immediately record the send:

```bash
node scripts/seller-outreach-log.mjs --sent \
  --seller "www.api-xpay.com" \
  --channel email \
  --url "https://www.api-xpay.com/" \
  --identity "the sending identity the operator named" \
  --note "hand-sent to the address on their llms.txt"
```

The log refuses a missing identity/channel/url and refuses **any second contact** for the same payee, alias host or handle, across every campaign. Batch numbers open at 1 and advance after 50 sends.

## 4 · Record replies and the reply rate

Record a reply/bounce/decline against the existing send:

```bash
node scripts/seller-outreach-log.mjs --reply --seller "www.api-xpay.com" --status replied --note "reply quote ..."
node scripts/seller-outreach-log.mjs --report   # print and re-record docs/outreach/reply-rate.json
node scripts/seller-outreach-log.mjs --check    # exit 10 when the log or reply-rate record is out of step
```

- `reply rate = replied / sent contacts`, recorded **per campaign and per batch**, with `n` beside it.
- Zero sends is `not measured` (`null`), never `0.0%`.
- Bounced and declined contacts are kept in the log and counted separately; they are not replies.

## The kill criterion (from the traffic strategy)

**Replies per 50 sent judges the message.** If the first 50 sends produce **0 replies**, the message is wrong: rewrite it once, then stop. A silence from correct addresses is data about the ask, not about the sellers (see R118).

## Checks

```bash
node scripts/gen-seller-outreach.mjs --check
node scripts/seller-outreach-log.mjs --check
node --test scripts/seller-outreach.test.mjs
```
