# The Vouch pass — what `@paystage/pass` emits, and what a phone still needs

A VouchGuard pass is **card-shaped but unmistakably a pass**: no chip, no PAN, no network marks, and the
words "credit" and "card" never appear in its visible copy. The vault face (#1521) carries the agent, the
daily-ceiling snapshot and per-payment cap, the status `SNAPSHOT`, the expiry, the principal, the allowed
payees, the serial and a QR to `https://paystage.xyz/m/<serial>`. It cannot tap to pay, and the product page
says so.

`@paystage/pass` is the buildable half of **#415**. It turns a **signed
mandate** into two artefacts:

| Artefact | What it is | Status |
|---|---|---|
| `buildApplePass(mandate, options)` | A `.pkpass` ZIP containing `pass.json`, the icon/logo/strip/background sets, `manifest.json` and `signature` | Built and tested. Needs a real Pass Type ID certificate to be accepted by a phone. |
| `buildGoogleWalletPass(mandate, options)` | Google Wallet `GenericClass` + `GenericObject` JSON | Built and tested. Needs a Google Wallet issuer account to be inserted. |
| `generatePass(mandate, options)` | Both | Fails closed on the first missing prerequisite. |

The package is published on npm as `@paystage/pass`. Its artefacts still cannot be used until the
credentials in ["Three things that block it"](#three-things-that-block-it) exist; the generator fails
closed with a named error rather than emitting an unsigned pass.

## The Apple `.pkpass`

The archive is written in this order, and the order is asserted by a test:

1. `pass.json` — Apple PassKit with **both** `posterGeneric` (primary on iOS 27) and `storeCard`
   (fallback on older Wallet), emitted from one `PassFace`. `serialNumber` is the **mandate serial** (or
   the stored-pass id), so every pass can be verified independently. The exact vault colours are
   `backgroundColor: rgb(8, 10, 14)`, `foregroundColor: rgb(246, 238, 222)` and
   `labelColor: rgb(201, 169, 110)`; there is no `logoText` because the logo is the wordmark-free mark.
   - `posterGeneric`: header `AGENT`; primary `DAILY CEILING (SNAPSHOT)` and `PER PURCHASE`; footer
     `EXPIRES` and `STATUS` (`SNAPSHOT`); back `PRINCIPAL`, `PAYEES`, `WHAT THIS IS`,
     `VERIFY & MANAGE` plus the current `LIMITS`, `CAN BUY / CANNOT`, `WHO IS ACCOUNTABLE`,
     `HOW TO CHECK IT`, liveness and revocation fields.
   - `storeCard`: header `AGENT`; primary `DAILY CEILING (SNAPSHOT)`; secondary `PER PURCHASE`,
     `STATUS`, `EXPIRES`, plus `NETWORKS` when the record or mandate names a network (`Base` for
     `eip155:8453`) and `LIFETIME CAP` when the stored row has one; auxiliary `PRINCIPAL`; back
     `PAYEES`, `WHAT THIS IS`, `VERIFY & MANAGE` plus the same current limits/liveness/revocation
     fields. When `scope.allowed_networks` is absent or empty no `NETWORKS` field is emitted — the
     pass never invents a default chain (`#1037`).
   - Both styles read one `PassFace` (`status: "SNAPSHOT"`, `payees` compacted as `first +N`); stored
     passes read `agent_label` with `YOUR AGENT` as the fallback. No live remaining figure is invented.
   - The QR's `message` is `https://paystage.xyz/m/<serial>` and `altText` is the serial (the full id for
     a stored pass), matching `scripts/lib/pass-face.mjs`.
2. Images — Apple's sizes and the accepted vault preview (#1521): `background.png` 375×520 (@2x
   750×1040, @3x 1125×1560), `logo.png` 160×50 (@2x 320×100, wordmark-free mark in `#C8D0D8` on
   transparent), `strip.png` 375×123 (@2x 750×246, flat `#080A0E`), and `icon.png` 29/58/87. Every
   image is rendered by `scripts/render-pass-assets.mjs` from `scripts/lib/pass-face.mjs` and the shared
   `apps/console/src/lib/pass-tokens.json` vault tokens; a test compares each packaged asset byte-for-byte
   with [`apps/console/public/pass/`](../../apps/console/public/pass/) and checks its size. The
   verification page `/m/[serial]` keeps its light palette and does not load the vault assets.
