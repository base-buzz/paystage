import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, KeyRound, ShieldCheck } from "lucide-react";

import { SignInForm } from "@/components/signin-form";
import { FragmentSignIn } from "@/components/fragment-signin";
import { WalletSignIn } from "@/components/wallet-signin";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getSession } from "@/lib/auth";
import { messageForSignInReason } from "@/lib/auth-handlers";
import { brand } from "@/lib/brand-config";

export const metadata: Metadata = {
  title: "Sign in",
  description: `Sign in to the ${brand.name} dashboard with a one-use email link, a social account, or a wallet that holds a pass.`,
  robots: { index: false, follow: false, nocache: true },
};

/**
 * The page the magic link comes back to and the page a signed-out visitor is sent to (#607).
 *
 * `noindex`, like every dashboard route: this is a tenant surface, not a landing page. The error code in the query string
 * is mapped to a fixed sentence in `lib/auth-handlers.ts`, so the page never renders an arbitrary string from the URL.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getSession();
  if (session) redirect("/dashboard");
  // Never print the value: this only decides whether the wallet door is shown or replaced by a named, closed state.
  const walletConfigured = Boolean(process.env.SIWE_SESSION_SECRET);
  const { error } = await searchParams;
  const reason = typeof error === "string" && error.length > 0 && error.length < 80 ? error : null;

  return (
    <div className="min-h-screen bg-ink/[0.025]">
      <div className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-5 py-12">
        <Link
          href="/"
          // Indented to the card's content column, not its outer edge: the back link and the title should share one
          // left edge, which is what both vision reviewers read as a misalignment when it sat on the border.
          className="mb-8 inline-flex items-center gap-1.5 px-6 text-xs font-semibold text-muted no-underline hover:text-ink hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          {brand.domain}
        </Link>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <KeyRound aria-hidden="true" className="h-4 w-4 text-deep" />
                <CardTitle className="text-lg">Sign in</CardTitle>
              </div>
              <Badge variant="secondary">Email, social, or wallet</Badge>
            </div>
            <CardDescription>
              Sign in with a one-use email link, with Google, Apple or GitHub, or with a wallet that already holds a
              pass. There is no password to choose or forget.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {reason ? (
              <p
                role="alert"
                className="rounded-md border border-red/30 bg-red/5 px-3 py-2 text-sm leading-relaxed text-ink"
              >
                <strong>Could not sign in.</strong> {messageForSignInReason(reason)}
              </p>
            ) : null}
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink/60">Email link</p>
              <FragmentSignIn errorMessage={reason ? messageForSignInReason(reason) : null} />
              <SignInForm />
            </div>
            <div className="space-y-3 border-t border-ink/10 pt-5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink/60">Social sign-in</p>
              <p className="-mt-2 text-xs text-ink/60">Continue with an account you already have. The same session cookie is set.</p>
              <div className="grid gap-2">
                <Button asChild variant="outline" className="w-full">
                  <a href="/api/auth/oauth/google">Sign in with Google</a>
                </Button>
                <Button asChild variant="outline" className="w-full">
                  <a href="/api/auth/oauth/apple">Sign in with Apple</a>
                </Button>
                <Button asChild variant="outline" className="w-full">
                  <a href="/api/auth/oauth/github">Sign in with GitHub</a>
                </Button>
              </div>
            </div>
            <div className="space-y-3 border-t border-ink/10 pt-5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-ink/60">Wallet sign-in</p>
              <p className="-mt-2 text-xs text-ink/60">Already hold a pass? Use the wallet it is bound to.</p>
              {walletConfigured ? (
                <WalletSignIn />
              ) : (
                <p className="rounded-md border border-ink/15 bg-ink/[0.03] px-3 py-2 text-xs leading-relaxed text-muted">
                  Wallet sign-in is not configured on this deployment, so this door is closed. The email link above still
                  works.
                </p>
              )}
            </div>
            <div className="flex items-start gap-2 border-t border-ink/10 pt-4 text-[11px] leading-relaxed text-muted">
              <ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-deep" />
              <p className="max-w-[58ch] text-xs leading-relaxed">
                The session is an httpOnly cookie this page cannot read. Your email address is stored only as a salted
                hash beside the passes you issue; a wallet address you bind to a pass is stored as that pass&apos;s
                holder. The dashboard reads only what the signed-in identity is entitled to.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
