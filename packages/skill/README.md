# @paystage/skill

A skill for agents that are about to spend money.

Drop `SKILL.md` into your agent's skills directory (Claude Code, Cursor, or anything that reads
skill files) and the agent gains one instruction it did not have before: **evaluate the 402
challenge before signing**.

The work is done by the hosted endpoint or the MCP server, both of which are free to call:

```bash
npx -y -p @paystage/mcp paystage-mcp
# or https://api.paystage.xyz/mcp  (Streamable HTTP, listed as a remote server in the MCP registry)
```

The skill ships no runtime code and no dependency. Beside it is one optional dependency-free Node
script, `hooks/payment-guard.mjs`, plus hook configs in the shape each client's docs describe: the
Agent Plugins 1.1.0 `hooks.json` and one file per client under `client-hooks/`.

## Agent Plugins package

The whole directory is an **Agent Plugins 1.1.0** plugin, discovered and validated without an agent
client:

| file | what it is |
| --- | --- |
| `plugin.json` | Agent Plugins manifest targeting the published **1.1.0** schema; the same fields also validate against the 1.0.0 schema when only `$schema` is re-pointed. |
| `mcp.json` | one MCP server, `paystage`, over the supported `streamable-http` transport at `https://api.paystage.xyz/mcp`. |
| `skills/` | four scoped `paystage-*` skills, discovered one level deep, each `SKILL.md` validated against the Agent Skills specification (`name` matches its directory). |
| `hooks.json` | Agent Plugins **1.1.0** `PreToolUse` deny hook, `./hooks/payment-guard.mjs`. |

Agent Plugins 1.1.0 was published on 2026-12-16 (tag `v1.1.0`, commit `3d00b03`), superseding
1.0.0 while this package was being built; the manifest targets the current published schema, and
the `PreToolUse` hook is **no longer draft** — it is a published 1.1.0 component.

## Conformance suite

`npm test -w @paystage/skill` runs `tests/conformance.test.mjs` (Layer A package conformance,
Layer B payment-guard client conformance and Layer C driving the 1.1.0 hook) beside
`tests/pre-tool-use-hook.test.mjs`, and `node scripts/check-agent-plugin.mjs` is the package-wide
guard:

- **Layer A — package conformance** (`scripts/check-agent-plugin.mjs`): validates `plugin.json`,
  `mcp.json`, `hooks.json` and every `SKILL.md` against the official schemas vendored in `schemas/`
  and the Agent Plugins / Agent Skills rules (closed manifest, §5.5 name constraints, one-level
  skill discovery, one supported transport, hook handler containment/executability).
- **Layer B — payment-guard client conformance** (`tests/conformant-client.mjs`): a conformant
  client harness that must consult `evaluate_mcp_payment` before any signature, maps
  `pay`/`review`/`do_not_pay` exactly (signs once on `pay`, never on `review` or `do_not_pay`), and
  fails closed with no signature when the guard is unreachable, returns non-2xx, returns invalid
  JSON, or returns a malformed/unknown verdict.
- **Layer C — `PreToolUse` deny hook**: drives `./hooks/payment-guard.mjs` as a fresh process
  through the stdin/stdout contract and validates its output against the 1.1.0 hooks schema.

## PreToolUse hook (Agent Plugins 1.1.0)

`hooks.json` declares one `PreToolUse` handler, `./hooks/payment-guard.mjs`. It reads one
`PreToolUse` event object from stdin and:

- returns a deny shape for direct signing or payment tool calls — signing / transfer / pay MCP tool
  names, signing shell commands (`cast send`, `cast wallet sign`, x402 pay commands) and JSON-RPC
  signing methods (`eth_sendRawTransaction`, `eth_signTypedData_v4`, …);
- writes nothing (no opinion) for every other call, including the read-only guard tools, so the
  client keeps its normal permission flow;
- fails closed with a deny on malformed or incomplete input, and never returns `allow`.

The deny shape depends on the event's fields. For an Agent Plugins 1.1.0 event it is
`{"decision":"deny","reason":"…"}`. When the event carries another client's field names the handler
emits that client's documented deny shape instead (see the adapters below).