3. `manifest.json` — a JSON object mapping `pass.json` and every asset above to its **SHA-1**, exactly as
   Apple requires. `manifest.json` itself and `signature` are not in the manifest.
4. `signature` — a **detached PKCS#7/CMS SignedData** over the exact `manifest.json` bytes, produced
   with the signing certificate and any chain present in the `.p12`. The content is not attached.

`pass.json` uses the public name `VouchGuard` and the line `vouched by PayStage`; PayStage is not the
face's brand. The signed demo archive keeps the real Pass Type ID identity and never uses the preview's
placeholder `pass.app.vouchguard.vault` / `TEAMID0000`. Rendering `posterGeneric` on a real iOS 27 device
with the operator's certificate is #1522; until that runs, the `storeCard` fallback stays in every pass and
the device-proof gap is recorded here.

The vault assets are also checked by `node scripts/check-pass-assets.mjs` (sizes, exact vault colours,
flat strip, wordmark-free logo, archive field map and no placeholder identity). A `pkvd.app` check of the
signed demo archive is a human/upload check, not a CI step; it must be run against the real-certificate
archive, not the unsigned preview.

### The stored VouchGuard pass (#1079)

A pass built from a `vouchguard_passes` row uses the same `posterGeneric` primary and `storeCard`
fallback but a different source object (`PassRecord`, not a signed mandate). Its native fields add the
envelope's lifetime cap (`LIFETIME CAP`, e.g. `$50.00 per 30d`), the 24-hour window (`DAILY CEILING
(SNAPSHOT)`), the network when the row names one (`NETWORKS` on the `storeCard` secondary row, e.g.
`Base`), and the named payees on the back (`PAYEES`, compacted as `first +N`). The row's
`allowed_networks` is the projection of the signed mandate field; when it is absent or empty no
`NETWORKS` field is emitted, and the dashboard omits the Network row entirely rather than printing a
dash (`#1037`). The stored row's `agent_label` becomes the `AGENT` header value, falling back to
`YOUR AGENT` when absent. The card and the dashboard both render the row through
`apps/vouchguard/src/lib/pass-limits.ts`, so the same numbers cannot be formatted two ways.

### Why `pkijs`

Node's standard library can read an X.509 certificate and import PKCS#8, but it cannot parse a PKCS#12
container or construct CMS/PKCS#7 `SignedData`. Both are required by Apple's format. `pkijs` was chosen
only after `node scripts/npm-check.mjs pkijs` returned `0` (it has bundled types and no install
scripts); hand-writing ASN.1 for a payment project's signing path would be a second PKI implementation.
The dependency is used for exactly two RFCs: PKCS#12 (RFC 7292) and CMS (RFC 5652).

### Certificate input

| Variable | Meaning |
|---|---|
| `APPLE_PASS_P12_BASE64` | The `.p12`/`.pfx` as base64. The Worker path; never committed. |
| `APPLE_PASS_P12_PASSWORD` | Its password. Never logged. |
| `APPLE_PASS_CERT` | A `.p12` path, for a Node caller. Never committed. |
| `APPLE_PASS_CERT_PASSWORD` | The path-based password fallback. Never logged. |

The Pass Type ID and team id come from the certificate subject (`UID` and `OU`, respectively), with
`passTypeIdentifier` / `teamIdentifier` options as overrides. `organizationName` defaults to `Vouch`.

Apple's **WWDR G4 intermediate** is embedded as PEM in `src/wwdr.ts` (public download from
<https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer>) and added to the PKCS#7 chain, so the
archive carries the signer plus the intermediate. Its SHA-256 and SHA-1 fingerprints are pinned by the
package tests.

### Named failures

- `InvalidMandateError` (`invalid-mandate`) — the object is not shaped like a signed mandate (no
  `signature`, missing serial/principal/scope). The generator does not verify the ES256 signature; it
  refuses to print a pass for an object with no signature at all.
- `MissingPassCertificateError` (`missing-pass-certificate`) — no base64 or path certificate. The message
  names the variables and says the generator will not emit an unsigned or self-signed `.pkpass`.
- `MissingPassCertificatePasswordError` (`missing-pass-certificate-password`) — certificate present,
  `APPLE_PASS_P12_PASSWORD` (or the path fallback) absent.
