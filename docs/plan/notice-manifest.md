# The first-product manifest — due-diligence notice fulfilment (#732)

2026-12-05. R85 found that the buyer of unclaimed-property work is the **holder**, not the heir: a holder owes a
due-diligence notice on property worth **$50 or more**, **at least 90 but not more than 180 days before filing**. That is
a recurring, budgeted, licence-free obligation paid **whether or not the owner responds** — so it is the first product
this business sells, and the statute is its specification.

Machine record: [`apps/console/src/lib/notice-manifest.json`](../../apps/console/src/lib/notice-manifest.json) ·
Typed accessors: [`notice-manifest.ts`](../../apps/console/src/lib/notice-manifest.ts) ·
Guard: [`scripts/check-notice-manifest.mjs`](../../scripts/check-notice-manifest.mjs).

## The first product

**Due-diligence notice fulfilment.** A holder's dormant list goes in; one notice record per owner comes out, with the
evidence that it was sent. Sold to the holder, per statutory obligation — not to a finder on contingency, and not as a
name-search subscription.

**Status: shape only — stated, not implemented end to end.** There is no holder dormant list in this repo, so no notice
has been generated or sent by this code. The input and output below are the contract a run would have to satisfy, not a
record of one.

## The thresholds, quoted

**Florida Statutes § 717.117(2)** — [leg.state.fl.us](https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0700-0799/0717/Sections/0717.117.html), *The 2026 Florida Statutes*, read **2026-12-05**:

> "Holders of property presumed abandoned which has a value of **$50 or more** shall use due diligence to locate and notify
> the apparent owner that the holder is in possession of property subject to this chapter. At least **90 days, but not
> more than 180 days, before filing the report** required by this section, a holder in possession of presumed abandoned
> property shall send written notice by first-class United States mail to the apparent owner’s **last known address as
> shown in the holder’s records or from other available sources**, or by e-mail if the apparent owner has elected for
> e-mail delivery…"

**Florida Statutes § 717.117(3)** — same URL and read date:

> "If the value of the property is **greater than $1,000**, the holder must send a second written notice by certified
> United States mail, return receipt requested, to the apparent owner’s last known address **at least 60 days before
> filing the report** required by this section…"

The two thresholds are not paraphrased: the machine record carries each exact sentence, its state, statute citation, URL
and read date, and the guard checks that the quote still contains the amount and both ends of the window.

## The shape

**Input — a holder's dormant list**, one row per apparent owner with property presumed abandoned. Required fields:
`holderName`, `holderState`, `reportDueDate`, `ownerName`, `ownerLastKnownAddress` (may be null — then the notice depends
on other available sources), `propertyType`, `propertyValueUsd`, `datePropertyBecamePayable`.

**Output — per-owner notice records**, one per notice, each with: `noticeId`, `ownerRef`, `holderRef`, `channel`,
`recipientAddress`, `addressSource`, `noticeDate`, `windowOpensOn`, `windowClosesOn`, `content`, `evidenceOfSending`
(`kind`, `capturedAt`, `reference` — carrier receipt, certified tracking or email log), and `status`
(`prepared` / `sent` / `delivery-evidenced`).

**A notice record without `evidenceOfSending` is not a record this product emits.** No output ever carries a compliance
verdict.

## The compliance boundary

> **We produce notices and evidence of sending. We do not decide whether a holder complied with any statute, and we do
> not offer legal advice.**

We provide the notice, the evidence of sending and the audit trail. We do not provide a compliance determination, legal
advice or a legal opinion.

## The guard

`scripts/check-notice-manifest.mjs` publishes nothing that lacks provenance:

1. **every threshold** must carry a `state`, a `statute` citation, an `url`, a `dateRead`, and a `quote` that contains
   the amount and both ends of the window it claims — a threshold without a citation is red;
2. **the shape** must name its required input and output fields, including `evidenceOfSending` and its three parts;
3. **the boundary sentence** must still say both required phrases, and the product must still be ranked first, marked
   shape-only, with `dataPresent: false`.

The guard negates its own rules on copies of the committed record, so a rule that silently stopped biting is red in
`ci-local` rather than discovered later.
