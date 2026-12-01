import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, KeyRound, ShieldCheck } from "lucide-react";

import { SignInForm } from "@/components/signin-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getSession } from "@/lib/auth";
import { messageForSignInReason } from "@/lib/auth-handlers";
import { brand } from "@/lib/brand-config";

export const metadata: Metadata = {
  title: "Sign in",
  description: `Sign in to the ${brand.name} dashboard with a one-use email link.`,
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
  const { error } = await searchParams;
  const reason = typeof error === "string" && error.length > 0 && error.length < 80 ? error : null;

  return (
    <div className="min-h-screen bg-ink/[0.025]">
      <div className="mx-auto flex min-h-screen w-full max-w-xl flex-col justify-center px-5 py-12">
        <Link
          href="/"
          className="mb-8 inline-flex items-center gap-1.5 text-xs font-semibold text-muted no-underline hover:text-ink"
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
              <Badge variant="secondary">One-use link</Badge>
            </div>
            <CardDescription>
              Enter the address you want passes issued to. Supabase mails the link; there is no password to choose or
              forget.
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
            <SignInForm />
            <div className="flex items-start gap-2 border-t border-ink/10 pt-4 text-[11px] leading-relaxed text-muted">
              <ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-deep" />
              <p>
                The session is an httpOnly cookie this page cannot read. Your address is stored only as a salted hash
                beside the passes you issue; the dashboard lists passes whose owner is your account and nobody else&apos;s.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
