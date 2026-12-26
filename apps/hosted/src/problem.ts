/**
 * Errors an agent can act on, in one shape (RFC 9457 Problem Details).
 *
 * An autonomous caller cannot ask a clarifying question. A bare `{"error":"invalid_json"}` tells it that something was
 * wrong and nothing about whether to retry, what to change, or which field to look at — so it either gives up or retries
 * the same call, which is the retry storm the numbers below exist to prevent.
 *
 * Every problem carries:
 *  - `type` / `title` / `status` / `detail` / `instance` — RFC 9457's fields, so a generic client can render it;
 *  - `is_retriable` — whether trying again could ever work. Wrong input is not retriable; an upstream timeout is;
 *  - `retry_after_seconds` — only when retriable, so a client does not have to guess a backoff;
 *  - `field` and `fix` — where the fault is and the sentence to follow.
 *
 * `content-type` is `application/problem+json`, and the legacy `error` string stays in the body for one release: every
 * client written against the old shape keys on it.
 */

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  /** A machine name that survives wording changes. Kept equal to the old `error` value on purpose. */
  error: string;
  is_retriable: boolean;
  retry_after_seconds?: number;
  /** The parameter that caused it, when there is one. */
  field?: string;
  /** What to change in the next call, in the imperative. */
  fix?: string;
}

const BASE = "https://paystage.xyz/errors";

export function problem(input: {
  status: number;
  /** Stable machine name; also the legacy `error` value. */
  code: string;
  title: string;
  detail: string;
  instance?: string;
  retriable?: boolean;
  retryAfterSeconds?: number;
  field?: string;
  fix?: string;
}): ProblemDetails {
  const isRetriable = input.retriable === true;
  return {
    type: `${BASE}/${input.code}`,
    title: input.title,
    status: input.status,
    detail: input.detail,
    ...(input.instance !== undefined ? { instance: input.instance } : {}),
    error: input.code,
    is_retriable: isRetriable,
    // Only on a retriable problem: a number beside `is_retriable: false` invites a retry the caller should not make.
    ...(isRetriable && input.retryAfterSeconds !== undefined ? { retry_after_seconds: input.retryAfterSeconds } : {}),
    ...(input.field !== undefined ? { field: input.field } : {}),
    ...(input.fix !== undefined ? { fix: input.fix } : {}),
  };
}

