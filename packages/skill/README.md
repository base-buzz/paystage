# @paystage/skill

A skill and Agent Plugins package for agents that are about to spend money.

Drop `SKILL.md` into your agent's skills directory (Claude Code, Cursor, or anything that reads
skill files) and the agent gains one instruction it did not have before: **evaluate the 402
challenge before signing**. Or load the whole directory as an **Agent Plugins 1.1.0** plugin: it
carries `plugin.json`, the four skills under `skills/`, `mcp.json`, and the 1.1.0 `PreToolUse`
deny hook.

The package ships no runtime code and no dependency. The work is done by the hosted endpoint or
the MCP server, both of which are free to call:

```bash
npx -y -p @paystage/mcp paystage-mcp
# or https://api.paystage.xyz/mcp  (Streamable HTTP, listed as a remote server in the MCP registry)
```

## Agent Plugins package

| file | what it is |
| --- | --- |
| `plugin.json` | Agent Plugins manifest targeting the published **1.1.0** schema; the same fields also validate against the 1.0.0 schema when only `$schema` is re-pointed. |
| `mcp.json` | one MCP server, `paystage`, over the supported `streamable-http` transport at `https://api.paystage.xyz/mcp`. |
| `skills/` | four scoped skills, discovered one level deep, each `SKILL.md` validated against the Agent Skills specification (`name` matches its directory). |
| `hooks.json` | Agent Plugins **1.1.0** `PreToolUse` deny hook, `./hooks/payment-guard.mjs`: blocks direct signing/payment tool calls before they execute and expresses no opinion on read-only calls. |

Agent Plugins 1.1.0 was published on 2026-12-16 (tag `v1.1.0`, commit `3d00b03`), superseding
1.0.0 while this package was being built; the manifest targets the current published schema, and
the `PreToolUse` hook is **no longer draft** — it is a published 1.1.0 component.

## Conformance suite

`npm test -w @paystage/skill` runs `tests/conformance.test.mjs` — Layer A package
conformance and Layer B payment-guard client conformance, plus Layer C driving the 1.1.0 hook —
and `node scripts/check-agent-plugin.mjs` is the package-wide guard:

- **Layer A — package conformance** (`scripts/check-agent-plugin.mjs`): validates `plugin.json`,
  `mcp.json`, `hooks.json` and every `SKILL.md` against the schemas vendored in `schemas/` and the
  Agent Plugins / Agent Skills rules (closed manifest, §5.5 name constraints, one-level skill
  discovery, one supported transport, hook handler containment/executability).
- **Layer B — payment-guard client conformance** (`tests/conformant-client.mjs`): a conformant
  client harness that must consult `evaluate_mcp_payment` before any signature, maps
  `pay`/`review`/`do_not_pay` exactly (signs once on `pay`, never on `review` or `do_not_pay`), and
  fails closed with no signature when the guard is unreachable, returns non-2xx, returns invalid
  JSON, or returns a malformed/unknown verdict. The suite also drives the 1.1.0 `PreToolUse` hook
  as a fresh process with valid and malformed inputs and validates its output against the 1.1.0
  hooks schema.

## Four scoped skills, or the one

`SKILL.md` is the whole thing in one file — correct, and the right default when you want the agent to
have the rule at all.

When context is scarce, `skills/` splits the same material by job. Each opens with the trigger that tells
an agent to load it, and none is over 60 lines:

| load this | when | by the time you finish you know |
|---|---|---|
| `skills/paystage-evaluate-payment/` | a 402 arrived and you are about to sign | never sign without `pay`, and what each reason code means |
| `skills/paystage-decode-challenge/` | you have a challenge and need to read it | payee, amount, scheme, network — and that decoding is not approving |
| `skills/paystage-verify-receipt/` | someone hands you a receipt | `invalid` vs `unverifiable`, and why `key_id` is not trust |
| `skills/paystage-author-policy/` | a verdict says "no policy", or limits are wrong | how to write refusals, and why a guessed limit is invented authority |

Load one, not all four: they are scoped so an agent doing one job does not read the other three.

## Why a skill rather than a library

The failure this prevents is not a parsing bug — it is an agent doing what it was told. A library
has to be wired in by someone; a skill is read by the agent itself, at the moment it is deciding.
The next best thing to a seatbelt is the instruction to check one.

MIT.