- `PassCertificateError` (`invalid-pass-certificate`) — unreadable `.p12`, no key, no certificate.
- `MissingPassMetadataError` (`missing-pass-metadata`) — the certificate carries no Pass Type ID/team id.
- `InactiveMandateError` (`mandate-not-active`) — revoked, expired or not yet valid. No pass is produced.
- `MissingGoogleIssuerError` (`missing-google-issuer`) — no `GOOGLE_WALLET_ISSUER_ID`.

The state check is deliberate: the mandate is immutable and signed, so a revoked mandate still exists as
an object. Passing a matching revocation statement (or `revoked: true`) makes generation fail **before**
a certificate is loaded — a revoked mandate must never yield a fresh-looking pass.

## The Google Wallet object

The package emits the **class and object JSON**, not a JWT save link. Google's REST API accepts a
`GenericClass` and a `GenericObject`; the "save to Google Wallet" button additionally needs a JWT signed
by a service-account key. That key is operator-only, so it is not invented here.

- Class id: `<issuerId>.vouch-pass`; object id: `<issuerId>.<serial>`.
- Object: `state: "ACTIVE"`, `genericType: "GENERIC_TYPE_UNSPECIFIED"`, obsidian background `#080A0E`, the
  same agent, principal, per-payment cap, daily ceiling (`SNAPSHOT`), status, expiry, payees, serial and
  pass id in `textModulesData`, a `QR_CODE` barcode with the same verification URL and serial `altText`,
  and the same brand.
- `GOOGLE_WALLET_ISSUER_ID` (or `issuerId`) is required. Without it, the object would have no valid
  `classId`, so the generator fails closed with `MissingGoogleIssuerError`.

