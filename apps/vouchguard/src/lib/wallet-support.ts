/**
 * What a phone can hold this pass in, stated once so the lander and the verify page cannot
 * disagree (#1310).
 *
 * The only signed artefact this app issues is a `.pkpass`, which Apple Wallet opens. The
 * `@paystage/pass` package can also emit Google Wallet object JSON, but this deployment has no
 * Google Wallet issuer account, no class/object insertion and no signed save link — so Google
 * Wallet, Samsung Wallet and other wallet apps cannot hold the pass yet. Saying "Apple Wallet"
 * without naming that boundary is what made the page read as if "wallet pass" meant every wallet.
 */
export const WALLET_SUPPORT_HEADING = "Wallet support: Apple Wallet only";

export const WALLET_SUPPORT_LINE =
  "The pass is a signed .pkpass, which Apple Wallet opens. Google Wallet, Samsung Wallet and other wallet apps cannot hold this pass yet. The verification page works in any phone browser.";
