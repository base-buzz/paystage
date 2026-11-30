/**
 * The slice of `@coinbase/agentkit` this package compiles against.
 *
 * AgentKit is a *peer* dependency: it is not installed into this workspace, because doing so adds
 * roughly a thousand transitive packages to every `npm ci` in the repo for one subclass. Declaring
 * only the members we actually touch keeps the package buildable and typechecked here, while the
 * runtime import still resolves to the real package in the consumer's tree.
 *
 * The declarations are transcribed from `@coinbase/agentkit@0.10.4`:
 *   - `dist/action-providers/actionProvider.js`  — `ActionProvider`, `getActions`
 *   - `dist/action-providers/x402/x402ActionProvider.js` — `X402ActionProvider`, constructor and
 *     `createX402Client`
 *
 * `createX402Client` is `private` in the shipped `.d.ts`. It is declared public here on purpose:
 * this package overrides it, which is the whole shim. That mismatch is the finding written up in
 * `UPSTREAM-OFFER.md` — the override is a patch over a missing seam, not a supported extension point.
 */
declare module "@coinbase/agentkit" {
  /** The only client member the gate needs; matches `@x402/core`'s `onBeforePaymentCreation`. */
  export interface GuardableX402Client {
    onBeforePaymentCreation(hook: (context: unknown) => Promise<unknown>): unknown;
  }

  export abstract class ActionProvider {
    readonly name: string;
    constructor(name: string, actionProviders: ActionProvider[]);
    getActions(walletProvider: unknown): Array<{ name: string; description: string; schema: unknown }>;
  }

  export abstract class WalletProvider extends ActionProvider {
    constructor(...args: never[]);
  }

  export abstract class EvmWalletProvider extends WalletProvider {
    toSigner(): unknown;
    getNetwork(): unknown;
  }

  export abstract class SvmWalletProvider extends WalletProvider {
    toSigner(): Promise<unknown>;
    getNetwork(): unknown;
  }

  /**
   * AgentKit's built-in x402 action provider. The two action names that matter here are inherited
   * untouched: `retry_http_request_with_x402` and `make_http_request_with_x402`.
   */
  export class X402ActionProvider extends ActionProvider {
    constructor();
    supportsNetwork: (network: unknown) => boolean;
    /**
     * Shipped as `private async createX402Client(walletProvider)` at
     * `dist/action-providers/x402/x402ActionProvider.js:369`, constructing
     * `new x402Client()` at line 370 with no arguments and returning it.
     */
    createX402Client(walletProvider: unknown): Promise<GuardableX402Client>;
  }

  export function x402ActionProvider(): X402ActionProvider;
}
