/**
 * Single source of truth for the machine-readable surface: `/llms.txt`,
 * `/llms-full.txt` and `/.well-known/paystage.json` all render from this object,
 * so they cannot disagree with each other.
 *
 * Versions are imported from the workspace packages rather than typed here; a
 * vitest case in `tests/agent-manifest.test.ts` fails if they drift from
 * `package.json`.
 */
import mcpPkg from "../../../../packages/mcp/package.json";
import receiptVerifyPkg from "../../../../packages/receipt-verify/package.json";
import mandatePkg from "../../../../packages/mandate/package.json";
import channelPkg from "../../../../packages/channel/package.json";
import passPkg from "../../../../packages/pass/package.json";
import paymentPolicyPkg from "../../../../packages/payment-policy/package.json";
import sessionKeyPkg from "../../../../packages/session-key/package.json";
import agentkitProviderPkg from "../../../../packages/agentkit-provider/package.json";
import authWatchPkg from "../../../../packages/auth-watch/package.json";
import policyPkg from "../../../../packages/policy/package.json";
import preflightPkg from "../../../../packages/preflight/package.json";
import tradePreflightPkg from "../../../../packages/trade-preflight/package.json";
import velocityPkg from "../../../../packages/velocity/package.json";
// The four that were missing: the manifest is the surface built for agents, and it could not name the guard.
import x402GuardPkg from "../../../../packages/x402-guard/package.json";
import x402GuardedClientPkg from "../../../../packages/x402-guarded-client/package.json";
import xEvmPkg from "../../../../packages/x-evm/package.json";
import skillPkg from "../../../../packages/skill/package.json";
import aiSdkPkg from "../../../../packages/ai-sdk/package.json";
import n8nPkg from "../../../../packages/n8n/package.json";
import elizaPluginPkg from "../../../../packages/eliza-plugin/package.json";
import askPkg from "../../../../packages/ask/package.json";
import intel402ApprovedPayees from "../../../../data/payees/intel402-approved.json";

export const PACKAGE_VERSIONS: Record<string, string> = {
  "@paystage/mcp": mcpPkg.version,
  "@paystage/policy": policyPkg.version,
  "@paystage/preflight": preflightPkg.version,
  "@paystage/auth-watch": authWatchPkg.version,
  "@paystage/trade-preflight": tradePreflightPkg.version,
  "@paystage/velocity": velocityPkg.version,
  "@paystage/x402-guard": x402GuardPkg.version,
  "@paystage/x402-guarded-client": x402GuardedClientPkg.version,
  "@paystage/x-evm": xEvmPkg.version,
  "@paystage/skill": skillPkg.version,
  "@paystage/ai-sdk": aiSdkPkg.version,
  "@paystage/n8n": n8nPkg.version,
  "@paystage/eliza-plugin": elizaPluginPkg.version,
  "@paystage/receipt-verify": receiptVerifyPkg.version,
  "@paystage/channel": channelPkg.version,
  "@paystage/mandate": mandatePkg.version,
  "@paystage/pass": passPkg.version,
  "@paystage/payment-policy": paymentPolicyPkg.version,
  "@paystage/session-key": sessionKeyPkg.version,
  "@paystage/agentkit-provider": agentkitProviderPkg.version,
  "@paystage/ask": askPkg.version,
};

/**
 * The MCP umbrella's direct dependencies, read from the package that declares them.
 *
 * The manifest used to say `runtime_dependencies: ["zod", "@modelcontextprotocol/server"]` — two names
 * that looked like "two dependencies" while `packages/mcp/package.json` declared seven. A reader
 * deciding whether to install a safety tool was given the smaller number by accident. The list and the
 * counts are derived so they cannot be retyped wrong; a console test asserts the statement against the
 * manifest.
 */
const MCP_DIRECT_DEPENDENCIES = Object.keys(mcpPkg.dependencies ?? {});
const MCP_DEPENDENCIES_NOT_OURS = MCP_DIRECT_DEPENDENCIES.filter((name) => !name.startsWith("@paystage/"));

