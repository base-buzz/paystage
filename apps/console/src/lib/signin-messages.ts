/** Sentences a person can act on for a refused social sign-in (#1806). No address, token or stack. */
export const CONSOLE_OAUTH_ERRORS: Record<string, string> = {
  "invalid-provider": "That sign-in provider is not supported. Choose Google, Apple or GitHub.",
  "oauth-not-configured":
    "Social sign-in is not configured on this deployment yet (Supabase Auth URL/key missing, or SIWE_SESSION_SECRET is unset). Use a wallet instead.",
  "provider-not-configured":
    "That provider has no credentials on this deployment yet. Use another sign-in method for now.",
  "auth-unreachable": "The sign-in service could not be reached. Nothing was signed in — try again shortly.",
  "oauth-denied": "The provider did not approve the sign-in. Nothing was signed in.",
  "oauth-state-invalid": "That sign-in request expired or did not start here. Start again.",
  "oauth-code-missing": "The provider returned without a sign-in code. Start again.",
  "oauth-exchange-failed": "The sign-in service refused that code. Start again.",
  "oauth-identity-missing": "The provider answered without an identity record. Nothing was signed in.",
};

export function messageForConsoleOauthError(code: string): string {
  return CONSOLE_OAUTH_ERRORS[code] ?? `Sign-in failed (${code}). Nothing was signed in.`;
}
