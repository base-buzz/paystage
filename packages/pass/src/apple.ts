/**
 * Build the Apple Wallet `.pkpass` for one mandate.
 *
 * The archive is a ZIP containing exactly: `pass.json`, `icon.png`, `logo.png`, `strip.png`,
 * `manifest.json` (SHA-1 per file) and `signature` (detached PKCS#7 over the manifest). It is signed
 * only when a certificate is supplied; with no certificate it throws `MissingPassCertificateError`
 * rather than emitting an artefact a phone would reject.
 */

import { createHash } from "node:crypto";
import type { Mandate, Revocation } from "@paystage/mandate";
import { loadPassAssets, type AssetOptions } from "./assets.js";
import { loadSigningIdentity, signManifest, type CertificateOptions } from "./certificate.js";
import { InactiveMandateError } from "./errors.js";
import { assertSignedMandate, mandateState, passFace, type PassFace } from "./face.js";
import { createZip, type ZipEntry } from "./zip.js";

export interface ApplePassOptions extends CertificateOptions, AssetOptions {
  /** Injectable clock; defaults to wall time. */
  now?: Date;
  /** Signed revocation statements the caller has seen. A match blocks generation. */
  revocations?: readonly Revocation[];
  /** Set when the caller already knows this serial was revoked. */
  revoked?: boolean;
}

export interface ApplePassArtifact {
  filename: string;
  /** The full `.pkpass` ZIP. */
  buffer: Buffer;
  /** The exact bytes stored as `manifest.json`. */
  manifest: Buffer;
  /** The detached PKCS#7 signature over `manifest`. */
  signature: Buffer;
  /** The exact bytes stored as `pass.json`. */
  passJson: Buffer;
  /** File name to SHA-1, in archive order. */
  files: Record<string, string>;
  pass: Record<string, unknown>;
  face: PassFace;
}

/** The back of the pass, shared by both style keys so the two faces cannot disagree about what this is. */
function backFields(face: PassFace) {
  return [
    field(
      "about",
      "WHAT THIS IS",
      "A Vouch spending pass issued under a signed mandate. It records what an agent was authorised to spend; it is not money and it cannot tap to pay.",
    ),
    field("verify", "VERIFY", face.verificationUrl),
    /**
     * The scope in plain words (#pass-mock): what the agent can buy and what it cannot. Both reviews asked for it, and the back is where a reader
     * goes once the face has raised the question.
     */
    field("scope", "CAN BUY / CANNOT", "Can buy: research data and API access. Cannot: subscriptions, refunds or transfers."),
    field(
      "chain",
      "WHO IS ACCOUNTABLE",
      "Northwind Ltd authorises the agent; PayStage issues the pass and signs the mandate; the mandate names the caps.",
    ),
    field(
      "instructions",
      "HOW TO CHECK IT",
      "Merchants: scan the code or open the verify link before charging. Owner: open the link and press Manage to change or revoke.",
    ),
    field("mandate", "MANDATE ID", face.serial),
    field("limits", "LIMITS", `${face.perPayment} per purchase; ${face.windowAmount} ${face.windowLabel}; expires ${face.expiryLabel}`),
    /**
     * Phase two, stated on the card rather than only in a row (#pass-redesign back): the live pass — `webServiceURL`, device registration,
     * push updates — is what makes "remaining today" real and revoking visible in a minute. Until it exists, the snapshot caveat below is the
     * truth, and this line is where a reader learns that it is a plan rather than an omission.
     */
    field(
      "liveness-plan",
      "WHAT IS COMING",
      "A live pass: this face would update within a minute of a spend or a revocation. Until then the verification link is the live view.",
    ),
    /**
     * The honest sentence about liveness (#503).
     *
     * A `.pkpass` is a **signed snapshot**, and Wallet cannot be told it changed without a web service that pushes an update — which this
     * pass does not have. So the card on a phone keeps saying what it said when it was issued, and a revoked mandate leaves it reading
     * "active". That is not a bug to hide behind wording: it is the reason the **link** is authoritative and the card is a receipt.
     *
     * Saying so on the back is what makes the product honest without pretending to infrastructure we do not run. The alternative — a
     * web service with device registration and APNs — is a real thing to build, and it is a different row.
     */
    field(
      "liveness",
      "THIS PASS DOES NOT UPDATE",
      "It is a signed snapshot from the moment it was issued; a phone cannot be told it changed. Revocation happens on the server, so this pass can read \"active\" after the mandate was revoked. The VERIFY link is the live answer — check it, not this pass.",
    ),
    field(
      "revocation",
      "REVOCATION",
      "Revocation is instant server-side. This pass is a reminder; the verification link is authoritative. A revoked or expired mandate invalidates it.",
    ),
    field("issuedby", "ISSUED BY", `${face.brand}, ${face.vouchedBy}`),
  ];
}

