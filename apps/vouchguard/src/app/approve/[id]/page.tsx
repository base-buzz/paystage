import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  ExternalLink,
  ReceiptText,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  WalletCards,
} from "lucide-react";

import { approveAction, revokeAction } from "./actions";
import { Brand } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getApproval } from "@/lib/approval-server";
import {
  approveButtonLabel,
  formatPeriod,
  formatUsd,
  formatUtc,
  grantSentence,
  sellerDisplayHost,
  statusBadgeVariant,
  statusTitle,
  type ApprovalView,
} from "@/lib/approval";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Approve a spending mandate",
  description:
    "One screen that turns a single purchase into a standing permission: a counterparty, a cap, a period, the seller's board row and a revoke button.",
  robots: { index: false, follow: false, nocache: true },
};

export default async function ApprovePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const result = await getApproval(id);

  return (
    <div className="min-h-screen bg-paper">
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between gap-4 px-5">
          <Brand showIssuer />
          <Badge variant="secondary" className="shrink-0">
            One-tap approval
          </Badge>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-3xl px-5 py-8 sm:py-12">
        {!result.ok ? (
          <Card className="border-red/25 bg-red/5">
            <CardHeader>
              <div className="flex items-center gap-2">
                <ShieldAlert aria-hidden="true" className="h-5 w-5 text-red" />
                <CardTitle className="text-lg">This approval link could not be read</CardTitle>
              </div>
              <CardDescription className="text-ink/70">
                Nothing was approved and nothing was issued.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm leading-relaxed text-ink/80">
              <p>{result.error}</p>
              <p className="text-xs text-muted">
                Ask the agent for a fresh approval link, or check that the link was copied whole.
              </p>
              <Button asChild variant="outline" size="sm">
                <Link href="/">Back to {`VouchGuard`}</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <ApprovalCard view={result.view} actionError={query.error} />
        )}
      </main>
    </div>
  );
}

/** Let an address or host wrap naturally without inserting a mid-address break.
 * Long hex strings and serials need word-break so they do not overflow their container
 * on narrow screens (gemini-3-flash-preview found 0x... and vch_... overflowing on mobile). */
function AddressText({ value, className }: { value: string; className?: string }) {
  return (
    <span
      className={className}
      style={{
        wordBreak: value.startsWith("0x") || value.startsWith("vch_") ? "break-all" : "normal",
      }}
    >
      {value}
    </span>
  );
}

