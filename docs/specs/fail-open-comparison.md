# Fail-open: their default, our default, and what we can actually measure

2026-11-30. Evidence from the published tarballs, not from their marketing.

```bash
npm view @botsrated/x402-preflight version time --json     # 0.3.6, 2026-11-26T04:24:30.886Z
npm pack @botsrated/x402-preflight && tar xzf *.tgz
grep -n "failOpenDefault" package/dist/guard-attach.d.ts   # failOpenDefault: true
grep -n "failOpen" package/README.md                       # "failOpen still defaults to true"
```

## What is measured

| | BotsRated `@botsrated/x402-preflight` 0.3.6 | PayStage `@paystage/x402-guard` |
|---|---|---|
| default when its check cannot decide | **open — the payment proceeds** | **closed — the payment does not proceed** |
| where that is written | `dist/guard-attach.d.ts:61` `failOpenDefault: true`, *"always true: this object does not flip the …"*; README line 23 and the table at line 197 | the guard's policy requires an explicit decision; `onReview: "refuse"` makes an undecided challenge a refusal |
| opting into closed | `failOpen: false`, `haltOn`, `strictModeHalt()` — each an explicit choice | nothing to opt into: closed is the only behaviour |
| release cadence | 0.3.2 (2026-11-10) → 0.3.6 (2026-11-26): **four releases in sixteen days**, all before this note | — |

## What is not measured, and why that matters

**The same 402 challenge was not fed to both guards.** BotsRated's preflight calls their hosted report service; running it on a fabricated
challenge needs an API key and a paid report, and we do not have one to spend on a comparison note. So the honest claim is narrower than
"we refuse where they pay":

> their documented default is to let an undecidable payment through; ours is to refuse it. That is a difference in **defaults**, verifiable
> from the shipped code — not a measured difference in verdicts on one payload.

Writing it the stronger way would be the same error we keep catching elsewhere: a claim nothing on our side could falsify.

## What we may say publicly

*"The published default is fail-open: if the check cannot decide, the payment goes through. Ours refuses. If you want theirs closed you opt
in; with ours there is nothing to opt into."* — with the file and line beside it, and no verdict count until somebody runs both on one
challenge with their key.