Basis: Google's
[`GenericObject` REST resource](https://developers.google.com/wallet/reference/rest/v1/genericobject),
[`GenericClass` REST resource](https://developers.google.com/wallet/reference/rest/v1/genericclass),
and the [JWT/save-link guide](https://developers.google.com/wallet/generic/use-cases/jwt). The
`cardTitle` key in the object JSON is Google's protocol field name; the **visible strings** never say
"card" or "credit".

## What a phone needs to accept it

**Apple**

1. A real **Pass Type ID** (`pass.xyz.paystage.vouch`) with a signing certificate issued by Apple, and
   the matching private key in the `.p12`. A self-signed certificate does not render; it is only useful
   for testing the signature construction.
2. `passTypeIdentifier` and `teamIdentifier` in `pass.json` must match that certificate's Pass Type ID
   and Apple team id. The generator reads them from the certificate; a mismatch is rejected by Wallet.
3. The archive must be signed by that certificate over `manifest.json`, with the manifest hashing every
   other file. This package does that when the certificate is supplied.
4. The images at Apple's sizes (above), and a valid `pass.json` (including `formatVersion: 1` and both
   style keys). The `posterGeneric` layout is unverified on a device until #1522; the `storeCard`
   fallback is the compatibility path.

**Google**

1. A Google Wallet **issuer account** and its numeric issuer id.
2. The `GenericClass` created for that issuer (or an equivalent class id), then the `GenericObject`
   inserted or patched, or a service-account-signed JWT whose `genericObjects` payload contains it.
3. The issuer account must be approved for the generic pass type.

## Three things that block it

1. **The signing certificate.** `APPLE_PASS_CERT` / `APPLE_PASS_CERT_PASSWORD` do not exist. Without
   them the generator fails closed; it does not produce an unsigned or self-signed `.pkpass`.
2. **The Pass Type ID.** Even with a `.p12`, Apple must have issued a Pass Type ID and certificate for
   `pass.xyz.paystage.vouch`; a certificate for another identifier is rejected by Wallet.
3. **The Google issuer account.** The object JSON can be built offline, but it cannot be inserted into
   Google Wallet without an issuer id and an approved issuer account. The JWT save link additionally
   needs a service-account key.

Provisioning steps for the first two are tracked in **#432**; the Google account is the operator's.

## What a generated pass does not prove

A generated pass proves only that its bytes are structurally correct and (for Apple) signed by whichever
certificate was supplied. It does **not** prove that the mandate was verified against the published key
set, that the pass renders on a phone, that the serial exists at the endpoint (every deployment answers
`unknown` until a writer lands — #423), or that the holder is the person named. Revocation is instant
server-side and the card lags until the device fetches; the QR is authoritative, the pass is the
reminder.

## Where the code is

- [`packages/pass/src/apple.ts`](../../packages/pass/src/apple.ts) — pass.json, manifest, ZIP
- [`packages/pass/src/certificate.ts`](../../packages/pass/src/certificate.ts) — `.p12` and PKCS#7
- [`packages/pass/src/google.ts`](../../packages/pass/src/google.ts) — class/object JSON
- [`packages/pass/src/face.ts`](../../packages/pass/src/face.ts) — the one face both artefacts read
- [`packages/pass/src/zip.ts`](../../packages/pass/src/zip.ts) — deterministic ZIP writer
- [`packages/pass/tests/pass.test.ts`](../../packages/pass/tests/pass.test.ts) — archive, manifest,
  signature, named failures, inactive mandate, Google parity

## The live pass and its web service (#719)

A pass can carry Apple's two PassKit web-service keys when the issuer supplies them:

```ts
buildApplePass(mandate, {
  webServiceURL: "https://api.paystage.xyz",
  authenticationToken: "<per-pass token>",
});
```

- `webServiceURL` is where Wallet registers the device after install.
- `authenticationToken` is the **per-pass** token Wallet echoes as `Authorization: ApplePass <token>`.
  `apps/hosted/src/pass-auth.ts` derives it as HMAC-SHA-256(`PASS_AUTH_SECRET`, `v1\n<passType>\n<serial>`),
  so a token minted for one serial is refused on another. The secret never enters the `.pkpass`.
- Both keys are written together or neither is: a URL with no token makes Wallet register and be refused,
  and a token with no URL is never sent. When both are present the back fields say the pass updates; when
  they are absent the snapshot caveat from #503 stays, because it is still true.

The server half lives in `apps/hosted/src/routes/pass-web-service.ts`:

| Call | Status |
|---|---|
| `POST /v1/passes/register` | 201 created · 200 already registered · 401 wrong token · 400 malformed · 503 not configured |
| `DELETE /v1/passes/register` | 200 (idempotent) · 401 · 400 · 503 |
| `GET /v1/passes/:passTypeId/:serial` | 200 pass + `Last-Modified` · 204 unchanged · 404 no signed pass · 401 · 503 |
| `GET /v1/passes?deviceLibraryIdentifier=&passTypeIdentifier=` | 200 `{lastUpdated, serialNumbers}` · 204 nothing newer · 401 · 400 · 503 |

The registration store is `apps/hosted/src/pass-registration-store.ts`; its DDL is
`apps/hosted/sql/pass_registrations.sql` (apply by hand). With no Supabase bindings the routes answer 503
rather than keeping registrations in process memory.

**Push is not implemented here.** Wallet updates need an APNs authentication key and an HTTP/2 provider
client, neither of which exists in this container. `apps/hosted/src/pass-push.ts` defines the
`PassPushClient` boundary and returns `{ ok: false, reason: "push_unavailable" }` naming the missing
credential; it never reports a fake success. `notifyPassUpdated()` still moves the updated tag, so a device
that next fetches or lists will see the change even though no push was sent.

**Not yet done:** the issue path that produces a signed `.pkpass` and the `PassArtifactSource` that serves it
(#432). Until it lands, `GET /v1/passes/:passTypeId/:serial` answers 404 `pass_not_stored`; it never returns
a synthetic pass.

## Two style keys, on purpose (#447, #1521)

`pass.json` carries **both** `posterGeneric` and `storeCard`. A Wallet pass holds one style dict per face, so shipping
both is the compatibility mechanism rather than duplication: iOS 27 draws the poster face where it is supported and
every older iOS draws the storeCard fallback. The field maps and back fields are generated by one function from one
`PassFace`, so the two faces cannot disagree about a limit, status, payee or expiry.

**Device-proof gap**: the poster face has never rendered on a signed pass on a phone. #1522 captures that proof with
the operator's Pass Type ID certificate and an iOS 27 device; `pkvd.app` or an older iOS can check the `storeCard`
fallback but does not prove the poster layout. Until then the storeCard fallback ships in every pass and no claim is
made that `posterGeneric` renders correctly on a device. `featuredActions` remains absent rather than guessed.

