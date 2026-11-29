/**
 * Fork-side `createX402Fetch` for superagent-ai/grok-cli with the PayStage gate registered.
 *
 * This mirrors the function in `src/payments/agentkit-loader.ts` at
 * fb97af83f06dca873281d60168430f06c8de6324 (v1.1.7), with two additions:
 *
 *   1. an optional `guard` policy, and
 *   2. `client.onBeforePaymentCreation(paystageClientHook(...))` before any scheme can sign.
 *
 * `createX402Fetch` upstream never registers a hook, so `@x402/fetch` signs every 402 it
 * sees. `@x402/core` has exposed `onBeforePaymentCreation` all along; the integration was
 * missing, not the seam. The demo next to this file drives it against a fake over-cap 402.
 *
 * `signer` is injectable only so the demo can prove "no signature" without a wallet.
 */

export async function createGuardedX402Fetch({
  privateKey,
  chain = "base-sepolia",
  guard,
  signer: injectedSigner,
} = {}) {
  const { x402Client, wrapFetchWithPayment } = await import("@x402/fetch");
  const { registerExactEvmScheme } = await import("@x402/evm/exact/client");

  let signer = injectedSigner;
  if (!signer) {
    if (!privateKey) throw new Error("createGuardedX402Fetch needs a privateKey or a signer");
    const { createWalletClient, http } = await import("viem");
    const { privateKeyToAccount } = await import("viem/accounts");
    const { base, baseSepolia } = await import("viem/chains");
    const account = privateKeyToAccount(privateKey);
    const walletClient = createWalletClient({
      account,
      chain: chain === "base" ? base : baseSepolia,
      transport: http(),
    });
    signer = {
      address: account.address,
      signTypedData: walletClient.signTypedData.bind(walletClient),
      readContract: walletClient.extend(() => ({})),
    };
  }

  const client = new x402Client();

  // The whole integration: one registration, before the scheme is attached.
  if (guard) {
    const { paystageClientHook } = await import("@paystage/x402-guard");
    client.onBeforePaymentCreation(
      paystageClientHook({ policy: guard, onReview: "refuse" }),
    );
  }

  registerExactEvmScheme(client, { signer });

  return wrapFetchWithPayment(fetch, client);
}
