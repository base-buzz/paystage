# Install config — third-party listing actions

The canonical config is `packages/mcp/install.json`, generated from
`packages/mcp/package.json` and asserted by `scripts/check-install-config.mjs`.
We render it on our own surfaces only. Two live listings carry their own copy and
must be changed by the operator under the listing account — this file records the
change; it does not apply it.

Recorded from the #953 audit on 2026-12-10. Neither listing was re-probed here,
and no third-party page was edited.

## mcp.so — account-gated edit

- Listing: https://mcp.so/servers/paystage-6d8a8f
- Current args: `["-y", "@paystage/mcp"]` — missing `-p` and the explicit bin.
- Should become:

  ```json
  ["-y", "-p", "@paystage/mcp", "paystage-mcp"]
  ```

  with command `npx` and transport `stdio`.
- Why it matters: `@paystage/mcp` declares five bins, so a bare
  `npx -y @paystage/mcp` cannot infer which one to run and the client can fail
  before it speaks MCP.
- Action: an operator with the mcp.so account edits the server config. This is
  account-gated, not a repo change; do not patch the listing from CI.

## mcp.directory — no listing

- No PayStage listing exists there (per the same audit).
- Action: the operator submits the canonical config above under the account that
  owns the directory listing. Until then there is nothing to correct, and the
  absence is recorded rather than papered over.
