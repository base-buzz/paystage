# @paystage/siwe

One SIWE implementation for every PayStage surface (#1256), reused by VouchGuard's wallet door (#1091).

| Export | What it is |
|---|---|
| `./message` | `build`-agnostic parser, field validator, EIP-191 signer recovery (`viem`), address comparison |
| `./session` | HMAC-sealed nonce/session tokens over Web Crypto, the console's cookie names and options, `randomNonce` |
| `./client` | the browser half: connect, switch to Base, fetch a nonce, sign, verify — with `WalletSignInError.code` so a caller can render `no-pass` differently from a failure |

The console (`apps/console`) and VouchGuard (`apps/vouchguard`) both import this package; the console's
`src/lib/siwe/*` files are re-export shims so there is one verifier, not one per app. A message that differs by a word
between two doors is how one of them quietly stops verifying.

`SIWE_SESSION_SECRET` seals the nonce and (in the console) the operator session. VouchGuard uses it only for the nonce:
a wallet that holds a pass receives the app's own `vg_session` cookie via the magic-link serializer.

Tests: `npm test -w @paystage/siwe` (Node's test runner over the TypeScript sources).