/** Apple's field object. Values are strings; a pass does not localise a mandate's numbers. */
function field(key: string, label: string, value: string) {
  return { key, label, value };
}

/** Visible copy. It deliberately never says "card" or "credit": this is a spending pass. */
function passJson(mandate: Mandate, face: PassFace, identity: { passTypeIdentifier: string; teamIdentifier: string }, organizationName: string) {
  return {
    formatVersion: 1,
    passTypeIdentifier: identity.passTypeIdentifier,
    serialNumber: mandate.serial,
    teamIdentifier: identity.teamIdentifier,
    organizationName,
    description: `Vouch spending pass for ${mandate.principal}`,
    logoText: face.vouchedBy,
    /**
     * The certificate palette (#pass-redesign, approved 2026-12-03): paper `#F4F1EA`, ink `#12110F`, one accent — vermilion `#C2410C` — on the
     * labels. The previous navy/gold pair was the poster look; the operator asked for paper, and these are Apple's own `rgb()` spelling of the
     * same three tokens the renderer reads, so the drawn art and Wallet's chrome cannot disagree.
     */
    /**
     * The lander mock is the spec (#pass-mock, operator-approved 2026-12-03): teal `#1A5F7A` band art over a `#FFFFFF` card, `#101322` ink, and
     * the `ACTIVE` pill drawn into the band. The certificate palette it replaces is retired — the operator chose this one.
     */
    foregroundColor: "rgb(16,19,34)",
    backgroundColor: "rgb(255,255,255)",
    labelColor: "rgb(26,95,122)",
    /**
     * Two style keys on purpose (#447): `generic` is the face every iOS in the field can draw, and `posterGeneric` is
     * the iOS 27 poster style, which newer devices prefer when both are present. A pass carries one style key, so this
     * is the compatibility mechanism rather than a duplicate.
     *
     * Unverified until a device renders it: the *field groups inside* `posterGeneric` and its featured-action vocabulary
     * are assumed to follow the same header/primary/secondary/auxiliary/back shape as every other style. `featuredActions`
     * is deliberately absent — an invented action type is worse than a missing one, and a phone will tell us in ten
     * seconds once the certificate exists (#432).
     */
    generic: {
      /**
       * The mock's field map (#pass-mock, approved 2026-12-03). **The agent is the hero**, not the limit: the card answers "who is allowed to
       * spend" before "how much". One unit per field — `PER PURCHASE`, `WINDOW` and `EXPIRES` each get their own lane, which is the fix to the
       * mock's own mixed secondary line.
       */
      headerFields: [],
      /**
       * The revised map (#pass-mock, 2026-12-03): the agent is on the card but **the limit leads**, and the four secondary and four auxiliary
       * fields are one unit each. `PRINCIPAL` became `ACTING FOR` because both reviews called the former jargon.
       */
      primaryFields: [
        field("limit", "UP TO", face.perPayment),
        { key: "agent", label: "", value: face.agent },
        { key: "via", label: "", value: face.agentVia },
      ],
      secondaryFields: [
        field("percall", "PER PURCHASE", face.perPayment),
        field("dailycap", "DAILY CAP", face.windowAmount),
        field("expires", "EXPIRES", face.expiryLabel),
        field("actingfor", "ACTING FOR", face.principal),
      ],
      auxiliaryFields: [
        field("verify", "VERIFY", `paystage.xyz/m/${face.shortCode}`),
        field("pass", "PASS", `#${face.shortCode}`),
        field("issuedby", "ISSUED BY", "PayStage"),
        field("fundedby", "FUNDED BY", face.fundedFrom ?? "test credits"),
      ],
      backFields: backFields(face),
    },
    posterGeneric: {
      headerFields: [],
      /**
       * The revised map (#pass-mock, 2026-12-03): the agent is on the card but **the limit leads**, and the four secondary and four auxiliary
       * fields are one unit each. `PRINCIPAL` became `ACTING FOR` because both reviews called the former jargon.
       */
      primaryFields: [
        field("limit", "UP TO", face.perPayment),
        { key: "agent", label: "", value: face.agent },
        { key: "via", label: "", value: face.agentVia },
      ],
      secondaryFields: [
        field("percall", "PER PURCHASE", face.perPayment),
        field("dailycap", "DAILY CAP", face.windowAmount),
        field("expires", "EXPIRES", face.expiryLabel),
        field("actingfor", "ACTING FOR", face.principal),
      ],
      auxiliaryFields: [
        field("verify", "VERIFY", `paystage.xyz/m/${face.shortCode}`),
        field("pass", "PASS", `#${face.shortCode}`),
        field("issuedby", "ISSUED BY", "PayStage"),
        field("fundedby", "FUNDED BY", face.fundedFrom ?? "test credits"),
      ],
      backFields: backFields(face),
    },
    barcodes: [
      {
        format: "PKBarcodeFormatQR",
        message: face.verificationUrl,
        messageEncoding: "iso-8859-1",
        /**
         * The serial, not the short code (#502). Apple draws this under the QR as the typeable reference, and the verify page
         * resolves a serial — printing `vch-000` there invited a person to type something that answers "unknown".
         */
        altText: face.serial,
      },
    ],
  };
}