/**
 * The X account is a dormant, asserted profile (#1958).
 *
 * Measured 2026-12-24 (R814): handle @paystage_xyz, bio "paystage | agent payments",
 * location x402, 11 followers, following 184, 12 posts, joined Mar 2025. The last post
 * is 2026-11-18 and links the mcp.so listing; the other captured posts are three 2025
 * seeds and one earlier Nov-2026 listing link. Nothing was posted after 2026-11-18.
 * Dave asserts the account is ours; no API checked it (r.jina.ai returns an X login
 * wall and Wayback has no snapshot). Never describe it as active; keep the ownership caveat.
 */
export const X_ACCOUNT = {
  handle: "@paystage_xyz",
  name: "paystage | agent payments",
  bio: "paystage | agent payments",
  location: "x402",
  joined: "Mar 2025",
  followers: 11,
  following: 184,
  posts: 12,
  lastPost: {
    date: "2026-11-18",
    text: "PayStage https://mcp.so/servers/paystage-6d8a8f",
    url: "https://mcp.so/servers/paystage-6d8a8f",
    summary: "mcp.so listing",
  },
  postsSummary: "three 2025 seeds and two Nov-2026 mcp.so listing links; nothing after 2026-11-18",
  ownership: "asserted by Dave, not API-verified",
  active: false,
} as const;

export type SocialLink = {
  label: string;
  handle: string;
  url: string;
  bio?: string;
  lastPost?: { date: string; url: string; text: string; summary: string };
  ownership?: string;
  active?: boolean;
  profile?: { joined: string; followers: number; following: number; posts: number };
  postsSummary?: string;
};

/**
 * Places a human can follow the project. One array, because the footer, `/llms.txt`
 * and the manifest must not disagree about where we live. The X entry carries its
 * measured bio, last post and ownership caveat; no social entry says it was verified.
 */
export const SOCIALS: SocialLink[] = [
  {
    label: "X",
    handle: X_ACCOUNT.handle,
    url: "https://x.com/paystage_xyz",
    bio: X_ACCOUNT.bio,
    lastPost: X_ACCOUNT.lastPost,
    ownership: X_ACCOUNT.ownership,
    active: X_ACCOUNT.active,
    profile: {
      joined: X_ACCOUNT.joined,
      followers: X_ACCOUNT.followers,
      following: X_ACCOUNT.following,
      posts: X_ACCOUNT.posts,
    },
    postsSummary: X_ACCOUNT.postsSummary,
  },
  { label: "GitHub", handle: "base-buzz/paystage", url: "https://github.com/base-buzz/paystage" },
];

export type ToolEntry = {
  name: string;
  package: string;
  summary: string;
  decisions: string[];
  input: string;
  output: string;
  network: string;
};

const VERDICTS_PAY = ["pay", "review", "do_not_pay"];
const VERDICTS_TRADE = ["allow", "review", "do_not_trade"];

