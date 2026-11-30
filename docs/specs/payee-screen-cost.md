# What a payee screen costs, per decision — two implementations, one arithmetic

2026-11-30. Both sides read from their own published words; the market median is ours.

| | `x402-payee-guard` 0.1.3 (Veriql) | PayStage `@paystage/preflight` |
|---|---|---|
| where the check runs | **their endpoint**, `/api/v1/payee`, over x402 | in-process, from committed lists (OFAC, Circle USDC freezes, known drainers) |
| price per decision | **USD 0.01 per uncached lookup**, paid in USDC over x402 from the client's own wallet | **0** — no per-call charge, no wallet hop |
| what it screens | sanctions, drainer/phishing, stablecoin-frozen addresses | sanctions, Circle freezes, known drainers, plus policy (caps, payee allowlists, velocity) |
| when the lookup fails | `on_error="allow"` — the payment proceeds; `on_incomplete` for partial answers | refuses: an undecided challenge is `review`/`do_not_pay`, never a pass |
| language | Python | TypeScript, MCP, Vercel AI SDK, AgentKit |

## The arithmetic, against our own measured market

Our census of **26,145 advertised accepts across 1,481 payees** (2026-11-29) puts the **median ask at $0.005**.

| payment | screen cost | overhead |
|---|---|---|
| $0.005 (the median ask) | $0.01 | **200%** |
| $0.01 | $0.01 | 100% |
| $0.10 | $0.01 | 10% |

A per-lookup fee priced above the median transaction is not a criticism of the vendor — it is a fact about where a *metered* screen can sit in an
agent's loop. It is fine for a $5 purchase and ruinous for a 0.5¢ tool call, which is the shape most x402 traffic takes.

## What is not measured, and will not be claimed

**Coverage.** Their feed is a vendor product; ours is a set of committed lists plus policy. Neither has been compared on a shared address corpus, so
"more complete" is `unknown` in both directions and this note does not assert it. What is measured here is **cost and failure posture**, which are
properties of the implementations rather than of the data.

Their two failure modes, quoted from the package README (fetched 2026-11-30):

> `on_error="allow",        # or "block" when the lookup itself fails`

> | `incomplete` | Some checks could not answer. | `on_incomplete` |

So: a fail-open default, opt-in to block. Ours refuses by construction.

## The decision this note records

Our README may name a metered alternative — *"if you want a vendor feed, there is one, and it charges $0.01 a lookup"* — because a reader deciding
what to run should know both shapes. It must not imply their coverage is worse; we have not tested it, and a claim like that is the kind that costs a
project its credibility the first time it is checked.

## Sources

- `x402-payee-guard` 0.1.3 — PyPI JSON API (`pypi.org/pypi/x402-payee-guard/json`), published 2026-11-30T02:57:50Z, README text as shipped.
- Market median — `apps/console/src/lib/census.generated.json`, `supply.medianAskUsdc = 0.005`, measured 2026-11-29T23:31:04Z over snapshot
  `2026-11-29.json`.

## Added 2026-11-30, from their source rather than their README

`x402-payee-guard` 0.1.3 sdist (`x402_payee_guard-0.1.3.tar.gz`, sha256 fetched from the PyPI JSON API), `src/x402_payee_guard/guard.py`:

```python
# :131
on_error: str = "allow",

# :177-185  — the decision
def _allowed(self, v: Verdict) -> bool:
    if v.verdict == DO_NOT_PAY:
        return False
    if v.verdict == INCOMPLETE:
        return self.on_incomplete == "allow"
    if v.verdict == ERROR:
        return self.on_error == "allow"
    return True
```

So the README's `on_error="allow"` is not documentation drift — it is **the constructor default**, and an error on their lookup returns `True` from the
decision function. Two consequences worth stating precisely:

- **Their guard pays on a lookup error.** If their API is down, rate-limited, or slow past its timeout, the payment proceeds. Ours refuses — an
  undecided challenge is `review`, not a pass.
- **`incomplete` is separate and also defaults to its own setting**, so a partial answer (some checks answered, some did not) is judged by
  `on_incomplete` rather than by `on_error`. A reader tuning one and not the other leaves half the failure surface open.

The licence (`LICENSE` in the sdist) is the standard text; the package metadata declares no `license` field, which is why the table above says nothing
about it. That is a packaging gap on their side, not a legal conclusion on ours.

**Still `unknown`:** coverage. Nothing here compares their monitoring to our lists, and this addition does not either.
