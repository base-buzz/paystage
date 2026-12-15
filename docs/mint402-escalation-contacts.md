# mint402 escalation contacts — host, payment processor, registrar

Read 2026-12-15 (NZDT). One row per intermediary for **mint402.xyz**, because a reactive takedown is built against
*their* deadline, not the complainant's. **Who owns each** is the account/key holder the operator rules put on the
project team (`AGENTS.md` rule 7: the operator holds deployer, dev and treasury keys). A lane never pushes or changes
these accounts.

| role | provider | escalation contact | who owns it |
|---|---|---|---|
| **Host** | **Cloudflare, Inc.** — `mint402.xyz` answers from the `paystage-console` Worker (`apps/console/wrangler.toml`) on Cloudflare nameservers `etta.ns.cloudflare.com` / `ricardo.ns.cloudflare.com` (RDAP, read 2026-12-15T05:56:20Z). | **Report abuse form: <https://abuse.cloudflare.com/>** — linked as "Report abuse" from <https://www.cloudflare.com/trust-hub/abuse-approach/> (read 2026-12-15; the form host answers 403 to a scripted fetch because it is behind Cloudflare's own challenge). A preserved copy of the report and the takedown record id go in the same submission. | **Operator** — owns the Cloudflare account and the CI secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) used by `.github/workflows/deploy-console.yml`. |
| **Payment processor / x402 facilitator** | **Coinbase CDP** — the mainnet x402 facilitator (`https://api.cdp.coinbase.com/platform/v2/x402`, `apps/hosted/README.md`). The console hosted paid path delegates verify/settle to the facilitator named by the `FACILITATOR_URL` Worker secret (`apps/console/src/lib/hosted-challenge.ts`); if that is set to another facilitator, that named provider is the payment contact and the operator still owns the secret. | **Coinbase CDP x402 support FAQ: <https://docs.cdp.coinbase.com/x402/support/faq>** (200, read 2026-12-15) and **Coinbase Help: <https://help.coinbase.com/>** (answers 403 to a scripted fetch from this container; the signed-in support path is the channel when a case is open). Include the takedown record id, the endpoint slug and what was removed. | **Operator** — holds the CDP API key pair and the `FACILITATOR_URL` Worker secret; a complaint about money flow reaches the operator, not a lane. |
| **Registrar** | **Porkbun LLC** — ICANN registrar entity in the RDAP record for `mint402.xyz` (`handle: 1861`, `roles: registrar`; registration 2026-12-02T03:55:20Z, expiry 2027-12-02T23:59:59Z; RDAP <https://rdap.centralnic.com/xyz/domain/mint402.xyz>, read 2026-12-15T05:56:20Z). | **Abuse contact: `abuse@porkbun.com`**, telephone **+1.8557675286** (RDAP registrar `abuse` entity, read 2026-12-15). Also <https://porkbun.com/abuse> (200, read 2026-12-15). Include the domain, endpoint slug, takedown record id and what was removed. | **Operator** — owns the Porkbun account and is the registrant contact; the registrar is the slowest and terminal escalation. |

## Which one to call, and the clock

The planning estimates come from the 2026-12-14 proposal, not a provider-published SLA; **record the actual deadline
each intermediary states in `deadline_at` on the takedown row.**

| who | what they do | planning estimate (proposal, 2026-12-14) | first move |
|---|---|---|---|
| payment processor / facilitator | sees the money flow; a complaint about reselling personal data freezes the merchant account | days | suspend the one endpoint the same hour |
| host (Cloudflare) | one credible complaint can take the deployment down | hours to days | suspend the one endpoint the same hour |
| registrar (Porkbun) | slowest, terminal | weeks | suspend the one endpoint the same hour |

**Never wait for the seller or for a review queue.** Enter the one row, tell the seller through the receipt page, and
answer the intermediary with the record id. The runbook is [`docs/runbooks/mint402-takedown.md`](runbooks/mint402-takedown.md).