/** Keep an ISO date together inside a prose note so "2026-11-17" never splits across two lines. */
function NoteText({ value }: { value: string }) {
  const parts = value.split(/(\d{4}-\d{2}-\d{2})/g);
  return (
    <>
      {parts.map((part, i) =>
        /^\d{4}-\d{2}-\d{2}$/.test(part) ? (
          <span key={i} className="whitespace-nowrap">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

function ApprovalCard({ view, actionError }: { view: ApprovalView; actionError?: string }) {
  const hardDenied = view.seller.deny_list.hard_deny;
  const canApprove = view.status === "pending" && view.approve_available;
  const canRevoke = view.status === "approved" && view.revoke_available && view.mandate !== null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Standing approval</p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-ink">{statusTitle(view.status)}</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink/70">{view.status_message}</p>
        </div>
        <Badge variant={statusBadgeVariant(view.status)} className="w-fit shrink-0">
          {view.status}
        </Badge>
      </div>

      {actionError ? (
        <div role="alert" className="rounded-lg border border-red/25 bg-red/5 px-4 py-3 text-sm text-red">
          That action did not complete: {actionError}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ReceiptText aria-hidden="true" className="h-4 w-4 text-deep" />
            <CardTitle className="text-base">What the agent is asking for</CardTitle>
          </div>
          <CardDescription className="break-words text-ink/70">{view.purpose}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Seller</dt>
              <dd className="mt-1 break-all text-xs font-semibold text-ink sm:text-sm">
                <AddressText value={sellerDisplayHost(view)} />
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Per purchase</dt>
              <dd className="mt-1 text-sm font-semibold text-ink">{formatUsd(view.amount)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Agent</dt>
              <dd className="mt-1 break-words text-sm font-semibold text-ink">{view.agent}</dd>
            </div>
          </dl>

          <div className="rounded-xl border border-deep/15 bg-deep/[0.04] p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Cap</p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-ink">{formatUsd(view.cap)}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Period</p>
                <p className="mt-1 text-2xl font-bold tracking-tight text-ink">
                  {formatPeriod(view.period_seconds)}
                </p>
              </div>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-ink/75">{grantSentence(view)}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-deep" />
              <CardTitle className="text-base">Seller board row</CardTitle>
            </div>
            {view.seller.board_url ? (
              <a
                href={view.seller.board_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-deep hover:underline"
              >
                Open on 402board
                <ExternalLink aria-hidden="true" className="h-3 w-3" />
              </a>
            ) : null}
          </div>
          <CardDescription>
            Verified payee and deny-list state from the lists shipped with the engine, checked{" "}
            {formatUtc(view.seller.checked_at)}.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid items-stretch gap-4 sm:grid-cols-2">
          <div
            data-seller-card="payee"
            className="flex h-full min-w-0 flex-col rounded-lg border border-ink/10 bg-ink/[0.02] p-4"
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Verified payee</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {view.seller.verified_payee ? (
                <Badge variant="active">
                  <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                  Verified payee
                </Badge>
              ) : (
                <Badge variant="unknown">
                  <ShieldAlert aria-hidden="true" className="h-3 w-3" />
                  Not verified
                </Badge>
              )}
            </div>
            <p className="mt-2 break-words text-xs leading-relaxed text-ink/70">
              <NoteText value={view.seller.verified_payee_note} />
            </p>
            <p className="mt-auto break-all pt-2 font-mono text-[10px] leading-relaxed text-ink/80 sm:text-[11px]">
              <AddressText value={view.seller.payee} />
            </p>
          </div>

          <div
            data-seller-card="deny"
            className={`flex h-full min-w-0 flex-col rounded-lg border p-4 ${
              hardDenied ? "border-red/30 bg-red/5" : "border-ink/10 bg-ink/[0.02]"
            }`}
          >
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Deny-list state</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {hardDenied ? (
                <Badge variant="revoked">
                  <Ban aria-hidden="true" className="h-3 w-3" />
                  Deny-list match
                </Badge>
              ) : (
                <Badge variant="active">
                  <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                  No match
                </Badge>
              )}
            </div>
            <p className="mt-2 break-words text-xs font-semibold text-ink">{view.seller.deny_list.label}</p>
            <p className="mt-1 break-words text-xs leading-relaxed text-ink/70">
              {view.seller.deny_list.detail}
            </p>
          </div>
        </CardContent>
      </Card>

      {canApprove ? (
        <Card className="border-deep/20">
          <CardContent className="p-5 sm:p-6">
            <p className="text-sm leading-relaxed text-ink/75">
              One tap issues the mandate with the cap and period above. Your agent&apos;s next identical
              purchase settles with no prompt until the cap is hit or the period ends.
            </p>
            <form action={approveAction} className="mt-4">
              <input type="hidden" name="id" value={view.id} />
              <Button type="submit" size="lg" className="w-full sm:w-auto">
                {approveButtonLabel(view)}
                <ArrowRight aria-hidden="true" />
              </Button>
            </form>
            <p className="mt-3 text-xs leading-relaxed text-ink/70">
              This approves a permission only. It is not a payment, a wallet or a balance.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {view.status === "pending" && !view.approve_available ? (
        <Card className="border-red/30 bg-red/5">
          <CardContent className="flex gap-3 p-5 sm:p-6">
            <Ban aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-red" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">Approval is blocked</p>
              <p className="mt-1 break-words text-sm leading-relaxed text-ink/75">
                {hardDenied
                  ? `${view.seller.deny_list.label}. This counterparty cannot be approved from this card.`
                  : view.status_message}
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {view.status === "expired" && view.mandate === null ? (
        <Card className="border-ink/15 bg-ink/[0.02]">
          <CardContent className="flex gap-3 p-5 sm:p-6">
            <ShieldAlert aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-muted" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">This request expired</p>
              <p className="mt-1 text-sm leading-relaxed text-ink/75">{view.status_message}</p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {view.mandate !== null ? (
        <Card className={view.status === "revoked" ? "border-red/30 bg-red/5" : undefined}>
          <CardHeader>
            <div className="flex items-center gap-2">
              <WalletCards
                aria-hidden="true"
                className={`h-4 w-4 ${view.status === "revoked" ? "text-red" : "text-deep"}`}
              />
              <CardTitle className="text-base">
                {view.status === "revoked" ? "The mandate is revoked" : "The mandate"}
              </CardTitle>
            </div>
            <CardDescription className="break-words">
              {view.status === "revoked"
                ? view.status_message
                : view.status === "expired"
                  ? view.status_message
                  : "The agent can spend under this mandate without asking again."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Serial</p>
              <p
                data-serial
                className="mt-1 font-mono text-[10px] leading-relaxed text-ink sm:text-[11px]"
              >
                <AddressText value={view.mandate.serial} className="break-all" />
              </p>
            </div>
            <dl className="grid gap-4 sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Cap</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">{formatUsd(view.cap)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">Period</dt>
                <dd className="mt-1 text-sm font-semibold text-ink">{formatPeriod(view.period_seconds)}</dd>
              </div>
            </dl>

            <p className="text-xs leading-relaxed text-muted">
              {view.status === "revoked" && view.mandate.revoked_at
                ? `Revoked at ${formatUtc(view.mandate.revoked_at)}. The next purchase is refused immediately and a scan says revoked.`
                : view.status === "expired"
                  ? `Ended at ${formatUtc(view.mandate.expires_at)}. No further purchase can settle under it.`
                  : `Expires at ${formatUtc(view.mandate.expires_at)}. Every purchase is checked against the cap and the seller.`}
            </p>

            {canRevoke ? (
              <div className="space-y-3 border-t border-ink/10 pt-4">
                <form action={revokeAction}>
                  <input type="hidden" name="id" value={view.id} />
                  <Button
                    type="submit"
                    variant="destructive"
                    size="lg"
                    className="h-auto min-h-12 w-full whitespace-normal px-4 py-3 text-center leading-tight sm:w-auto sm:px-6"
                  >
                    <RotateCcw aria-hidden="true" />
                    Revoke — effective immediately
                  </Button>
                </form>
                <p className="text-xs leading-relaxed text-muted">
                  Revoking ends the mandate at once: the next purchase is refused and the public scan
                  answers revoked. It cannot be undone from this page.
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-5 text-xs text-ink/70">
        <Link href="/" className="font-semibold text-deep hover:underline">
          {`VouchGuard`}
        </Link>
        <Link href="/privacy" className="hover:underline">
          Privacy
        </Link>
      </footer>
    </div>
  );
}