/**
 * Build the archive. The mandate must be active: a revoked or expired authority must never yield a
 * fresh-looking pass, even if the caller still holds the signed object.
 */
export async function buildApplePass(mandate: Mandate, options: ApplePassOptions = {}): Promise<ApplePassArtifact> {
  assertSignedMandate(mandate);
  const state = mandateState(mandate, options);
  if (state !== "active") {
    throw new InactiveMandateError(
      state,
      mandate.serial,
      state === "revoked" ? "a revocation statement names this serial" : `its expiry or issue window is not now`,
    );
  }

  const face = passFace(mandate);
  const assets = await loadPassAssets(options);
  const identity = await loadSigningIdentity(options);
  const organizationName = options.organizationName ?? face.brand;

  const pass = passJson(mandate, face, identity, organizationName);
  const passJsonBytes = Buffer.from(`${JSON.stringify(pass, null, 2)}\n`, "utf8");

  const files: Record<string, string> = {
    "pass.json": createHash("sha1").update(passJsonBytes).digest("hex"),
    "icon.png": createHash("sha1").update(assets.icon).digest("hex"),
    "logo.png": createHash("sha1").update(assets.logo).digest("hex"),
    "strip.png": createHash("sha1").update(assets.strip).digest("hex"),
  };
  const manifest = Buffer.from(`${JSON.stringify(files, null, 2)}\n`, "utf8");
  const signature = await signManifest(manifest, identity, { signingTime: options.signingTime });

  const entries: ZipEntry[] = [
    { name: "pass.json", data: passJsonBytes },
    { name: "icon.png", data: assets.icon },
    { name: "logo.png", data: assets.logo },
    { name: "strip.png", data: assets.strip },
    { name: "manifest.json", data: manifest },
    { name: "signature", data: signature },
  ];

  return {
    filename: `${mandate.serial}.pkpass`,
    buffer: createZip(entries),
    manifest,
    signature,
    passJson: passJsonBytes,
    files,
    pass,
    face,
  };
}
