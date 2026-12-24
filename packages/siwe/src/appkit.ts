"use client";

/**
 * The mobile wallet path (#1738): Reown AppKit's WalletConnect One-Click Auth.
 *
 * iPhone Chrome is WebKit and cannot run a wallet extension, so there is no `window.ethereum` and a
 * two-step flow (connect, then sign) loses the tab while the person switches to their wallet app.
 * WalletConnect's One-Click Auth bundles both into a single deep link: the wallet receives a
 * CAIP-122 message and answers with a signed CACAO in one round trip.
 *
 * What this file is and is not:
 *   - it does **not** reimplement SIWE. AppKit owns the message text (WalletConnect formats it), and
 *     the backend is still the app's own `GET /api/siwe/nonce` + `POST /api/siwe/verify` through the
 *     callbacks `buildSiweConfigMethods` returns in `./client.ts` — the thin adapter where AppKit
 *     expects text and a boolean;
 *   - it is loaded lazily, from `signInWithWallet`, only when no injected wallet exists, so a desktop
 *     visitor downloads none of it;
 *   - it uses AppKit's own universal (WalletConnect) adapter instead of a wagmi adapter: the modal,
 *     the wallet list and the one-click handshake are AppKit's, and nothing here needs React hooks or
 *     a wagmi config.
 */

import { BaseNetwork } from "./appkit-network.js";
import type { MobileWalletConfig, SignInResult, SiweConfigMethods } from "./client.js";
import { WalletSignInError, buildSiweConfigMethods, plainAddress } from "./client.js";

