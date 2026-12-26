import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ShieldCheck } from "lucide-react";

import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Approve a spending mandate",
  description:
    "A one-tap standing approval link comes from your agent and names one request. This index carries no request of its own.",
  robots: { index: false, follow: false, nocache: true },
};

/**
 * `/approve` (#1179) — the index for the capability links.
 *
 * The approval card lives at `/approve/<id>`, where the id is 128 random bits issued by the hosted
 * request route. This page deliberately has no form and no request of its own: a person who landed
 * here without an id needs the link their agent gave them, not a button that approves nothing.
 */
export default function ApproveIndexPage() {
  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-ink/10 bg-paper/90">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-4 px-5">
          <Brand showIssuer />
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl px-5 py-12">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck aria-hidden="true" className="h-5 w-5 text-deep" />
              <CardTitle className="text-lg">Open the approval link your agent gave you</CardTitle>
            </div>
            <CardDescription>
              An approval link looks like <code className="rounded bg-ink/5 px-1.5 py-0.5">/approve/mreq_…</code> and
              names one purchase request. This page has no request of its own, so there is nothing to approve here.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm leading-relaxed text-ink/80">
            <p>
              The card shows the seller, the cap, the period and the seller&apos;s board row before you tap once.
              Approving issues a permission only: it is not a payment, a wallet or a balance.
            </p>
            <Button asChild variant="outline" size="sm">
              <Link href="/">
                Back to VouchGuard
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