export const TOOLS: ToolEntry[] = [
  {
    name: "evaluate_mcp_payment",
    package: "@paystage/mcp",
    summary:
      "Evaluates a proposed x402 payment against a local policy file before it is signed",
    decisions: VERDICTS_PAY,
    input: "payment requirements (scheme, network, asset, amount, payTo) + policy_path",
    output: "decision, reasons[], matched rule, evaluated amount",
    network: "none",
  },
  {
    name: "list_outstanding_auths",
    package: "@paystage/auth-watch",
    summary:
      "Lists outstanding ERC-20, Permit2 and EIP-3009 authorisations for an owner",
    decisions: [],
    input: "owner address, token/asset scope, optional rpc_url",
    output: "authorisations[] with allowance, nonce and expiry",
    network: "JSON-RPC eth_call (PAYSTAGE_RPC_URL or Base/Sepolia public RPC)",
  },
  {
    name: "evaluate_outstanding_auths",
    package: "@paystage/auth-watch",
    summary:
      "Flags outstanding authorisations that need attention before the next payment",
    decisions: ["ok", "attention", "revoke_recommended"],
    input: "owner address, optional rpc_url",
    output: "findings[] with severity and the allowance that caused it",
    network: "JSON-RPC eth_call (PAYSTAGE_RPC_URL or Base/Sepolia public RPC)",
  },
  {
    name: "evaluate_hip3_trade",
    package: "@paystage/trade-preflight",
    summary:
      "Evaluates a proposed HIP-3 / trade.xyz order against a local TradePolicy; places no orders",
    decisions: VERDICTS_TRADE,
    input: "order (market, side, size, leverage) + TradePolicy, optional market snapshot",
    output: "decision, reasons[]",
    network:
      "read-only POST to https://api.hyperliquid.xyz/info only when no snapshot is supplied",
  },
  {
    name: "evaluate_velocity",
    package: "@paystage/velocity",
    summary: "Rolling rate and spend checks: bursts, spikes and unusual cadence",
    decisions: VERDICTS_PAY,
    input: "proposed payment + spend history (window, count, total)",
    output: "decision, reasons[], window totals",
    network: "none",
  },
  /**
   * The five that were missing.
   *
   * `TOOL_NAMES` in the MCP server lists ten; this manifest listed five, and every agent-facing surface renders from it — so
   * `llms.txt`, `/.well-known/paystage.json` and `llms-full.txt` were all advertising half the product to the only reader
   * that cannot see the rest of the site. A conformance check that compares the manifest to itself cannot catch that, which
   * is why the entry names and the server's list are now cross-checked by a test.
   */
  {
    name: "verify_receipt",
    package: "@paystage/mcp",
    summary: "Verifies a signed evaluation receipt offline against the published key",
    decisions: [],
    input: "receipt JSON (or path), optional key id",
    output: "valid / invalid / unsigned / unverifiable, with the reason",
    network: "none — signature check happens locally",
  },
  {
    name: "decode_payment_required",
    package: "@paystage/mcp",
    summary: "Decodes a 402 Payment-Required header into its terms, without evaluating them",
    decisions: [],
    input: "the raw 402 header, base64 or JSON",
    output: "scheme, network, asset, amount, payTo, timeout",
    network: "none",
  },
  {
    name: "validate_policy",
    package: "@paystage/mcp",
    summary: "Checks a policy document on its own, before it is used to judge a payment",
    decisions: [],
    input: "policy JSON (or path)",
    output: "valid, or the field and the reason it is wrong",
    network: "none",
  },
  {
    name: "evaluate_batch",
    package: "@paystage/mcp",
    summary: "Evaluates several proposed payments in one call, each with its own verdict",
    decisions: VERDICTS_PAY,
    input: "payments[] + policy (or policy_path)",
    output: "per-payment decision and reasons[], plus a summary",
    network: "none",
  },
  {
    name: "request_testnet_funds",
    package: "@paystage/mcp",
    summary: "Requests testnet USDC for an address so an agent can try the paid path",
    decisions: [],
    input: "address on Base Sepolia, optional amount",
    output: "drip confirmed or the reason it was refused, with the reset time",
    network: "Base Sepolia (eip155:84532)",
  },
];