type AppKitInstance = {
  open(options?: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
  getAccount(): { address?: string; caipAddress?: string; isConnected?: boolean } | undefined;
  subscribeState(callback: (state: { open: boolean }) => void): () => void;
};

interface Pending {
  resolve: (result: SignInResult) => void;
  reject: (error: unknown) => void;
}

const DEFAULT_STATEMENT = "Sign in with Ethereum.";

let instance: AppKitInstance | null = null;
let configuredFor: string | null = null;
let methods: SiweConfigMethods | null = null;
let pending: Pending | null = null;

/**
 * The seam tests use: the real factory below loads AppKit (which needs a DOM); a test supplies an
 * instance with the same four methods, so the orchestration — resolve on verify, dismissal, busy,
 * cleanup — is proven without a browser. The SIWE methods are always the real ones, built here, so a
 * test drives the same adapter a phone would (stubbing `fetch` for the two endpoints).
 */
type AppKitFactory = () => Promise<AppKitInstance>;
let factoryForTests: AppKitFactory | null = null;

export function setAppKitFactoryForTests(factory: AppKitFactory | null): void {
  factoryForTests = factory;
}

/** The one adapter both paths use: the same callbacks the injected path's endpoints serve. */
function methodsFor(config: MobileWalletConfig, statement: string): SiweConfigMethods {
  return buildSiweConfigMethods({
    statement,
    ...(config.logoutPath ? { logoutPath: config.logoutPath } : {}),
    onSignIn: (session) => settle((current) => current.resolve({ address: session.address, message: "", signature: "" })),
    onError: (error) => settle((current) => current.reject(error)),
  });
}

function settle(settleWith: (current: Pending) => void): void {
  const current = pending;
  if (!current) return;
  pending = null;
  settleWith(current);
}

/**
 * Create (or reuse) the AppKit instance for this origin. AppKit keeps global controller state, so a
 * second `createAppKit` on the same page would corrupt the first; one instance per origin is the rule.
 */
async function ensureAppKit(config: MobileWalletConfig): Promise<AppKitInstance> {
  const key = `${config.projectId}|${typeof window === "undefined" ? "" : window.location.origin}`;
  if (instance && configuredFor === key) return instance;

  const [{ createAppKit }, { createSIWEConfig }] = await Promise.all([
    import("@reown/appkit"),
    import("@reown/appkit-siwe"),
  ]);

  // `signInWithAppKit` builds the methods before calling this; a direct call (tests, a future caller) gets the default statement.
  const siweMethods = methods ?? methodsFor(config, DEFAULT_STATEMENT);
  methods = siweMethods;

  const origin = window.location.origin;
  instance = createAppKit({
    networks: [BaseNetwork] as never,
    projectId: config.projectId,
    metadata: {
      name: config.appName ?? "PayStage",
      description: config.appDescription ?? "Sign in with your wallet.",
      url: origin,
      icons: config.appIcon ? [config.appIcon] : [],
    },
    /**
     * The SIWX adapter is what turns the wallet's CACAO into a call to our `verifyMessage`.
     * `siweConfig` is only read when an EVM chain adapter is supplied; with no adapter AppKit uses
     * its own universal one, so the config is mapped here directly.
     */
    siwx: createSIWEConfig(siweMethods).mapToSIWX(),
    features: { analytics: false, email: false, socials: false },
    themeMode: "light",
  }) as unknown as AppKitInstance;
  configuredFor = key;
  return instance;
}

/**
 * Sign in through the AppKit modal.
 *
 * The flow AppKit runs with a SIWX adapter and a WalletConnect wallet:
 *   1. `getNonce` → our `/api/siwe/nonce` (the server seals its challenge into an httpOnly cookie);
 *   2. One-Click Auth asks the wallet for the CAIP-122 message and its signature in one handshake;
 *   3. the CACAO is mapped to a session and `verifyMessage({message, signature})` posts it to
 *      `/api/siwe/verify`, which is where the session cookie is actually issued.
 *
 * Resolves on the server-accepted signature and rejects with a `WalletSignInError` the caller can
 * render (`no-pass`, `dismissed`, `timeout`, …).
 */
export async function signInWithAppKit(config: MobileWalletConfig, statement: string): Promise<SignInResult> {
  if (pending) throw new WalletSignInError("busy", "A wallet sign-in is already waiting. Finish it or close it first.");

  const outcome = new Promise<SignInResult>((resolve, reject) => {
    pending = { resolve, reject };
  });

  let appkit: AppKitInstance;
  try {
    methods = methodsFor(config, statement);
    appkit = factoryForTests ? await factoryForTests() : await ensureAppKit(config);
  } catch (error) {
    // The wallet bundle failed to load (offline, blocked chunk): nothing was signed, and the caller
    // must get the reason rather than a promise that never settles.
    pending = null;
    throw error instanceof WalletSignInError
      ? error
      : new WalletSignInError("wallet-unavailable", error instanceof Error ? error.message : undefined);
  }

  const timer = setTimeout(() => {
    settle((current) =>
      current.reject(new WalletSignInError("timeout", "The wallet did not answer in time. Nothing was signed in.")),
    );
  }, 5 * 60 * 1000);
  // In Node (tests, SSR) an unref'd timer must not keep the process alive; browsers have no unref.
  (timer as unknown as { unref?: () => void }).unref?.();

  let opened = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const unsubscribe = appkit.subscribeState((state) => {
    if (state.open) {
      opened = true;
      return;
    }
    /**
     * A closed modal with nothing signed is a dismissal, not a success. It is not rejected at once:
     * AppKit also closes the modal itself at the end of a *successful* flow, and a rejection racing
     * the verify that is already in flight would tell the person nothing happened while the session
     * cookie was being set. A short grace lets the verify win; only an idle close is a dismissal.
     */
    if (opened) {
      const grace = setTimeout(() => {
        settle((current) =>
          current.reject(
            new WalletSignInError("dismissed", "The wallet window was closed before the signature finished. Nothing was signed in."),
          ),
        );
      }, 1500);
      timers.push(grace);
    }
  });

  let signedIn = false;
  try {
    await appkit.open({ view: "Connect" });
    const result = await outcome;
    signedIn = true;
    // AppKit finalises the connection after the SIWE verify; when it has, its account is the same fact from its side.
    const account = appkit.getAccount();
    return account?.address ? { ...result, address: plainAddress(account.caipAddress ?? account.address) } : result;
  } finally {
    clearTimeout(timer);
    for (const t of timers) clearTimeout(t);
    unsubscribe();
    pending = null;
    // On success AppKit closes the modal itself as part of the flow; closing again mid-flow can race it.
    if (!signedIn) await appkit.close().catch(() => undefined);
  }
}

/** Tests only: forget the cached instance so a fresh page starts clean. */
export function resetAppKitForTests(): void {
  instance = null;
  configuredFor = null;
  methods = null;
  pending = null;
  factoryForTests = null;
}

/** Tests only: the SIWE methods AppKit was configured with. */
export function appKitMethodsForTests(): SiweConfigMethods | null {
  return methods;
}
