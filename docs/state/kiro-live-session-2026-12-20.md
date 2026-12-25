# Kiro live-session proof of the payment guard (#1769) — 2026-12-20

**Tool:** kiro-cli **3.13.0** (build 2026-12-18, official Linux zip
`https://desktop-release.q.us-east-1.amazonaws.com/latest/kirocli-x86_64-linux.zip`), installed into an
isolated HOME under `artefacts/kiro/home`. KAS runtime 0.66.179. CLI only: the Kiro IDE (1.4.236+)
cannot run headless on this host and was not installed.

**Docs read 2026-12-20** (https://kiro.dev/docs/hooks/types.md, .../hooks.md, .../hooks/actions.md):
PreToolUse runs on IDE, CLI and Web; the IDE blocks on any non-zero exit, the CLI on **exit 2**, and CLI
3.4+ also reads `hookSpecificOutput.permissionDecision` at exit 0. `PermissionRequest` (IDE 1.4.236+,
CLI 3.4+) runs after the policy and before a prompt and reads a different shape
(`hookSpecificOutput.decision.behavior`).

## Bottom line

**The hook file loads, and Kiro's own hook runner executes the guard and records a deny for both
calls. A model turn that would fire the hook mid-session could not run: every Kiro session on this host
stops at auth.** There is no signed-in Kiro account here (`~/.kiro` absent, no `KIRO_API_KEY`, no
Kiro login in the vault) and the browser container that could complete a device-flow sign-in is not
reachable from this session. So the half that needs a model — "the tool call is blocked in a live
chat" and the `PermissionRequest` second deny point in a real approval flow — is **unproven**, and
the Hook card text below is the runner's own status event, not a chat card.

## What was proven

1. **The two-hook file loads.** `_kiro/hooks/list` in a live `kiro-cli acp` process returns both hooks:
   `payment-guard.json#hook-0` trigger `PreToolUse`, `#hook-1` trigger `PermissionRequest`, both
   `runCommand` with the configured command.
2. **Kiro's hook runner runs the guard and takes its exit code.** Driving
   `_kiro/hooks/triggerHook` on hook-0 with the Kiro-shaped `PreToolUse` event
   `{hook_event_name, cwd, session_id, tool_name: "execute_bash", tool_input: {command: "cast send 0xabc --value 1ether"}}`:
   - the runner asked the client to execute the command;
   - the guard exited **2**;
   - the runner marked the hook `"status": "completed"` with
     `"result": {"exitCode": 2, "output": "<hookSpecificOutput deny JSON>\n\n[stderr] PayStage guard: …"}`;
   - the trigger answered `{"success":false,"code":"execution_error","error":"Command execution failed"}`.
   The same for `mcp_paystage_sign` with `tool_input: {method: "eth_signTypedData_v4"}`. A benign
   `read_file` exited 0 with empty output and the trigger answered `{"success":true}`.
3. **The guard's own output on both Kiro events** (re-run in the worktree, exit code captured):
   - `cast send`: exit **2**,
     `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"PayStage guard: direct signing or payment tool calls are blocked. Call evaluate_mcp_payment first and use the guarded client, which signs only when the verdict is pay."}}`
     plus the same reason on STDERR;
   - `mcp_paystage_sign`: identical deny JSON at exit **2**;
   - `read_file`: exit 0, empty stdout.
4. **The `PermissionRequest` hook runs too.** Triggering hook-1 returned
   `{"hookSpecificOutput":{"decision":{"behavior":"deny","message":"PayStage guard (PermissionRequest): direct signing or payment calls are blocked. Call evaluate_mcp_payment first."}}}`
   at exit 0, and the trigger answered `{"success":true}`.

## What is NOT proven

- **That a chat tool call is blocked.** No model turn ran: with no key the CLI says `Not logged in`;
  with a placeholder key every run (V3 chat, V2 chat, ACP `session/prompt` with the model selected)
  fails with `ModelRegistryAccessDeniedError` / `AccessDeniedError` (HTTP 403, "The bearer token
  included in the request is invalid") before any tool call.
- **The Hook card in the chat UI.** The `session_info_update` events above carry the hook status and
  output; the chat card that renders them was never reached.
- **Whether `PermissionRequest` is a second deny point in practice.** On the documented contract it
  only runs when a tool call would prompt (not when the policy already allows or denies, and not when
  PreToolUse already allowed), so a PreToolUse deny should mean it never fires for that call. That
  reading is from the docs, not from a session. Recorded as: **second deny point = yes on the
  documented contract (a separate trigger with its own deny shape), no observed second deny in this
  run.**
- **The Kiro IDE.** Not installed, cannot run headless; its non-zero-exit rule is the documented
  contract only.

## What would finish it

A signed-in Kiro account on this host (device flow `kiro-cli login`, or `KIRO_API_KEY`), then one
chat turn that asks for `execute_bash` `cast send` and an `mcp_<server>_sign` call with the hook file
installed, recording the chat transcript and the Hook card. Only the operator can supply the
sign-in.

## Files

- Hook file used: `artefacts/kiro/ws/.kiro/hooks/payment-guard.json` (PreToolUse → the shipped guard;
  PermissionRequest → a minimal deny adapter)
- Event fixtures: `artefacts/kiro/events/pretooluse-{cast-send,mcp-sign,read-file}.json`
- ACP probe and transcripts: `artefacts/kiro/acp/hookprobe.mjs`, `artefacts/kiro/hooktrigger-*.log`
- Session attempts: `artefacts/kiro/{auth-run.log,v3-testmode.log,v2-debug.log,acp-run.log}`

## Rows

added: none — the remaining work (a signed-in Kiro session) is this row's own done-when, and it is blocked on the operator's Kiro sign-in, not on new code.
not added: a row for the PermissionRequest adapter productisation — #1730/#1702 cover the Kiro hook file and adapter; the second-deny question is recorded here as unproven.

## Re-run 2026-12-21 NZDT: no Kiro credential still, hook runner re-confirmed

Same conclusion after a fresh attempt on the requeued row. No Kiro account exists on this host:
`~/.kiro` absent, `KIRO_API_KEY` unset, the vault has no Kiro/Builder-ID/Identity-Center key
(58 names checked), and no browser container is reachable from this session (`browser` does not
resolve; `curl http://browser:9223` and `http://browser:6090` both fail with exit 6). The CLI's
device-flow login was started (`kiro-cli login --use-device-flow --license free` printed a
`https://view.awsapps.com/start/#/device?user_code=…` code) and left at the wall, since completing it
needs a human with a Kiro account. Mock/test knobs (`KIRO_TEST_MODE`, `KIRO_MOCK_CHAT_RESPONSE`,
`KIRO_KAS_ENDPOINT`, V2 engine, legacy UI) did not produce a model turn: the CLI refuses with
`SignInRequiredError`, and a dummy key stops at `ModelRegistryAccessDeniedError` (HTTP 403
"bearer token … is invalid") before any tool call.

Re-confirmed today with the same 3.13.0 binary:
- `_kiro/hooks/list` returns `#hook-0` PreToolUse and `#hook-1` PermissionRequest;
- `_kiro/hooks/triggerHook` on `cast send` and on `mcp_paystage_sign`: runner status `completed`,
  `result.exitCode: 2`, output = the deny JSON plus `[stderr] PayStage guard: …`, trigger
  `{"success":false,"code":"execution_error"}`;
- `PermissionRequest` hook on the mcp-sign event: exit 0 with
  `{"hookSpecificOutput":{"decision":{"behavior":"deny","message":"PayStage guard (PermissionRequest): …"}}}`,
  trigger `{"success":true}`.
Transcripts: `artefacts/kiro/hooktrigger-{cast-send,mcp-sign,permission}-2026-12-21.log`.

**PermissionRequest second deny point: yes on the documented contract, no observed second deny in a
real approval flow** (a PreToolUse deny means the call never reaches the prompt, so the docs say
PermissionRequest does not run for it). The live chat block and the Hook card in a chat turn remain
unproven and need the operator's Kiro sign-in.

## Re-run 2026-12-21 (UTC): hook runner re-confirmed; mock knobs still cannot reach a tool call

Fourth attempt on the requeued row, same host, same 3.13.0 binary, same isolated HOME. No Kiro
credential exists here: `~/.kiro` absent, `KIRO_API_KEY` unset, the vault has no Kiro/Builder-ID/AWS
identity key, and no browser container resolves (`getent hosts browser` empty; `curl http://browser:6090`
returns 000). The device-flow login is the only sign-in path and it needs a human with a Kiro account.

Re-confirmed today through the CLI's own hook runner (ACP `_kiro/hooks/triggerHook`, dummy key):
- `PreToolUse` on `execute_bash` `cast send`: guard exit **2**, output
  `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"PayStage guard: …"}}`
  plus `[stderr]` of the same reason; trigger `{"success":false,"code":"execution_error","error":"Command execution failed"}`.
- `PreToolUse` on `mcp_paystage_sign`: identical deny JSON at exit **2**, same trigger error.
- `PermissionRequest` on the mcp-sign event: exit **0** with
  `{"hookSpecificOutput":{"decision":{"behavior":"deny","message":"PayStage guard (PermissionRequest): …"}}}`;
  trigger `{"success":true}`.
Transcripts: `artefacts/kiro/hooktrigger-final-{cast,mcp,permission}-2026-12-21.log`.

Mock knobs tried to reach a model-driven tool call without an account, all refused at auth before any
tool or hook fires: `KIRO_MOCK_CHAT_RESPONSE` (V2 and V3, with `KIRO_TEST_MODE=1`), a raw ACP client
that answers the CLI's outbound requests itself (`artefacts/kiro/mockws/client6.mjs`), `KIRO_TEST_MOCK_KAS_SESSIONS=1`,
and `KIRO_TEST_CHAT_IPC_SOCKET_PATH` (the test IPC socket is never created; the prompt still answers
`SignInRequiredError`). The ACP prompt stops at
`{"errorType":"SignInRequiredError"}`; a dummy API key stops at `ModelRegistryAccessDeniedError`
(HTTP 403 "The bearer token included in the request is invalid").

**PermissionRequest second deny point: yes on the documented contract** (a separate trigger with its
own deny shape, executed above), **no observed second deny in a real approval flow** — a PreToolUse
deny means the call never reaches the prompt. **The in-chat block and the Hook card remain unproven**
and need the operator's Kiro sign-in (CLI device flow `kiro-cli login`, or `KIRO_API_KEY`).
