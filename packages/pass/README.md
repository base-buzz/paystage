# `@paystage/pass`

Generate a Vouch spending pass from a signed mandate: an Apple Wallet `.pkpass` and a Google
Wallet pass object.

A Vouch pass is card-shaped but unmistakably a pass: no chip, no PAN, no network marks. Its face
carries the principal, the per-payment cap, the window ceiling, the expiry, the serial and a QR to
`https://paystage.xyz/m/<serial>`. It cannot tap to pay.

## Install

```bash
npm install @paystage/pass
```

## Usage

```ts
import { generatePass, buildApplePass, buildGoogleWalletPass } from "@paystage/pass";

const { apple, google } = await generatePass(mandate, {
  // Apple: a real Pass Type ID .p12 and its password, or the env vars below.
  certificatePath: "/secure/vouch.p12",
  certificatePassword: process.env.APPLE_PASS_CERT_PASSWORD,
  // Google: the numeric issuer id, or GOOGLE_WALLET_ISSUER_ID.
  issuerId: process.env.GOOGLE_WALLET_ISSUER_ID,
});

// Apple: the .pkpass ZIP (pass.json, icon/logo/strip assets, manifest.json, detached PKCS#7 signature).
// Google: GenericClass + GenericObject JSON built from the same face.
```

The package builds both artefacts from one face so they cannot disagree about a number. To build
only one, call `buildApplePass(mandate, options)` or `buildGoogleWalletPass(mandate, options)`.
`buildStoredApplePass(record, options)` builds an Apple archive from a stored pass record.

## Credentials and failure modes

The generator **fails closed** with a named error rather than emitting an unsigned or self-signed
pass:

| Error | Cause |
|---|---|
| `MissingPassCertificateError` | No `APPLE_PASS_P12_BASE64` / `APPLE_PASS_CERT` certificate supplied |
| `MissingPassCertificatePasswordError` | Certificate present, `APPLE_PASS_P12_PASSWORD` / password absent |
| `PassCertificateError` | Unreadable `.p12`, no key or no certificate |
| `MissingPassMetadataError` | Certificate carries no Pass Type ID / team id |
| `MissingGoogleIssuerError` | No `GOOGLE_WALLET_ISSUER_ID` / `issuerId` |
| `InvalidMandateError` | Object is not shaped like a signed mandate |
| `InactiveMandateError` | Mandate is revoked, expired or not yet valid |

A revoked or expired mandate produces no pass; a revoked serial can be rendered as a `voided: true`
Apple pass only by explicit opt-in. The generator does not verify the ES256 mandate signature
itself — verify the mandate first with `@paystage/mandate`.

No filesystem access beyond the certificate path you pass, no network, no telemetry.

Full specification and deployment blockers: [`docs/specs/pass.md`](../../docs/specs/pass.md).

## Links

- Website: <https://paystage.xyz?channel=npm>
- Source: <https://github.com/base-buzz/paystage?channel=github>
- License: MIT
