"use client";

/**
 * One sign-in path, used by both surfaces that need it (#174).
 *
 * `/console` signs in to scan approvals; the preference sync signs in to carry two settings between
 * devices. They must not drift apart, because a SIWE message that differs by a word between two flows is
 * how one of them quietly stops verifying. The server verifies once (`/api/siwe/verify`); this is the
 * only place the client builds the message.
 *
 * **Two wallets, one door (#1738).** A desktop browser with an extension has `window.ethereum`, and
 * that path is unchanged. iPhone Chrome has no injected wallet at all (Chrome on iOS is WebKit and
 * cannot run extensions), so when nothing is injected this file hands the sign-in to Reown AppKit's
 * One-Click Auth, which bundles connect and the SIWE signature into one WalletConnect deep link. The
 * AppKit module is imported only when it is needed, so a desktop visitor never downloads it.
 */

export const SIWE_CHAIN_ID = 8453;

export function buildSiweMessage(params: {
  domain: string;
  address: string;
  uri: string;
  nonce: string;
  issuedAt: string;
  statement: string;
}): string {
  const { domain, address, uri, nonce, issuedAt, statement } = params;
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    "",
    statement,
    "",
    `URI: ${uri}`,
    "Version: 1",
    `Chain ID: ${SIWE_CHAIN_ID}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join("\n");
}

/**
 * AppKit names the account as a CAIP-10 `did:pkh:eip155:8453:0x…` (or sometimes a bare address).
 * The SIWE message's address line is a plain 0x address, so it is unwrapped here rather than in each
 * caller: one place decides what "the address" means.
 */
export function plainAddress(value: string): string {
  const text = String(value ?? "").trim();
  const last = text.split(":").pop() ?? "";
  return last.startsWith("0x") ? last : text;
}

export interface SignInResult {
  address: string;
  message: string;
  signature: string;
}

/**
 * A named failure the caller can branch on without parsing prose. `code` is the server's error code (`no-pass`,
 * `nonce_already_used`, …) or a client-side one (`no-wallet`); `message` is the sentence to show when the server sent one.
 */
export class WalletSignInError extends Error {
  code: string;

  constructor(code: string, message?: string) {
    super(message && message.length > 0 ? message : code);
    this.name = "WalletSignInError";
    this.code = code;
  }
}

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export function injectedWallet(): Eip1193 | null {
  const eth = (globalThis as { ethereum?: Eip1193 }).ethereum;
  return eth ? eth : null;
}

/**
 * The mobile wallet configuration, read from this app's own `/api/siwe/config`.
 *
 * It is fetched, not embedded in the client bundle, because a client module must not read `process.env`
 * (`scripts/check-client-env.mjs`): the route resolves `REOWN_PROJECT_ID` on the server and answers it,
 * or an empty id when the deployment has none. `null` means no WalletConnect project is configured.
 */
export interface MobileWalletConfig {
  projectId: string;
  appName?: string;
  appDescription?: string;
  appIcon?: string;
  /** Where the signed-out session is cleared. The console uses `/api/siwe/logout`; VouchGuard its own sign-out. */
  logoutPath?: string;
}

export const MOBILE_WALLET_CONFIG_PATH = "/api/siwe/config";

let cachedConfig: MobileWalletConfig | null | undefined;

export async function loadMobileWalletConfig(fetchImpl: typeof fetch = fetch): Promise<MobileWalletConfig | null> {
  if (cachedConfig !== undefined) return cachedConfig;
  try {
    const response = await fetchImpl(MOBILE_WALLET_CONFIG_PATH, { credentials: "include", cache: "no-store" });
    if (!response.ok) {
      cachedConfig = null;
      return cachedConfig;
    }
    const body = (await response.json()) as Record<string, unknown>;
    const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
    const text = (name: string): string | undefined =>
      typeof body?.[name] === "string" && (body[name] as string).trim().length > 0
        ? (body[name] as string).trim()
        : undefined;
    cachedConfig = projectId
      ? {
          projectId,
          appName: text("appName"),
          appDescription: text("appDescription"),
          appIcon: text("appIcon"),
          logoutPath: text("logoutPath"),
        }
      : null;
  } catch {
    cachedConfig = null;
  }
  return cachedConfig;
}

/** Tests only: forget the fetched configuration so a fresh page starts clean. */
export function resetMobileWalletConfigForTests(): void {
  cachedConfig = undefined;
}

const NO_WALLET_SENTENCE =
  "No wallet was detected in this browser. Install or unlock one, or use the email link.";

/**
 * The sentence a visitor with no injected wallet sees. iPhone Chrome cannot run a wallet extension, so
 * when the mobile path is not configured the message points at the one thing that does work there.
 */
export function noWalletMessage(): string {
  return `${NO_WALLET_SENTENCE.slice(0, -1)} On iPhone Chrome, open this page inside your wallet's own browser, or use the email link.`;
}

/**
 * Connect, ask for a signature over a server-issued nonce, and exchange it for a session cookie.
 *
 * Throws with a sentence a person can act on — the caller renders it rather than swallowing it.
 */
export async function signInWithWallet(statement: string): Promise<SignInResult> {
  const eth = injectedWallet();
  if (eth) return signInWithInjectedWallet(eth, statement);
  const config = await loadMobileWalletConfig();
  if (!config) throw new WalletSignInError("no-wallet", noWalletMessage());
  // Loaded on demand: the AppKit + WalletConnect bundle is only fetched when an injected wallet is absent.
  // Literal specifier on purpose: a variable here is a module the bundler cannot see, so it would
  // ship missing. `appkit.js` is the only dynamic import in this file.
  const { signInWithAppKit } = await import("./appkit.js");
  return signInWithAppKit(config, statement);
}