**`hooks.json` is the 1.1.0 portable config and is claimed for Antigravity only. Each other hook
client has its own file under `client-hooks/`.** Of the 14 clients on
`agent-plugins.org/compatible-clients`, five list hooks (Cursor, GitHub Copilot, ChatGPT & Codex,
Kiro, Google Antigravity); only Google Antigravity's docs name the 1.1.0 portable `hooks.json`.
The other four run hooks in their own files and read their own permission fields, so the package
ships one config per client in that client's own shape, each invoking the same
`./hooks/payment-guard.mjs`. Antigravity's loader validates our `hooks.json` once a plugin manifest
exists, but the in-client deny is not yet proven (see the live deny proof below). No client's
loader has been executed from these configs yet; the tests parse each file and assert its shape
and command. The skill and MCP server are the layers that load across clients.

Client docs read 2026-12-16 (R501); the Copilot, Cursor and Codex hook references were re-read
2026-12-17:

| client | hooks listed | hook file its docs describe | deny shape its docs describe | what loads from this package |
|---|---|---|---|---|
| Google Antigravity | yes | **1.1.0 portable `hooks.json`** | spec `{"decision":"deny","reason":…}` | skill + MCP; `hooks.json` loader validated once a manifest exists, live deny unverified (below) |
| GitHub Copilot (CLI) | yes | `com.github.copilot/hooks/hooks.json` | plugin docs: `permission` + `permissionDecisionReason`; CLI reference also names `permissionDecision` + `permissionDecisionReason` | skill + MCP; ships `client-hooks/copilot.json`; guard emits Copilot shape, loader not proven |
| Cursor / Grok Build | yes | `~/.cursor/hooks.json`, `.cursor/hooks/*.json` | `{"continue":true,"permission":"deny",…}` | skill + MCP; ships `client-hooks/cursor.json`; guard emits Cursor shape, loader not proven |
| ChatGPT & Codex | yes | `~/.codex/hooks.json`, `.codex/hooks.json`, `/etc/codex/hooks.json`, `config.toml [hooks]` | `hookSpecificOutput.permissionDecision` + `permissionDecisionReason` (or legacy `{"decision":"block","reason":…}`) | skill + MCP; ships `client-hooks/codex.json`; guard emits Codex shape, loader not proven |
| Kiro | yes | `.kiro/hooks/<name>.json` (`trigger`/`matcher`/`action`) | Kiro's deny contract: IDE any non-zero exit, CLI exit 2, CLI 3.4+ `hookSpecificOutput.permissionDecision` (guard uses exit 2 + STDERR) | skill + MCP; ships `client-hooks/kiro.json`; guard blocks with exit 2 + STDERR; loader not proven |
| VS Code + 8 others | no | — | — | skill + MCP only |

### Client-shaped hook configs

Each file below is in the client's documented hook-file shape and calls the same handler. Copy the
file to the client location, and copy `hooks/payment-guard.mjs` to `./hooks/payment-guard.mjs` in
the project root (the command in every config is `node ./hooks/payment-guard.mjs`, run from the
project root).

| client | file in package | copy it to | trust / activation |
|---|---|---|---|
| GitHub Copilot | `client-hooks/copilot.json` | `com.github.copilot/hooks/hooks.json` (the plugin hooks file) | reload Copilot; no separate trust command is documented for this file |
| ChatGPT & Codex | `client-hooks/codex.json` | `$CODEX_HOME/hooks.json`, `.codex/hooks.json`, `/etc/codex/hooks.json`, or merge into `config.toml [hooks]` | Codex requires hooks to be reviewed/trusted by hash: run `/hooks` and approve it, or start with `--dangerously-bypass-hook-trust` |
| Cursor / Grok Build | `client-hooks/cursor.json` | `~/.cursor/hooks.json`, or a project file under `.cursor/hooks/` (for example `.cursor/hooks/payment-guard.json`) | project hooks require `/hooks-trust` (the `/hooks-trust` setting); user hooks load from `~/.cursor/hooks.json` |
| Kiro | `client-hooks/kiro.json` | workspace `.kiro/hooks/payment-guard.json`, or `~/.kiro/hooks/payment-guard.json` in Kiro CLI V3 | activates automatically from the hooks directory; no trust step. Its two hooks match `shell` and `mcp_`. Kiro's deny contract: Kiro IDE blocks on any non-zero exit, Kiro CLI blocks on exit 2 (STDERR is returned to the model), and Kiro CLI 3.4+ also accepts `hookSpecificOutput.permissionDecision: "deny"` with `permissionDecisionReason` on exit 0. This guard uses exit 2 + STDERR, which covers the IDE and the CLI. |

### Antigravity live deny proof (2026-12-17)

