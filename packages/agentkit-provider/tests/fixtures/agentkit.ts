/**
 * A local stand-in for `@coinbase/agentkit`, used because AgentKit is a peer dependency and is not
 * installed in this workspace (it would add ~1000 packages to every `npm ci` here).
 *
 * It is deliberately not a mock of the whole package: only the members `guarded-provider.ts` touches,
 * copied from `@coinbase/agentkit@0.10.4` so the override is exercised against the same control flow
 * it will meet in a consumer's tree:
 *
 *   - `ActionProvider`, including the four action names the x402 provider registers;
 *   - `WalletProvider` / `EvmWalletProvider` / `SvmWalletProvider` — the `instanceof` branches
 *     `createX402Client` uses;
 *   - `X402ActionProvider#createX402Client`, reproducing the shipped body line for line, except that
 *     `registerExactEvmScheme` is replaced by an injected stub scheme so there is no wallet, no
 *     chain and no network. The phrase that matters is the first two lines: build a client, then
 *     register a scheme on it — the client is never injected.
 *
 * The real-package run is `tests/real-agentkit.test.ts`, which skips when AgentKit is absent.
 */

import { x402Client } from "@x402/fetch";

/** The exact names the shipped provider registers, in decorator order. */
export const X402_ACTION_NAMES = [
  "discover_x402_services",
  "make_http_request",
  "retry_http_request_with_x402",
  "make_http_request_with_x402",
] as const;

export abstract class ActionProvider {
  readonly name: string;
  readonly actionProviders: ActionProvider[];

  constructor(name: string, actionProviders: ActionProvider[] = []) {
    this.name = name;
    this.actionProviders = actionProviders;
  }

  getActions(): Array<{ name: string }> {
    const names = this instanceof X402ActionProvider ? [...X402_ACTION_NAMES] : [];
    return names.map((name) => ({ name }));
  }
}

export abstract class WalletProvider extends ActionProvider {
  constructor() {
    super("wallet", []);
  }
}

export abstract class EvmWalletProvider extends WalletProvider {
  abstract toSigner(): unknown;
  abstract getNetwork(): unknown;
}

export abstract class SvmWalletProvider extends WalletProvider {
  abstract toSigner(): Promise<unknown>;
  abstract getNetwork(): unknown;
}

/** The signing event. Increments a counter; never signs anything. */
export interface StubScheme {
  scheme: "exact";
  network: string;
  createPaymentPayload: (
    version: number,
    requirements: unknown,
    options?: unknown,
  ) => Promise<{ x402Version: number; payload: unknown }>;
  /**
   * `@x402/core`'s spend controls only admit an asset the scheme names as its default, so the real
   * `ExactEvmScheme.findDefaultAsset` is reproduced here: Base USDC is the default, nothing else is.
   */
  findDefaultAsset?: (
    asset: string,
    network: string,
  ) => { asset: string; symbol: string; decimals: number } | undefined;
}

let schemeForTest: (() => StubScheme) | null = null;

/** Install the stub scheme the provider's client will register. Test-only control surface. */
export function __setStubScheme(factory: () => StubScheme): void {
  schemeForTest = factory;
}

export function __resetStubScheme(): void {
  schemeForTest = null;
}

export class X402ActionProvider extends ActionProvider {
  constructor() {
    super("x402", []);
  }

  supportsNetwork = (): boolean => true;

  /**
   * Verbatim shape of `dist/action-providers/x402/x402ActionProvider.js:369-380`, with the EVM
   * scheme registration swapped for the injected stub.
   */
  async createX402Client(walletProvider: unknown) {
    const client = new x402Client();
    if (walletProvider instanceof EvmWalletProvider) {
      const signer = walletProvider.toSigner();
      void signer;
      if (!schemeForTest) throw new Error("fixture: no stub scheme installed");
      client.register("eip155:8453", schemeForTest());
    }
    return client;
  }
}

export function x402ActionProvider(): X402ActionProvider {
  return new X402ActionProvider();
}