/** The desktop path: the injected EIP-1193 provider, exactly as before #1738. */
export async function signInWithInjectedWallet(eth: Eip1193, statement: string): Promise<SignInResult> {
  const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
  const addr = accounts?.[0];
  if (!addr) throw new WalletSignInError("no-account", "The wallet returned no account. Nothing was signed in.");

  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x2105" }] });
  } catch {
    // Already on Base, or the wallet refused the switch. The message is still chain-scoped by its fields.
  }

  const nonceData = await fetchNonce();
  const message = buildSiweMessage({
    domain: (nonceData.domain as string) || window.location.host,
    address: addr,
    uri: window.location.origin,
    nonce: nonceData.nonce as string,
    issuedAt: new Date().toISOString(),
    statement,
  });

  const signature = (await eth.request({ method: "personal_sign", params: [message, addr] })) as string;
  const verified = await postVerify(message, signature);
  return { address: verified.address || addr, message, signature };
}

/* --------------------------------------------------------------- the shared HTTP steps ------------------------- */

async function fetchNonce(fetchImpl: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const nonceRes = await fetchImpl("/api/siwe/nonce", { method: "GET", credentials: "include" });
  const nonceData = await nonceRes.json();
  if (!nonceRes.ok) {
    throw new WalletSignInError(
      typeof nonceData?.error === "string" ? nonceData.error : `nonce-http-${nonceRes.status}`,
      typeof nonceData?.message === "string" ? nonceData.message : undefined,
    );
  }
  return nonceData as Record<string, unknown>;
}

async function postVerify(
  message: string,
  signature: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ address: string; status: number }> {
  const verifyRes = await fetchImpl("/api/siwe/verify", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, signature }),
  });
  const verifyData = await verifyRes.json().catch(() => ({}));
  if (!verifyRes.ok) {
    throw new WalletSignInError(
      typeof verifyData?.error === "string" ? verifyData.error : `verify-http-${verifyRes.status}`,
      typeof verifyData?.message === "string" ? verifyData.message : undefined,
    );
  }
  return { address: typeof verifyData.address === "string" ? verifyData.address : "", status: verifyRes.status };
}

/**
 * The adapter AppKit's SIWE client expects: text in, boolean out, over the same two endpoints.
 *
 * AppKit owns the message's prose on the one-click path (WalletConnect formats the CAIP-122 message
 * the wallet signs), so this does not build that message; it gives AppKit a nonce and the message
 * metadata, and answers `verifyMessage` with a boolean from `POST /api/siwe/verify` — the same server
 * that the injected path posts to. The session is kept in memory because the real cookie is httpOnly.
 */
export interface SiweConfigOptions {
  statement: string;
  domain?: string;
  uri?: string;
  logoutPath?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  onSignIn?: (session: { address: string; chainId: number }) => void;
  onSignOut?: () => void;
  onError?: (error: WalletSignInError) => void;
}

export interface SiweConfigLike {
  getNonce(address?: string): Promise<string>;
  getMessageParams(): Promise<{ domain: string; uri: string; chains: number[]; statement?: string }>;
  createMessage(args: {
    address: string;
    chainId: number;
    nonce: string;
    domain?: string;
    uri?: string;
    statement?: string;
    iat?: string;
  }): string;
  verifyMessage(args: { message: string; signature: string }): Promise<boolean>;
  getSession(): Promise<{ address: string; chainId: number } | null>;
  signOut(): Promise<boolean>;
}

export interface SiweConfigMethods extends SiweConfigLike {
  /** The exact message and signature the server accepted, for the result the caller renders. */
  lastVerified(): { message: string; signature: string } | null;
  /** The last verify failure, so a caller can show `no-pass` instead of a generic dismissal. */
  lastError(): WalletSignInError | null;
}

export function buildSiweConfigMethods(options: SiweConfigOptions): SiweConfigMethods {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const domain = options.domain ?? (typeof window !== "undefined" ? window.location.host : "");
  const uri = options.uri ?? (typeof window !== "undefined" ? window.location.origin : "");
  const logoutPath = options.logoutPath ?? "/api/siwe/logout";
  let session: { address: string; chainId: number } | null = null;
  let verified: { message: string; signature: string } | null = null;
  let lastError: WalletSignInError | null = null;

  return {
    async getNonce() {
      const data = await fetchNonce(fetchImpl);
      return String(data.nonce ?? "");
    },
    async getMessageParams() {
      return { domain, uri, chains: [SIWE_CHAIN_ID], statement: options.statement };
    },
    createMessage(args) {
      return buildSiweMessage({
        domain: args.domain || domain,
        address: plainAddress(args.address),
        uri: args.uri || uri,
        nonce: args.nonce,
        issuedAt: args.iat || now().toISOString(),
        statement: args.statement || options.statement,
      });
    },
    async verifyMessage({ message, signature }) {
      lastError = null;
      try {
        const result = await postVerify(message, signature, fetchImpl);
        verified = { message, signature };
        session = { address: result.address.toLowerCase(), chainId: SIWE_CHAIN_ID };
        options.onSignIn?.(session);
        return true;
      } catch (error) {
        lastError =
          error instanceof WalletSignInError
            ? error
            : new WalletSignInError("verify-failed", error instanceof Error ? error.message : undefined);
        options.onError?.(lastError);
        return false;
      }
    },
    async getSession() {
      return session;
    },
    async signOut() {
      session = null;
      verified = null;
      options.onSignOut?.();
      try {
        await fetchImpl(logoutPath, { method: "POST", credentials: "include" });
      } catch {
        // A network failure must not leave AppKit thinking the user is still signed in.
      }
      return true;
    },
    lastVerified() {
      return verified;
    },
    lastError() {
      return lastError;
    },
  };
}
