/**
 * `@paystage/ask` — one importable approval card, no framework, no custody.
 *
 * The package asks for permission to spend and returns `approve | deny | approve-for-period`. It
 * does not take a payment, hold a balance or handle card data, and it has no dependency on
 * PayStage's API: the card posts to whatever endpoint the caller configures, and the mandate is a
 * self-contained signed pass. It has no runtime dependencies at all, so the same tarball imports in
 * a browser bundle, a Node agent and a serverless handler.
 *
 * The standalone web component lives at `@paystage/ask/browser` (a script tag with no build step).
 */
export {
  AskError,
  addPeriod,
  parseAsk,
  periodLabel,
  periodSeconds,
  validateAsk,
} from "./types.js";
export {
  AS_OF_DATE_PATTERN,
  AS_OF_FIELD,
  AS_OF_METADATA_FIELDS,
  AS_OF_PATTERN,
  AS_OF_RAW_SHAPES,
  asOfDate,
  asOfOf,
  asOfOr,
  hasAsOf,
  metadataDates,
  normaliseAsOf,
  parseAsOf,
} from "./as-of.js";
export type { AsOfRawShape, NormalisedAsOf } from "./as-of.js";
export type {
  Ask,
  AskDecision,
  AskGrant,
  AskInput,
  AskIssuer,
  AskPrice,
  AskResolution,
  AskResource,
  AskSeller,
  AskTrust,
  AskValidation,
  DenyListState,
  IssuerKind,
  MandateIssuanceOptions,
  Period,
  SellerBoardRow,
} from "./types.js";

export {
  fetchSellerRow,
  matchSellerRow,
  parseSellerRow,
  trustFromSellerRow,
} from "./seller-row.js";
export type { FetchSellerRowOptions, SellerRowRead } from "./seller-row.js";

export {
  MANDATE_ALG,
  MANDATE_KEY_ID,
  MANDATE_SERIAL_PREFIX,
  MANDATE_VERSION,
  canonicalize,
  generateSerial,
  issue,
  issueMandateForAsk,
  mandatePayload,
  revocationPayload,
  verifyMandate,
  verifyMandateForAsk,
} from "./mandate.js";
export type {
  IssueInput,
  IssueOptions,
  JwkLike,
  Mandate,
  MandateForAskVerification,
  MandatePayload,
  MandateScope,
  MandateVerification,
  MandateVerifyStatus,
  Revocation,
  RevocationPayload,
  VerifyOptions,
} from "./mandate.js";

export { approveForPeriod, resolveAsk } from "./resolve.js";
export type { ResolveAskOptions } from "./resolve.js";

export { describeDenyList, describeIssuer, describeVerifiedPayee, renderAskText } from "./render.js";
export type { TextRenderOptions } from "./render.js";
