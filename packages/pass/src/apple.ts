/**
 * Build the Apple Wallet `.pkpass` for one mandate or one stored pass record.
 *
 * The archive is a ZIP containing exactly: `pass.json`, `icon.png`, `icon@2x.png`, `icon@3x.png`,
 * `logo.png`, `strip.png`, `manifest.json` (SHA-1 per file) and `signature` (detached PKCS#7 over the
 * manifest). It is signed only when a certificate is supplied; with no certificate it throws
 * `MissingPassCertificateError` rather than emitting an artefact a phone would reject.
 */

import { createHash } from "node:crypto";
import type { Mandate, Revocation } from "@paystage/mandate";
import { loadPassAssets, type AssetOptions } from "./assets.js";
import { loadSigningIdentity, signManifest, type CertificateOptions } from "./certificate.js";
import { InactiveMandateError, InvalidMandateError } from "./errors.js";
import {
  assertSignedMandate,
  mandateState,
  passFace,
  passFaceFromRecord,
  type PassFace,
  type PassRecord,
} from "./face.js";
import { createZip, type ZipEntry } from "./zip.js";

export interface ApplePassOptions extends CertificateOptions, AssetOptions {
  /** Injectable clock; defaults to wall time. */
  now?: Date;
  /** Signed revocation statements the caller has seen. A match blocks generation. */
  revocations?: readonly Revocation[];
  /** Set when the caller already knows this serial was revoked. */
  revoked?: boolean;
  /**
   * Build a pass that Wallet shows as **voided**. A revoked mandate is refused by default; this is the
   * explicit opt-in that turns the refusal into the one honest artefact for a revoked serial: a card
   * whose `voided` flag is set. It does not make the pass usable again.
   */
  voided?: boolean;
  /**
   * #719: the base URL Wallet calls for device registration and pass updates. Supplied by the issuer
   * (e.g. `https://api.paystage.xyz`), not guessed by this package.
   */
  webServiceURL?: string;
  /**
   * #719: the per-pass token Wallet echoes as `Authorization: ApplePass <token>`. Derive it from the
   * serial (see `apps/hosted/src/pass-auth.ts`) so a token for one pass does not open another.
   *
   * Both this and `webServiceURL` must be present; a half-configured web service is omitted rather than
   * emitted with an empty token that Wallet would send and the server would reject.
   */
  authenticationToken?: string;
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

/**
 * The back of the pass, shared by every style key so the faces cannot disagree about what this is.
 *
 * `signed` is false for a pass built from a stored VouchGuard row. Those two artefacts must not share the
 * sentence "issued under a signed mandate": the row is a record, not a signature, and a card is the last
 * place a false authority claim should survive.
 */
function backFields(face: PassFace, live: boolean, signed: boolean) {
  return [
    field(
      "about",
      "WHAT THIS IS",
      signed
        ? "A Vouch spending pass issued under a signed mandate. It records what an agent was authorised to spend; it is not money and it cannot tap to pay."
        : "A Vouch spending pass issued by VouchGuard for one account. It records the limits that account set for its agent; it is not money and it cannot tap to pay.",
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
      signed
        ? `${face.principal} authorises the agent; PayStage issues the pass and signs the mandate; the mandate names the caps.`
        : "The account that issued this pass set its limits; PayStage issues the card. The verification link is the live check.",
    ),
    field(
      "instructions",
      "HOW TO CHECK IT",
      "Merchants: scan the code or open the verify link before charging. Owner: open the link and press Manage to change or revoke.",
    ),
    field("mandate", signed ? "MANDATE ID" : "PASS ID", face.serial),
    field(
      "limits",
      "LIMITS",
      [
        `${face.perPayment} per purchase`,
        `${face.windowAmount} ${face.windowLabel}`,
        ...(face.totalCapLabel === null ? [] : [face.totalCapLabel]),
        `expires ${face.expiryLabel}`,
      ].join("; "),
    ),
    ...(face.payees.length === 0
      ? []
      : [field("payees", "ALLOWED PAYEES", face.payees.join(", "))]),
    /**
     * #719: the back says which kind of pass this is. A pass with `webServiceURL` can be updated by a
     * push; one without it is a signed snapshot (#503). The two sentences must not both appear, because
     * "this pass does not update" on an updatable pass is as false as the reverse.
     */
    ...(live
      ? [
          field(
            "liveness-plan",
            "LIVE PASS",
            "This pass registers with PayStage when it is installed. A spend or a revocation updates it through a push; the VERIFY link stays the independent check.",
          ),
          field(
            "liveness",
            "THIS PASS UPDATES",
            "The server can push a change when the remaining allowance or the revocation state moves. A device that is offline catches up on its next fetch; the VERIFY link is still authoritative.",
          ),
        ]
      : [
          field(
            "liveness-plan",
            "WHAT IS COMING",
            "A live pass: this face would update within a minute of a spend or a revocation. Until then the verification link is the live view.",
          ),
          field(
            "liveness",
            "THIS PASS DOES NOT UPDATE",
            "It is a signed snapshot from the moment it was issued; a phone cannot be told it changed. Revocation happens on the server, so this pass can read \"active\" after the mandate was revoked. The VERIFY link is the live answer — check it, not this pass.",
          ),
        ]),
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
function passJson(
  face: PassFace,
  identity: { passTypeIdentifier: string; teamIdentifier: string },
  organizationName: string,
  webService: { url: string; token: string } | null,
  options: { voided: boolean; expirationDate: string | null; signed: boolean },
) {
  return {
    formatVersion: 1,
    passTypeIdentifier: identity.passTypeIdentifier,
    serialNumber: face.serial,
    teamIdentifier: identity.teamIdentifier,
    organizationName,
    description: `Vouch spending pass for ${face.principal}`,
    /**
     * Apple requires exactly ONE style key. `storeCard` is the row's decision (#1036): a spending pass is
     * a stored-value-shaped card, and it carries the limits as native fields.
     */
    foregroundColor: "rgb(16,19,34)",
    backgroundColor: "rgb(255,255,255)",
    labelColor: "rgb(26,95,122)",
    /**
     * `expirationDate` is the row's own expiry, so Wallet can show the pass as expired without the device
     * asking anyone. It is a display fact, not a fresh authority.
     */
    ...(options.expirationDate ? { expirationDate: options.expirationDate } : {}),
    /** A revoked row becomes a voided pass, never a fresh-looking one. */
    ...(options.voided ? { voided: true } : {}),
    storeCard: {
      /**
       * #1079: the network is a native field when the record names one. A record that names no network
       * prints no line — there is no default chain and no "any" placeholder.
       */
      headerFields: face.networkLine === null ? [] : [field("networks", "NETWORKS", face.networkLine)],
      /** StoreCard allows one primary field; the limit is the one a holder needs first. */
      primaryFields: [field("limit", "UP TO", face.perPayment)],
      /**
       * No PER PURCHASE: the primary already says UP TO $X. The strip carries only the primary, so the band behind
       * the limit is art-free and the native fields below are DAILY CAP, LIFETIME CAP, EXPIRES and ACTING FOR.
       * VERIFY/PASS left the face because the short code printed there did not resolve; the QR and the back field
       * carry the URL and the serial. (Screenshot review, 2026-12-15: fields painted over the old strip art.)
       */
      secondaryFields: [
        field("dailycap", "DAILY CAP", face.windowAmount),
        /**
         * #1079: the lifetime cap is its own lane. A stored pass with `max_total_usdc` prints it; a
         * signed mandate with only one rolling window leaves it out rather than re-labelling that window.
         */
        ...(face.totalCapLabel === null ? [] : [field("totalcap", "LIFETIME CAP", face.totalCapLabel)]),
        field("expires", "EXPIRES", face.expiryLabel),
        field("actingfor", "ACTING FOR", face.principal),
      ],
      auxiliaryFields: [
        field("issuedby", "ISSUED BY", "PayStage"),
        field("fundedby", "FUNDED BY", face.fundedFrom ?? "account credits"),
      ],
      backFields: backFields(face, webService !== null, options.signed),
    },
    ...(webService === null ? {} : { webServiceURL: webService.url, authenticationToken: webService.token }),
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

/** Normalise an ISO instant for Apple. An unparseable expiry is omitted rather than printed as `Invalid Date`. */
function expirationDate(value: string | undefined): string | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

interface ArchiveOptions extends ApplePassOptions {
  voided: boolean;
  signed: boolean;
}

/** The one archive builder both public entry points use. */
async function buildArchive(face: PassFace, options: ArchiveOptions): Promise<ApplePassArtifact> {
  const assets = await loadPassAssets(options);
  const identity = await loadSigningIdentity(options);
  const organizationName = options.organizationName ?? face.brand;

  const webService =
    typeof options.webServiceURL === "string" &&
    options.webServiceURL.trim() !== "" &&
    typeof options.authenticationToken === "string" &&
    options.authenticationToken.trim() !== ""
      ? { url: options.webServiceURL.trim(), token: options.authenticationToken.trim() }
      : null;
  const pass = passJson(face, identity, organizationName, webService, {
    voided: options.voided,
    expirationDate: expirationDate(face.expiresAt),
    signed: options.signed,
  });
  const passJsonBytes = Buffer.from(`${JSON.stringify(pass, null, 2)}\n`, "utf8");

  const files: Record<string, string> = {
    "pass.json": createHash("sha1").update(passJsonBytes).digest("hex"),
    "icon.png": createHash("sha1").update(assets.icon).digest("hex"),
    "icon@2x.png": createHash("sha1").update(assets.icon2x).digest("hex"),
    "icon@3x.png": createHash("sha1").update(assets.icon3x).digest("hex"),
    "logo.png": createHash("sha1").update(assets.logo).digest("hex"),
    "strip.png": createHash("sha1").update(assets.strip).digest("hex"),
  };
  const manifest = Buffer.from(`${JSON.stringify(files, null, 2)}\n`, "utf8");
  const signature = await signManifest(manifest, identity, { signingTime: options.signingTime });

  const entries: ZipEntry[] = [
    { name: "pass.json", data: passJsonBytes },
    { name: "icon.png", data: assets.icon },
    { name: "icon@2x.png", data: assets.icon2x },
    { name: "icon@3x.png", data: assets.icon3x },
    { name: "logo.png", data: assets.logo },
    { name: "strip.png", data: assets.strip },
    { name: "manifest.json", data: manifest },
    { name: "signature", data: signature },
  ];

  return {
    filename: `${face.serial}.pkpass`,
    buffer: createZip(entries),
    manifest,
    signature,
    passJson: passJsonBytes,
    files,
    pass,
    face,
  };
}

/**
 * Build the archive for a signed mandate. The mandate must be active: a revoked or expired authority must
 * never yield a fresh-looking pass, even if the caller still holds the signed object. `voided: true` is
 * the one exception for revoked: it produces a card Wallet shows as voided.
 */
export async function buildApplePass(mandate: Mandate, options: ApplePassOptions = {}): Promise<ApplePassArtifact> {
  assertSignedMandate(mandate);
  const state = mandateState(mandate, options);
  if (state === "revoked" && options.voided !== true) {
    throw new InactiveMandateError(state, mandate.serial, "a revocation statement names this serial");
  }
  if (state !== "active" && state !== "revoked") {
    throw new InactiveMandateError(state, mandate.serial, "its expiry or issue window is not now");
  }
  return buildArchive(passFace(mandate), { ...options, voided: options.voided === true, signed: true });
}

/**
 * Build the archive for a stored pass record — the shape `apps/vouchguard` holds in
 * `vouchguard_passes`. The record is not a mandate and this function does not pretend it is: the signature
 * on the result is Apple's over the manifest, and the copy says "issued by VouchGuard", not "under a
 * signed mandate".
 *
 * There is no active-state refusal here on purpose. The row may be revoked or expired and the owner is
 * still entitled to download their own record; `voided` and `expirationDate` are what make that honest.
 */
export async function buildStoredApplePass(
  record: PassRecord,
  options: ApplePassOptions = {},
): Promise<ApplePassArtifact> {
  if (typeof record?.serial !== "string" || record.serial.trim() === "") {
    throw new InvalidMandateError("the stored pass has no serial");
  }
  return buildArchive(passFaceFromRecord(record), { ...options, voided: options.voided === true, signed: false });
}
