export interface Bindings {
  PAYSTAGE_PAYTO: string;
  PAYSTAGE_PRICE?: string;
  PAYSTAGE_NETWORK?: string;
  // Free tier: a real verdict for a caller with no payment and no account. Default on;
  // set FREE_TIER_ENABLED=false to require payment for every call.
  /** Which build produced a verdict receipt. Unset = receipts say "unknown". */
  PAYSTAGE_SERVICE_VERSION?: string;
  FREE_TIER_ENABLED?: string;
  /** `1`/`true` serves the intel402 routes free, capped per IP per day, labelled and logged (#intel402-free). */
  INTEL402_FREE_MODE?: string;
  FREE_TIER_DAILY_LIMIT?: string;
  /** Per-payer daily cap on the paid path. Generous by design: it stops a runaway agent, not a customer. */
  PAID_QUOTA_DAILY_LIMIT?: string;
  PAID_QUOTA_ENABLED?: string;
  /** `false` disables the batch-settlement accept; default on (one deposit, cumulative vouchers). */
  PAYSTAGE_BATCH_SETTLEMENT?: string;
  /** Optional receiver-authorizer address for batch-settlement channels; defaults to PAYSTAGE_PAYTO. */
  PAYSTAGE_CHANNEL_RECEIVER_AUTHORIZER?: string;
  FACILITATOR_URL?: string;
  CDP_API_KEY_ID?: string;
  CDP_API_KEY_SECRET?: string;
  /** Testnet faucet (#92). The key is a Wrangler secret; the address is derived from it, never stored. */
  FAUCET_SEPOLIA_KEY?: string;
  SEPOLIA_RPC_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /** The receipt key set a mandate envelope is verified against (#455). Unset = minting is refused. */
  RECEIPT_SIGNING_KEY_PKCS8?: string;
  RECEIPT_SIGNING_KEY_ID?: string;
  RECEIPT_SIGNING_KEYS_RETIRED?: string;
  /** The service token that may call POST /v1/mandate (#455). Unset = every mint is refused. */
  MANDATE_MINT_TOKEN?: string;
  /** The tenant a minted mandate row belongs to (#455). Deployment config, not a request field. */
  MANDATE_TENANT_ID?: string;
  /** Public base an approval card is linked at (#1179); unset defaults to https://vouchguard.app. */
  VOUCHGUARD_APPROVAL_BASE?: string;
  /**
   * #719: the HMAC key that derives a per-pass `authenticationToken` for Wallet's web-service calls.
   * Unset means the pass web service answers 503 rather than accepting an unverifiable token.
   */
  PASS_AUTH_SECRET?: string;
  /**
   * #1069: the Pass Type ID certificate and its password, base64 and plain text. Unset = pass
   * creation answers 503 `pass_creation_not_configured`; the rest of the Worker is unaffected.
   */
  APPLE_PASS_CERT_B64?: string;
  APPLE_PASS_CERT_PASSWORD?: string;
  /** Where Wallet registers an installed pass; written into `pass.json` beside the per-pass token. */
  PASS_WEB_SERVICE_URL?: string;
  /** The ops mail relay that accepts a `.pkpass` attachment. Unset = minting fails closed. */
  PASS_MAIL_URL?: string;
  PASS_MAIL_TOKEN?: string;
  /** Salt for the stored holder-address hash. Unset hashes without a salt, still never storing the address. */
  PASS_HOLDER_SALT?: string;
  /** MBIE Developer Portal subscription key. Unset = the data route fails closed. */
  MBIE_API_KEY?: string;
  /** The data product's release gate: only the exact string "true" opens the paid surface. */
  MBIE_PUBLISH_APPROVED?: string;
}

export interface Env {
  Bindings: Bindings;
}