export const PAYSTAGE_MANIFEST = {
  name: "PayStage",
  description:
    "A read-only payment-safety layer for AI agents: local-policy preflight that returns pay, review or do_not_pay with the rule that fired.",
  // An agent answering a Chinese request for "x402 支付安全" needs a description it can match, in the language it
  // searched in. The English field is the canonical one; this one exists so the discovery surfaces do not answer
  // only in English.
  description_zh:
    "面向 AI 智能体的只读 x402 支付安全层：按本地策略在签名前预检，返回 pay、review 或 do_not_pay，并给出触发的那条规则。只读、不持私钥、不签名、不移动资金。",
  keywords_zh: [
    "x402",
    "支付安全",
    "支付前校验",
    "智能体支付",
    "agent 支付拦截",
    "盗币地址检查",
    "钱包授权检查",
    "消费限额",
    "MCP 工具",
    "USDC",
  ],
  version: PACKAGE_VERSIONS["@paystage/mcp"],
  license: "MIT",
  /**
   * The sibling brand. The engine and the SME site are one product with two marks, so an agent that finds either must be
   * able to reach the other without a human telling it they belong together (#468).
   */
  related: [
    {
      name: "VouchGuard",
      homepage: "https://vouchguard.app",
      llms_txt: "https://vouchguard.app/llms.txt",
      role: "reference instance",
    },
  ],
  homepage: "https://paystage.xyz",
  repository: "https://github.com/base-buzz/paystage",
  socials: SOCIALS,
  holds_keys: false,
  signs_transactions: false,
  telemetry: false,
  shell: false,
  eval: false,
  runtime_dependencies: MCP_DIRECT_DEPENDENCIES,
  runtime_dependencies_statement: `${MCP_DIRECT_DEPENDENCIES.length} direct, ${MCP_DEPENDENCIES_NOT_OURS.length} not ours`,
  environment_variables: ["PAYSTAGE_POLICY_PATH", "PAYSTAGE_RPC_URL"],
  packages: Object.keys(PACKAGE_VERSIONS),
  package_versions: PACKAGE_VERSIONS,
  tools: TOOLS,
  networks: {
    mainnet: "eip155:8453",
    sepolia: "eip155:84532",
  },
  /**
   * The merchant-facing allowlist an agent reads before it needs to spend (#667).
   *
   * A VouchGuard pass carries a per-purchase cap and a payee list; this is the list the
   * data endpoints publish so an agent can see the merchant and its caps *before* a call.
   * One shared JSON file feeds this manifest and VouchGuard's own descriptor.
   */
  approved_payees: intel402ApprovedPayees,
  hosted_api: {
    mainnet: "https://api.paystage.xyz",
    sepolia: "https://sepolia.api.paystage.xyz",
    price_usdc_per_call: "0.002",
    /**
     * The paid-only alias (#150). It exists so a directory or crawler that indexes only endpoints which answer a challenge can
     * see us — the canonical path may answer 200 from the free tier, and an indexer that requires a 402 would skip it. Agents
     * should use the canonical path; this one is for the crawlers.
     */
    paid_only_alias: "/v1/paid/evaluate_mcp_payment",
  },
  reliability: {
    slo_doc: "https://github.com/base-buzz/paystage/blob/main/apps/hosted/SLO.md",
    timing_header: "Server-Timing: app;dur=<ms> on every response",
    measure: "node apps/hosted/scripts/latency.mjs --n 50",
    fail_closed: true,
    idempotent: ["POST /v1/evaluate_mcp_payment", "POST /v1/evaluate_outstanding_auths"],
    measured_2026_11_09: {
      unpaid_402_server_ms: { p50: 0, p95: 0 },
      unpaid_402_wall_ms: { p50: 18, p95: 101 },
      paid_evaluation: "not measured — needs a funded wallet",
    },
  },
  receipts: {
    endpoint: "POST /v1/evaluate_mcp_payment returns a `receipt` field",
    key_endpoint: "https://api.paystage.xyz/v1/public/receipt-key.json",
    format_version: 1,
    alg: "ECDSA-P256-SHA256",
    binding: "request_sha256 + policy_sha256 over canonical JSON; verdict included",
    signing: "optional — check the key endpoint; receipts say signed:false when unsigned",
    docs: "https://github.com/base-buzz/paystage/blob/main/apps/hosted/RECEIPTS.md",
  },
  access: [
    { kind: "filesystem.read", detail: "one policy JSON file (policy_path / PAYSTAGE_POLICY_PATH)" },
    { kind: "network", detail: "JSON-RPC reads to Base or a configured RPC; read-only Hyperliquid info query" },
    { kind: "stdio", detail: "MCP JSON-RPC over stdin/stdout with the launching agent" },
    { kind: "filesystem.write", detail: "none" },
    { kind: "secrets", detail: "none read by PayStage; no key custody" },
  ],
  verify: [
    "npx -y -p @paystage/mcp paystage-mcp",
    "npm audit signatures",
    "node apps/hosted/scripts/conformance.mjs",
    "npx -y -p @paystage/mcp paystage-verify <receipt.json>",
    "https://github.com/base-buzz/paystage/blob/main/SECURITY.md",
  ],
  machine_surfaces: {
    llms: "/llms.txt",
    llms_full: "/llms-full.txt",
    manifest: "/.well-known/paystage.json",
    mcp_registry: "io.github.base-buzz/x402-payment-safety",
    chatgpt_mcp:
      "https://api.paystage.xyz/mcp/chatgpt — curated read-only payment tools (gate, decode, verify) on the free tier; the ten-tool /mcp keeps the testnet writer and trade preflight",
    cadence: "/v1/public/cadence.json",
    // Routes that existed and were served but appeared in no agent-facing document (#140). An endpoint an agent cannot
    // find is an endpoint that does not exist for it.
    gleif_entity:
      "GET /v1/gleif/entity?name=<legal name> — one GLEIF Global LEI Index record ($0.05 per resolved entity); 404 not_found, 409 ambiguous with candidates and 503 upstream_unavailable answer before payment",
    property_underwrite:
      "POST /v1/property/underwrite — one cross-county collateral answer from OH parcels, NY assessment rolls, Cook assessor values, EBRP tax roll and NYC 311 normalised onto one schema: assessment trajectory, 311 distress index and owner litigation flags with provenance; $0.05 per call, 25 calls/day free; 503 property_store_not_configured before payment when no store is loaded",
    openapi: "/openapi.json",
    screen:
      "POST /v1/screen — screen a name against the committed OFAC SDN, EU Consolidated and UK Sanctions index; a hit carries the list, list version, source URL and SHA-256, index build timestamp and record id, a clean name carries the versions checked, and 503 screen_index_unavailable is not a no-match",
    screen_entity:
      "POST /v1/screen/entity — entity screen taking name, optional identifiers, jurisdiction and include; exact identifier matches are separate from name matches with confidence, every field has a source and date, no numeric risk score is emitted, UN is listed as not checked (terms restrict redistribution), and active_dockets.count is null (declared gap: no CC0-licensed docket index)",
    health: "/health",
    status: "/v1/public/status",
    chain: "/v1/public/chain.json",
    deny_list:
      "GET /v1/deny-list — free, no key: every deny-list address with its list, source, retrievedAt and lastChangedAt, generatedAt and the stated rate limit; the /lists page shows the same rows",

    intel402_ask:
      "POST /v1/intel402/ask — free, keyed natural-language answer about one x402 seller or endpoint from the measured snapshot (price, endpoints, 402 challenge, payee, liveness dates, networks/Stellar/MPP) with citations and dates; requires Authorization: Bearer psk_…, usage per key, never invents a seller or price",
    guard_verdict: "POST /v1/guard-verdict — turn a preflight verdict into a receipt-shaped response",
    evidence_bundle: "GET /runs/:id — the events.jsonl, proof, receipt and summary.md for one decision",
    payee_categories:
      "GET /wallets/:address — stored observations about one payee with source and read date; no score or combined verdict",
    intel402_wallet:
      "POST /v1/intel402/wallet?address=<0x…> — $0.02 paid read of the stored payee categories for one EVM address at a pinned Base blockNumber, with per-source provenance, snapshot date and unknown sources (never false); no score or combined verdict",
    statement:
      "GET /statement?period=YYYY-MM — settled payments for one month in integer cents, with call count, first/last settlement, per-buyer and per-seller CSV, and the rounding residual posted to rounding:period",
    mandate:
      "GET /v1/mandate/:serial — status, scope, principal and seller verdict for one Vouch mandate serial; unknown serials answer 200 with status unknown",
    mandate_approval:
      "POST /v1/mandate/request — ask a person to approve a standing mandate from counterparty, amount and purpose; GET /v1/mandate/request/:id reads the card and seller board row, POST /v1/mandate/request/:id/approve signs it in one tap, POST /v1/mandate/request/:id/revoke ends it immediately; POST /v1/mandate/:serial/spend settles an identical purchase without a prompt until the rolling cap refuses it",
    pass_web_service:
      "POST /v1/passes/register and DELETE /v1/passes/register — Apple Wallet device registration for a pass serial; GET /v1/passes/:passTypeId/:serial serves the signed pass (204 when unchanged) and GET /v1/passes lists changed serials. Authenticated per pass with Authorization: ApplePass <token>.",
  },
  not_advice: true,
} as const;

export type PaystageManifest = typeof PAYSTAGE_MANIFEST;