/** Named problems for the cases this service actually returns, so the wording and the flag cannot drift apart. */
export const PROBLEMS = {
  invalidJson: (instance?: string) =>
    problem({
      status: 400,
      code: "invalid_json",
      title: "Request body is not valid JSON",
      detail: "The request body could not be parsed as JSON.",
      retriable: false,
      fix: "Send a body that parses as JSON (check for a trailing comma or an unquoted key), then retry once.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  missingPaymentRequired: (instance?: string) =>
    problem({
      status: 400,
      code: "missing_payment_required",
      title: "payment_required is required",
      detail: "The body has no payment_required object, so there is no payment to judge.",
      retriable: false,
      field: "payment_required",
      fix: "Pass the decoded x402 challenge: the object a server returned under `accepts` in its 402 response.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  agentIdType: (instance?: string) =>
    problem({
      status: 400,
      code: "agent_id_must_be_a_string",
      title: "agent_id must be a string",
      detail: "agent_id was present but not a string.",
      retriable: false,
      field: "agent_id",
      fix: "Send agent_id as a JSON string, or omit it entirely when the policy has no per-agent budgets.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  missingWallet: (instance?: string) =>
    problem({
      status: 400,
      code: "missing_wallet",
      title: "wallet is required",
      detail: "The body has no wallet address to inspect authorisations for.",
      retriable: false,
      field: "wallet",
      fix: "Pass the 0x-prefixed address whose outstanding allowances you want listed.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  invalidMandate: (detail: string, instance?: string) =>
    problem({
      status: 400,
      code: "invalid_mandate",
      title: "The mandate input is malformed",
      detail,
      retriable: false,
      field: "mandate",
      fix: "Send `mandate: { mandate, history?, revocations? }` with the signed envelope and arrays for history/revocations, or omit the field to evaluate without a mandate.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  evaluationFailed: (message: string, instance?: string) =>
    problem({
      status: 400,
      code: "evaluation_failed",
      title: "The policy or payment could not be evaluated",
      detail: message,
      retriable: false,
      fix: "The message names the field and the rule. Fix that field; retrying the same body will fail the same way.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  upstreamTimeout: (instance?: string) =>
    problem({
      status: 503,
      code: "upstream_timeout",
      title: "The payment facilitator did not answer in time",
      detail: "PayStage evaluates locally, but the facilitator probe before it timed out.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. Nothing was charged and no receipt was issued.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  unknownFormat: (format: string, instance?: string) =>
    problem({
      status: 400,
      code: "unknown_bundle_format",
      title: "Unknown bundle format",
      detail: `format=${format} is not one of json, events, proof, receipt, summary, or the default markdown bundle.`,
      retriable: false,
      field: "format",
      fix: "Use ?format=json for all four artefacts, or ?format=events|proof|receipt|summary for one, or no format for the human-readable bundle.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  unknownRun: (id: string, instance?: string) =>
    problem({
      status: 404,
      code: "run_not_found",
      title: "No evidence bundle with that id",
      detail: `No stored bundle has the id ${id}. The id is the SHA-256 of the canonical inputs; check that it was copied whole.`,
      retriable: false,
      field: "id",
      fix: "Use the bundle_id returned by the evaluation call that produced this record, or omit the request if it was never stored.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  receiptNotIssued: (id: string, instance?: string) =>
    problem({
      status: 404,
      code: "receipt_not_issued",
      title: "This bundle has no receipt",
      detail: `Bundle ${id} was recorded without a receipt, so there is nothing to serve at ?format=receipt.`,
      retriable: false,
      field: "format",
      fix: "Use ?format=json and read receipt:null, or check the bundle's summary for why no receipt was produced.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * The MBIE-derived record (the first data product) is gated at release, not at build. Each refusal
   * below is a different fix: the licence gate needs an operator decision, a missing key needs a
   * secret, an unconfigured store needs the DDL applied, and an un-ingested NZBN needs the pull to
   * run. One shared "unavailable" would hide which of those is true.
   */
  mbiePublishNotApproved: (instance?: string) =>
    problem({
      status: 503,
      code: "mbie_publish_not_approved",
      title: "This endpoint is not published",
      detail:
        "MBIE_PUBLISH_APPROVED is not \"true\". The record can be built and tested internally, but it must not be sold or publicly listed until the licence and API Terms questions for this exact dataset are confirmed in writing.",
      retriable: false,
      fix: "Nothing a caller can change. This deployment is intentionally refusing the paid surface; see docs/nz-entity-unpublished.md for the release gate.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mbieNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "mbie_not_configured",
      title: "The MBIE register is not configured",
      detail:
        "MBIE_API_KEY is not set in this environment. No outbound request was made, and no cached or default key was substituted.",
      retriable: false,
      fix: "Set MBIE_API_KEY from the operator's existing Developer Portal subscription, then retry once. Until then this route fails closed.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mbieRegisterUnavailable: (detail: string, instance?: string) =>
    problem({
      status: 503,
      code: "mbie_register_unavailable",
      title: "The MBIE register did not answer",
      detail,
      retriable: true,
      retryAfterSeconds: 30,
      fix: "Retry after the indicated delay. No record was served, and nothing was invented to fill the gap.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mbieRecordCorrupt: (detail: string, instance?: string) =>
    problem({
      status: 503,
      code: "mbie_record_corrupt",
      title: "A stored record could not be served",
      detail,
      retriable: false,
      fix: "Fix the offending row. A record without its freshness or licence is not a valid derived record and is not silently repaired.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  invalidNzbn: (value: string, instance?: string) =>
    problem({
      status: 400,
      code: "invalid_nzbn",
      title: "That is not an NZBN",
      detail: `id=${JSON.stringify(value)} is not a 13-digit NZBN.`,
      retriable: false,
      field: "id",
      fix: "Pass the canonical 13-digit NZBN exactly as the register returns it, e.g. ?id=9429036975273.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  nzEntityNotIngested: (nzbn: string, instance?: string) =>
    problem({
      status: 404,
      code: "nz_entity_not_ingested",
      title: "No stored record for that NZBN",
      detail:
        `No stored version exists for NZBN ${nzbn}. That is not a statement that the entity is not on the MBIE register; ` +
        "it means this deployment has not ingested it.",
      retriable: false,
      field: "id",
      fix: "Check the NZBN, or wait for the scheduled pull to cover it. A purchase is not accepted before a record is known to exist.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  nzEntityStoreNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "nz_entity_store_not_configured",
      title: "The record store is not configured",
      detail:
        "This deployment has no SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY, so there is no versioned store to read. Apply apps/hosted/sql/nz_entity.sql and set the two bindings.",
      retriable: false,
      fix: "Configure the store by hand (the DDL is not a tracked migration), then retry. The route refuses before payment so no money is taken for a record it cannot serve.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  nzEntityStoreUnavailable: (detail: string, instance?: string) =>
    problem({
      status: 503,
      code: "nz_entity_store_unavailable",
      title: "The record store did not answer",
      detail,
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. An empty record is never substituted for a failed read, and nothing was charged.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  nzEntityRecordMissing: (instance?: string) =>
    problem({
      status: 503,
      code: "nz_entity_record_missing",
      title: "The record was not prepared for this request",
      detail:
        "The readiness step did not attach a record, so the paid handler has nothing to serve. This is a wiring fault, not an absent NZBN.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry once; if it repeats, the deployment's readiness middleware is misconfigured.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * The GLEIF name resolver. Each refusal names whether the caller can fix it (`not_found`,
   * `ambiguous`) or must retry (`upstream_unavailable`). Every one of them is answered before the
   * payment middleware, so a miss never costs money.
   */
  gleifNameRequired: (instance?: string) =>
    problem({
      status: 400,
      code: "gleif_name_required",
      title: "A company name is required",
      detail: "This route resolves a company name to an LEI; no `name` query parameter was sent.",
      retriable: false,
      field: "name",
      fix: "Call /v1/gleif/entity?name=<legal name>, e.g. ?name=Microsoft%20Corporation. A legal-form suffix improves the match.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  gleifInvalidName: (detail: string, instance?: string) =>
    problem({
      status: 400,
      code: "gleif_invalid_name",
      title: "That company name cannot be resolved",
      detail,
      retriable: false,
      field: "name",
      fix: "Send the company's legal name as text, at least two and at most 200 characters after trimming.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  gleifNotFound: (query: string, instance?: string) =>
    problem({
      status: 404,
      code: "not_found",
      title: "No GLEIF record matched this name",
      detail: `GLEIF's Global LEI Index returned no record for ${JSON.stringify(query)}. That is a statement about this index on this lookup, not that the entity does not exist.`,
      retriable: false,
      field: "name",
      fix: "Re-send the exact legal name, including its legal-form suffix as the register writes it. Nothing was charged.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  gleifAmbiguous: (query: string, instance?: string) =>
    problem({
      status: 409,
      code: "ambiguous",
      title: "This name does not resolve to exactly one entity",
      detail: `GLEIF's search for ${JSON.stringify(query)} matched several or no exact legal names. No entity was chosen; the candidates are in this response.`,
      retriable: false,
      field: "name",
      fix: "Choose one candidate's `legalName` and call again with it in full. This route never picks an entity silently and nothing was charged.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  gleifUpstreamUnavailable: (detail: string, instance?: string) =>
    problem({
      status: 503,
      code: "upstream_unavailable",
      title: "GLEIF did not answer inside the deadline",
      detail,
      retriable: true,
      retryAfterSeconds: 30,
      fix: "Retry after the indicated delay. No LEI was invented and nothing was charged; a cached answer may be available on the retry.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  gleifRecordMissing: (instance?: string) =>
    problem({
      status: 503,
      code: "gleif_record_missing",
      title: "The record was not prepared for this request",
      detail:
        "The pre-payment resolver did not attach a record, so the paid handler has nothing to serve. This is a wiring fault, not a failed lookup.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry once; if it repeats, the deployment's resolver middleware is misconfigured.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  storageNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "storage_not_configured",
      title: "Evidence bundle storage is not configured",
      detail:
        "This deployment has no SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY, so there is nowhere to read a bundle from. The bundle table and its migration exist in the repo; the deployment is what is missing.",
      retriable: false,
      fix: "Configure the two Supabase bindings and apply the evidence-bundles migration to your own project, then retry. Do not read this as an unknown id. (The migrations are not published in this repository.)",
      ...(instance !== undefined ? { instance } : {}),
    }),
  storageUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "storage_unavailable",
      title: "Evidence bundle storage did not answer",
      detail: "The bundle store rejected the read. The bundle may exist; this response cannot say.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. An empty bundle is never substituted for a failed read.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  invalidAddress: (instance?: string) =>
    problem({
      status: 400,
      code: "invalid_address",
      title: "That is not an EVM address",
      detail: "The path segment must be a 0x-prefixed, 40-hex-character EVM address.",
      retriable: false,
      field: "address",
      fix: "Pass the address you want observations for as 0x followed by 40 hex characters.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  payeeStorageNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "payee_storage_not_configured",
      title: "Payee observation storage is not configured",
      detail:
        "This deployment has no SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY, so there is nowhere to read observations from. Do not read this as an address with no observations.",
      retriable: false,
      fix: "Configure the two Supabase bindings and apply the payee-observations migration to your own project, then retry. (The migrations are not published in this repository.)",
      ...(instance !== undefined ? { instance } : {}),
    }),
  payeeStorageUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "payee_storage_unavailable",
      title: "Payee observation storage did not answer",
      detail: "The observation store rejected the read. This address may have observations; this response cannot say.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. An empty observation list is never substituted for a failed read.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  payeeStoreCorrupt: (instance?: string) =>
    problem({
      status: 503,
      code: "payee_store_corrupt",
      title: "A stored observation could not be read",
      detail:
        "At least one stored row is not a valid observation (unknown field or wrong value type). It was not dropped, because a missing row would look like a fact that was never observed.",
      retriable: false,
      fix: "Fix the offending row in payee_observations; the collector must write only the fields the classifier recognises.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  invalidSerial: (serial: string, instance?: string) =>
    problem({
      status: 400,
      code: "invalid_serial",
      title: "That is not a mandate serial",
      detail: `The path segment ${JSON.stringify(serial)} is not a serial this endpoint accepts.`,
      retriable: false,
      field: "serial",
      fix: "Pass either the short code from the pass face (vch- followed by exactly three alphanumerics, e.g. vch-7F3) or the full URL-safe serial (vch_ followed by 22-64 characters).",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateOrgUnitInvalid: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_org_unit_invalid",
      title: "That is not an org unit this tenant can use",
      detail: reason,
      retriable: false,
      field: "org_unit",
      fix: "Send a lowercase slash-separated path whose first segment is the mint tenant, e.g. paystage/engineering/platform; or omit the field — a mandate with no unit is the tenant root.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * The roll-up (#471) is a public read, so a bad unit is a client error and an unreadable store is a
   * 503. Neither is allowed to arrive as a zero total: a zero that means "not read" is the number this
   * endpoint exists to avoid.
   */
  rollupUnitRequired: (instance?: string) =>
    problem({
      status: 400,
      code: "rollup_unit_required",
      title: "The roll-up needs a unit",
      detail: "No `unit` query parameter was supplied, so there is no subtree to total.",
      retriable: false,
      field: "unit",
      fix: "Call /v1/public/rollup?unit=<tenant> (or <tenant>/<division>/...) with a path whose first segment is the tenant.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  rollupInvalidUnit: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "rollup_invalid_unit",
      title: "That is not an org unit path",
      detail: reason,
      retriable: false,
      field: "unit",
      fix: "Use lowercase slash-separated segments, 1-63 chars of a-z, 0-9 and '-' each, starting and ending alphanumeric, e.g. paystage/engineering/platform. The first segment is the tenant.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  rollupSourceUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "rollup_source_unavailable",
      title: "The roll-up source did not answer",
      detail:
        "The mandate or event store rejected the read. No total is returned, because zero is not a safe substitute for 'could not read'.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. Do not read this as an empty division.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  statementPeriodRequired: (instance?: string) =>
    problem({
      status: 400,
      code: "statement_period_required",
      title: "The statement needs a period",
      detail: "No `period` query parameter was supplied, so there is no month to total.",
      retriable: false,
      field: "period",
      fix: "Call /statement?period=YYYY-MM (e.g. /statement?period=2026-11).",
      ...(instance !== undefined ? { instance } : {}),
    }),
  statementInvalidPeriod: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "statement_invalid_period",
      title: "That is not a calendar month",
      detail: reason,
      retriable: false,
      field: "period",
      fix: "Use YYYY-MM with a two-digit month 01-12, e.g. 2026-11. The month is UTC.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  statementFormatInvalid: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "statement_invalid_format",
      title: "That is not a supported statement format",
      detail: reason,
      retriable: false,
      field: "format",
      fix: "Omit `format` for JSON, or send format=csv with party=buyer or party=seller.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  statementPartyInvalid: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "statement_invalid_party",
      title: "A CSV statement needs a party",
      detail: reason,
      retriable: false,
      field: "party",
      fix: "Send format=csv&party=buyer or format=csv&party=seller. A CSV is per party because the rows are per party.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  statementSourceUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "statement_source_unavailable",
      title: "The statement source did not answer",
      detail:
        "The settlement store rejected the read or the period could not be totalled. No statement is returned, because zeroes are not a safe substitute for 'could not read'.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. Do not read this as a month with no settlements.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateSourceUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_source_unavailable",
      title: "The mandate source did not answer",
      detail:
        "The configured mandate source rejected the read. The serial may exist; this response cannot say, and `unknown` is deliberately not substituted for a failed read.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. Do not read this as an unknown serial.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * The mint route (#455): one named refusal per way an envelope, a serial or a caller can fail.
   *
   * These are separate codes rather than one `mint_refused` because the fixes differ: an unsigned
   * envelope needs the issuer to sign it, an unknown kid needs the verifier's key set checked, a past
   * expiry needs a fresh mandate, and an unauthorised caller needs a token it does not have. A single
   * code would make every one of those look like the same problem.
   */
  mandateMintUnauthorized: (instance?: string) =>
    problem({
      status: 401,
      code: "mandate_mint_unauthorized",
      title: "Only the mandate issuer may mint",
      detail:
        "Minting writes a capability, so it is not a public write. This request carried no service token, or a token this deployment does not hold.",
      retriable: false,
      fix: "Send `Authorization: Bearer <MANDATE_MINT_TOKEN>` from the issuer backend that holds the token. A console session, a browser and an agent are all refused by design.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateMintNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_mint_not_configured",
      title: "Minting is not configured on this deployment",
      detail:
        "A mint needs a mandate store, a tenant binding, a service token and a published receipt key. At least one of those is missing here, so the route refuses everyone rather than minting a capability it cannot later read.",
      retriable: false,
      fix: "Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, MANDATE_TENANT_ID, MANDATE_MINT_TOKEN and RECEIPT_SIGNING_KEY_PKCS8 on the deployment, then retry once.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateMintStoreUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_mint_store_unavailable",
      title: "The mandate store did not answer",
      detail:
        "The row could not be written or read back. No mandate was minted by this request; retrying may succeed.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. Do not tell a principal their mandate exists until this call succeeds.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateEnvelopeRequired: (instance?: string) =>
    problem({
      status: 400,
      code: "mandate_envelope_required",
      title: "The body carries no signed envelope",
      detail: "The body must contain an `envelope` object: the signed mandate to record.",
      retriable: false,
      field: "envelope",
      fix: "Send `{\"envelope\": <the object @paystage/mandate.issue() returned>}`. The serial comes from that object; a body-level `serial` is ignored.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateMalformed: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_malformed",
      title: "The envelope is not a mandate this store can record",
      detail: reason,
      retriable: false,
      field: "envelope",
      fix: "Re-read the package's `verify` status table: the reason above names the field or statement that failed. Fix that before retrying; the same body fails the same way.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateUnsigned: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_unsigned",
      title: "The envelope carries no signature",
      detail: reason,
      retriable: false,
      field: "envelope",
      fix: "The envelope must be produced by `@paystage/mandate.issue()` with the issuer's signing key. An unsigned object records a claim; it does not prove a principal granted it.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateTampered: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_tampered",
      title: "The envelope's signature does not match its payload",
      detail: reason,
      retriable: false,
      field: "envelope",
      fix: "Record the exact object `issue()` returned. Any edit after signing — even to a display label — breaks the signature and is refused.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateUnknownKid: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_unknown_kid",
      title: "The envelope names a key this deployment does not publish",
      detail: reason,
      retriable: false,
      field: "envelope",
      fix: "Read the key set this deployment publishes at /.well-known/paystage-receipt-key.json and sign with the matching `kid`. An unverifiable mandate is not a valid one.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateExpired: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_expired",
      title: "The envelope's signed expiry is already past",
      detail: reason,
      retriable: false,
      field: "envelope",
      fix: "Ask the principal for a fresh mandate with an `expires_at` in the future, then mint that one. A past expiry is refused rather than stored as an `expired` row, because a mint is the moment a capability starts.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRevoked: (serial: string, instance?: string) =>
    problem({
      status: 409,
      code: "mandate_revoked",
      title: "This mandate has been revoked",
      detail: `Serial ${JSON.stringify(serial)} has a signed revocation statement, or a stored row already marked revoked. A revoked authority is not re-minted by this route.`,
      retriable: false,
      field: "envelope",
      fix: "Mint a new mandate with a new serial. Re-minting a revoked serial would make a revocation lose to a replayed envelope.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateAlreadyMinted: (serial: string, instance?: string) =>
    problem({
      status: 409,
      code: "mandate_already_minted",
      title: "This serial is already on record",
      detail: `Serial ${JSON.stringify(serial)} already has a row. The stored envelope is immutable, so a second mint would be an overwrite.`,
      retriable: false,
      field: "envelope",
      fix: "Read the existing record at GET /v1/mandate/:serial. If the mandate changed, issue a new one with a new serial rather than reusing this one.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateSerialNotMintable: (serial: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_serial_not_mintable",
      title: "The signed serial is not a mintable serial",
      detail:
        `The envelope's serial ${JSON.stringify(serial)} is not the full form (vch_ followed by 22-64 URL-safe characters). ` +
        "The vch-ABC short code on the pass face is three characters and is a display handle, not a capability — anyone could guess it.",
      retriable: false,
      field: "envelope",
      fix: "Issue the mandate with `generateSerial()` from @paystage/mandate. Serials are unguessable or they are not capabilities.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * The revoke route (#503): revocation is a signed statement plus a row update, not a deletion.
   *
   * Every refusal is named for the same reason the mint's are: a bad token, a malformed statement and
   * an unknown serial are three different fixes, and a caller that cannot tell them apart will retry
   * the wrong one.
   */
  mandateRevokeForbidden: (instance?: string) =>
    problem({
      status: 403,
      code: "mandate_revoke_forbidden",
      title: "Only the mandate service may revoke",
      detail:
        "Revocation ends an authority, so it is a service write rather than a public one. This request carried no service token, or a token this deployment does not hold.",
      retriable: false,
      fix: "Send `Authorization: Bearer <MANDATE_REVOKE_TOKEN>` (or the mint token when no separate revoke token is configured) from the issuer or manager backend.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRevokeNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_revoke_not_configured",
      title: "Revocation is not configured on this deployment",
      detail:
        "A revocation needs a mandate store, a service token and a published receipt key. At least one of those is missing here, so the route refuses everyone rather than accepting a statement it cannot verify.",
      retriable: false,
      fix: "Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, MANDATE_REVOKE_TOKEN (or MANDATE_MINT_TOKEN) and RECEIPT_SIGNING_KEY_PKCS8 on the deployment, then retry once.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRevocationMalformed: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_revocation_malformed",
      title: "The body is not a signed revocation statement",
      detail: reason,
      retriable: false,
      field: "revocation",
      fix: "Send the exact object `revoke()` from @paystage/mandate returned: `{ v, serial, revoked_at, [, reason], kid, signature }`. Do not wrap it and do not edit it after signing.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateNotFound: (serial: string, instance?: string) =>
    problem({
      status: 404,
      code: "mandate_not_found",
      title: "No mandate with that serial is stored here",
      detail: `Serial ${JSON.stringify(serial)} has no row, so there is nothing to revoke.`,
      retriable: false,
      field: "serial",
      fix: "Check the serial from the pass. A serial this deployment never minted cannot be revoked, and a typo must not silently become a no-op.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateAlreadyRevoked: (serial: string, revokedAt: string, instance?: string) =>
    problem({
      status: 409,
      code: "mandate_already_revoked",
      title: "This mandate is already revoked",
      detail: `Serial ${JSON.stringify(serial)} was revoked at ${revokedAt}. The first revocation is the one this record keeps.`,
      retriable: false,
      field: "serial",
      fix: "Treat this as success. Do not send a second statement expecting a new timestamp: the existing revocation stands.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRevokeStoreUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_revoke_store_unavailable",
      title: "The mandate store did not answer",
      detail:
        "The row could not be read or updated. This response cannot say whether the revocation was recorded, so retrying the same statement is safe: a second success or a 409 both mean it is in force.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay. Do not tell a manager the pass is revoked until this call succeeds.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRevocationRejected: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_revocation_rejected",
      title: "The revocation statement did not verify",
      detail: reason,
      retriable: false,
      field: "revocation",
      fix: "Sign the statement with the key named by its `kid` over the exact payload `revocationPayload()` returns, and make its `serial` match the path serial.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  screenNameRequired: (instance?: string) =>
    problem({
      status: 400,
      code: "screen_name_required",
      title: "A name to screen is required",
      detail: "The body has no non-empty string `name`, so there is nothing to screen against the sanctions index.",
      retriable: false,
      field: "name",
      fix: "Send `{ \"name\": \"<the name to screen>\" }` with at least one letter or digit.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  screenNameInvalid: (reason: string, instance?: string) =>
    problem({
      status: 400,
      code: "screen_name_invalid",
      title: "The name cannot be screened",
      detail: reason,
      retriable: false,
      field: "name",
      fix: "Send `name` as a non-empty string of at most 200 characters. The same input will fail the same way.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * #2054: `/v1/screen/entity` has a different request body from `/v1/screen`; it names its own
   * errors so a client can tell "no name to screen" from "a field in the entity query is wrong".
   */
  entityNameRequired: (instance?: string) =>
    problem({
      status: 400,
      code: "entity_name_required",
      title: "A name to screen is required",
      detail: "The body has no non-empty string `name`, so there is no entity to screen.",
      retriable: false,
      field: "name",
      fix: "Send `{ \"name\": \"<the entity name>\" }` with at least one letter or digit. `identifiers`, `jurisdiction` and `include` are optional.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  entityQueryInvalid: (reason: string, field: string, instance?: string) =>
    problem({
      status: 400,
      code: "entity_query_invalid",
      title: "The entity query is not valid",
      detail: reason,
      retriable: false,
      field,
      fix: "Send `name` (1–200 characters with a letter or digit), optional `identifiers` as `{type,value}` objects, optional `jurisdiction` of at most 64 characters, and `include` as a non-empty subset of `sanctions`, `dockets`, `offshore`. The same input will fail the same way.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  screenIndexUnavailable: (reason: string, instance?: string) =>
    problem({
      status: 503,
      code: "screen_index_unavailable",
      title: "The sanctions index is unavailable, so no verdict was given",
      detail: reason,
      retriable: true,
      retryAfterSeconds: 30,
      fix: "Retry after the indicated delay, or treat this as unscreened. Do not read this response as `no-match`: a failure to screen is not a clean name.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * The one-tap standing approval (#1179): an agent asks once, a person approves, and the spend
   * route settles against the same rolling cap the mandate evaluator checks. Each refusal names the
   * field or rule that failed, because a person or agent that cannot tell them apart retries the
   * wrong one.
   */
  mandateApprovalNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_approval_not_configured",
      title: "One-tap approval is not configured on this deployment",
      detail:
        "Approval needs a mandate store, a request store, a spend store, a tenant and a signing key. At least one of those is missing here, so the route refuses rather than issuing or recording a capability it cannot keep.",
      retriable: false,
      fix: "Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, MANDATE_TENANT_ID and RECEIPT_SIGNING_KEY_PKCS8, and apply sql/mandate_requests.sql and sql/mandate_spends.sql, then retry.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRequestInvalid: (detail: string, field: string, fix: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_request_invalid",
      title: "The mandate request is not valid",
      detail,
      retriable: false,
      field,
      fix,
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRequestNotFound: (id: string, instance?: string) =>
    problem({
      status: 404,
      code: "mandate_request_not_found",
      title: "No approval request with that id is stored here",
      detail: `Request ${JSON.stringify(id)} has no record, so there is nothing to approve, read or revoke.`,
      retriable: false,
      field: "id",
      fix: "Use the id from the approval_url the agent's POST /v1/mandate/request returned. A typo must not approve anything.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRequestExpired: (instance?: string) =>
    problem({
      status: 409,
      code: "mandate_request_expired",
      title: "This approval request has expired",
      detail: "The approval link is no longer valid, so no mandate was issued. A pending request fails closed rather than approving late.",
      retriable: false,
      fix: "Have the agent call POST /v1/mandate/request again to create a fresh approval link.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRequestNotPending: (status: string, instance?: string) =>
    problem({
      status: 409,
      code: "mandate_request_not_pending",
      title: "This approval request is no longer pending",
      detail: `The request is ${JSON.stringify(status)}, so it cannot be approved again.`,
      retriable: false,
      fix: "Read GET /v1/mandate/request/:id for its current status. If the agent still needs a permission, request a new one.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRequestNotApproved: (instance?: string) =>
    problem({
      status: 409,
      code: "mandate_request_not_approved",
      title: "There is no approved mandate to revoke",
      detail: "The request has not been approved, so no mandate serial exists to revoke.",
      retriable: false,
      fix: "Approve the request first (POST /v1/mandate/request/:id/approve); only an approved mandate can be revoked.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateCounterpartyDenied: (label: string, detail: string, instance?: string) =>
    problem({
      status: 409,
      code: "mandate_counterparty_denied",
      title: "This counterparty is on a deny list and cannot be approved",
      detail: `${label}. ${detail}`,
      retriable: false,
      field: "counterparty",
      fix: "Do not pay this address. Choose a counterparty that is not on the shipped drainer, sink or sanctions lists.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateRequestStoreUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_request_store_unavailable",
      title: "The approval request store did not answer",
      detail: "The request could not be read or written. This response cannot say whether anything was stored, so retrying the same id is safe.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateSpendInvalid: (detail: string, field: string, fix: string, instance?: string) =>
    problem({
      status: 400,
      code: "mandate_spend_invalid",
      title: "The purchase could not be read",
      detail,
      retriable: false,
      field,
      fix,
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateSpendStoreUnavailable: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_spend_store_unavailable",
      title: "The mandate spend ledger did not answer",
      detail: "The rolling cap could not be read or recorded, so the purchase was not settled. Zero spend is never substituted for an unreadable ledger.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry after the indicated delay.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateSpendNotFound: (serial: string, instance?: string) =>
    problem({
      status: 404,
      code: "mandate_spend_not_found",
      title: "No mandate with that serial is stored here",
      detail: `Serial ${JSON.stringify(serial)} has no row, so there is no mandate to charge a purchase against.`,
      retriable: false,
      field: "serial",
      fix: "Use the serial from GET /v1/mandate/request/:id once the request is approved. A revoked or unknown serial cannot settle a purchase.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateSpendRefused: (rule: string, reason: string, instance?: string) =>
    problem({
      status: 403,
      code: "mandate_spend_refused",
      title: "The mandate refuses this purchase",
      detail: reason,
      retriable: false,
      field: "amount",
      fix: `The rule that fired is ${rule}. Do not retry this purchase unchanged; request a wider mandate or a new one if the person agrees.`,
      ...(instance !== undefined ? { instance } : {}),
    }),
  mandateApprovalSigningFailed: (instance?: string) =>
    problem({
      status: 503,
      code: "mandate_approval_signing_failed",
      title: "The approval could not be signed",
      detail: "The signing key is configured but the mandate or revocation could not be signed, so no authority was issued or ended.",
      retriable: true,
      retryAfterSeconds: 5,
      fix: "Retry once. If it fails again, check RECEIPT_SIGNING_KEY_PKCS8 is a valid P-256 PKCS#8 key.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  faucetAlreadyFunded: (resetsAt: string, hours: number, instance?: string) =>
    problem({
      status: 429,
      code: "faucet_already_funded",
      title: "This address has already been funded today",
      detail: `The faucet drips once per address per 24 hours. This address resets at ${resetsAt}.`,
      retriable: true,
      retryAfterSeconds: Math.max(60, hours * 3600),
      fix: "Wait until resetsAt, or drip to a different address — one you control, not one you generate per call.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  /**
   * The property underwriting route. A missing store is answered before payment (a dataset that is not
   * there must never be sold); a bad body is answered after it, so an unpaid probe still gets a 402.
   */
  propertyStoreNotConfigured: (instance?: string) =>
    problem({
      status: 503,
      code: "property_store_not_configured",
      title: "The property dataset is not available on this deployment",
      detail:
        "No normalised property records are loaded here, so there is nothing to underwrite. This is not an answer that the property has no records.",
      retriable: false,
      fix: "Retry on a deployment with the property store loaded, or check /v1/capabilities for which data routes are live. Nothing was charged.",
      ...(instance !== undefined ? { instance } : {}),
    }),
  propertyInvalidBody: (instance?: string) =>
    problem({
      status: 400,
      code: "property_invalid_body",
      title: "The body is not JSON",
      detail: "This route reads a JSON object with at least one of address, parcel_id or owner.",
      retriable: false,
      field: "body",
      fix: 'Send `{"address":"123 Main St, Albany NY"}` (or parcel_id / owner) with content-type: application/json.',
      ...(instance !== undefined ? { instance } : {}),
    }),
  propertyInvalidQuery: (detail: string, instance?: string) =>
    problem({
      status: 400,
      code: "property_invalid_query",
      title: "That query cannot be looked up",
      detail,
      retriable: false,
      field: "address",
      fix: "Send at least one non-empty string: address, parcel_id or owner. An address with a street name works; a bare unit number does not.",
      ...(instance !== undefined ? { instance } : {}),
    }),
} as const;