Antigravity CLI 1.5.32 (`agy plugin validate --json`, binary `antigravity`) accepts this package's `hooks.json` —
`agentPluginsSpec: true`, `components.hooks: 1`, two notes (1.1.0 schema, no logo) and no errors —
**once a `plugin.json` exists**. The package now ships `plugin.json` (#1360), so the earlier
temporary-root validation (holding the shipped `hooks.json` and `hooks/payment-guard.mjs` plus a
minimal 1.1.0 manifest) applies to the shipped plugin directly.

On a spec-shaped `PreToolUse` event whose `tool_input.command` is `cast send …`, the handler exits 0
and prints `{"decision":"deny","reason":"PayStage guard: …"}`. Antigravity's build-plugins docs (read
2026-12-17) say any `deny` blocks the tool call and returns the reason to the agent.

**The in-client block is unverified.** A live `PreToolUse` event could not be run here: the CLI's
headless mode answers `Authentication required` with a Google OAuth URL and then
`error: authentication failed or timed out` without a signed-in account. The loader half is proven;
"deny stops a cast send" needs a signed-in Antigravity CLI/App with the plugin installed. The full
transcript and commands are in
[`docs/state/antigravity-validate-2026-12-17.txt`](../../docs/state/antigravity-validate-2026-12-17.txt).

### What ships vs what is only a response-shape adapter

**Ships as files:** `hooks.json` (Agent Plugins 1.1.0, Antigravity), `client-hooks/copilot.json`,
`client-hooks/codex.json`, `client-hooks/cursor.json`, `client-hooks/kiro.json` (each client's own
hook-file shape), and `hooks/payment-guard.mjs`.

**Only a response-shape adapter:** the client detection in `payment-guard.mjs` that selects a
deny output shape from the event's field names. That adapter does not install a hook, register a
loader, or prove a client runs it; the config files above are the wiring in each client's own
file. `hooks.json` is not the wiring for Copilot, Codex, Cursor or Kiro, and the adapters do not
turn `hooks.json` into a portable hook for them.

When stdin carries the client's distinctive event fields, `payment-guard.mjs` emits the shape that
client reads:

| event fields detected | client | deny output |
|---|---|---|
| `conversation_id` / `generation_id` / `cursor_version` / `workspace_roots` | Cursor | `{"continue":true,"permission":"deny","user_message":…,"agent_message":…}` |
| camelCase `sessionId` / `toolName` / `toolArgs`, or PascalCase `PreToolUse` with `timestamp` and no `tool_use_id` | Copilot | `{"permission":"deny","permissionDecision":"deny","permissionDecisionReason":…}` |
| `turn_id` / `permission_mode` | Codex | `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":…}}` |
| `hook_event_name: "PreToolUse"` with no `tool_use_id`, `timestamp` or `tool_profile` (Kiro's event) | Kiro | exit 2 + reason on STDERR (IDE any non-zero exit, CLI exit 2; CLI 3.4+ also accepts `hookSpecificOutput.permissionDecision`) |
| none of the above (Agent Plugins 1.1.0 event) | Agent Plugins 1.1.0 | `{"decision":"deny","reason":…}` |

The tests cover each adapter's output and parse the four client config files; they do not execute
a client loader. Kiro's `PreToolUse` event has no `tool_use_id`, so the handler accepts that
profile without it and denies via exit 2 + STDERR instead of the top-level portable `decision`
that Kiro does not read as a PreToolUse decision.

It makes no network calls and holds no keys. The deny list is a heuristic second layer, not a
complete signer detector: the skill's rule and the guarded client remain the primary layer.

The row that added this handler called it a draft while Agent Plugins 1.1.0 was a working draft.
Upstream 1.1.0 is now published (spec `v1.1.0`, status Published), so `hooks.json` targets the
published 1.1.0 hooks schema.


## Drop-in AGENTS.md block

Repos and agents that read `AGENTS.md` can copy the block in [`AGENTS.md`](AGENTS.md) into their own file.
It routes the agent to the hosted evaluator before signing any HTTP 402 challenge:

> Before handling any HTTP 402 challenge, call the paystage evaluator (`https://api.paystage.xyz/v1/evaluate_mcp_payment` or `@paystage/preflight`). Sign only on `pay`. On `review`, stop and ask the human. On `do_not_pay`, refuse and report the rule that fired.

That is a routing instruction, not a guarantee: `AGENTS.md` is text an agent may read, and the enforcement
is the evaluator running before a signature.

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
