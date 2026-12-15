import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, Clock3, KeyRound, PencilLine, Save, ShieldAlert } from "lucide-react";

import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getSession } from "@/lib/auth";
import { DEMO_PASSES, activityForSerial, passBySerial, type Verdict } from "@/lib/demo-data";
import { getLivePasses } from "@/lib/live-passes";
import { getPass, messageForPassStoreReason, pkpassReadiness, type OwnedPass } from "@/lib/passes";
import { updatePassAction } from "../../actions";
import { runtimeEnv } from "@/lib/runtime-env";

/**
 * Live serials are not known at build time — they are configured in `brand.json` and can change without a deploy of the
 * code. So the route renders on demand when a serial is not one of the fixtures, and the page decides which it is.
 */
export const dynamicParams = true;

export async function generateMetadata({ params }: { params: Promise<{ serial: string }> }): Promise<Metadata> {
  const { serial } = await params;
  const pass = passBySerial(serial);
  return {
    title: pass ? `${pass.serial} · ${pass.teammate}` : "Unknown pass",
    robots: { index: false, follow: false, nocache: true },
  };
}


/**
 * The signed-in owner's view of one stored pass (#1036).
 *
 * The Wallet button is rendered only when all four signing secrets are present. When they are not, the page
 * says `card=unavailable` and the exact reason — it never renders a button that would fail, and it never
 * implies a card exists.
 */
function StoredPassDetail({
  pass,
  readiness,
  canEdit,
  errorReason,
  errorDetail,
  edited,
}: {
  pass: OwnedPass;
  readiness: { ready: true } | { ready: false; reason: string };
  canEdit: boolean;
  errorReason: string | null;
  errorDetail: string | null;
  edited: boolean;
}) {
  const download = `/dashboard/passes/${encodeURIComponent(pass.id)}/pkpass`;
  const editExpiry = pass.expiresAt.slice(0, 10);
  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink">
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          All passes
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <h1 className="break-all font-mono text-sm font-bold tracking-tight text-ink sm:text-xl">{pass.id}</h1>
          <StatusBadge status={pass.status} />
        </div>
        <p className="mt-1 text-sm text-ink/60">Issued by this account · {pass.payees.length} allowed payee(s)</p>
      </div>

      {errorReason ? (
        <div role="alert" className="rounded-md border border-red/30 bg-red/5 px-4 py-3 text-sm text-ink">
          <p>
            <strong>Nothing was changed.</strong> {messageForPassStoreReason(errorReason)}
          </p>
          {errorDetail ? (
            <p className="mt-1 break-words font-mono text-[11px] text-muted">Upstream: {errorDetail}</p>
          ) : null}
        </div>
      ) : null}
      {edited ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md border border-gold/50 bg-gold/10 px-4 py-3 text-sm text-ink"
        >
          <p className="font-medium">Pass updated.</p>
          <p className="mt-1 text-xs leading-relaxed">
            The stored row has the new values, and the next .pkpass download is built from that row.
          </p>
        </div>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add to Apple Wallet</CardTitle>
            <CardDescription>
              {readiness.ready
                ? "A real .pkpass, signed with the VouchGuard Pass Type ID."
                : "The card cannot be built on this deployment yet."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {readiness.ready ? (
              <>
                <Button asChild className="w-full sm:w-auto">
                  <a href={download} download={`${pass.id}.pkpass`}>
                    Add to Apple Wallet
                  </a>
                </Button>
                <p className="text-[11px] leading-relaxed text-muted">
                  The QR opens <span className="font-mono">https://paystage.xyz/m/{pass.id}</span>. Wallet shows the
                  limits and expiry below; the verification page is the live answer.
                </p>
              </>
            ) : (
              <div role="status" className="space-y-1 rounded-md border border-gold/50 bg-gold/10 px-3 py-3 text-xs leading-relaxed text-ink">
                <p className="font-semibold">card=unavailable</p>
                <p className="break-words [overflow-wrap:anywhere]">{readiness.reason}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Limits</CardTitle>
            <CardDescription>The stored row, which is also what the card carries as native fields.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-ink/10 bg-ink/[0.02] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Per purchase</p>
              <p className="mt-1 text-2xl font-bold text-ink">${pass.maxPerCallUsdc}</p>
            </div>
            <div className="rounded-lg border border-ink/10 bg-ink/[0.02] p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Per 24h window</p>
              <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-2xl font-bold text-ink">
                <span>${pass.maxPerDayUsdc}</span>
                <span className="text-xs font-medium text-muted">per 24h</span>
              </p>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Expires</dt>
              <dd className="mt-0.5 text-ink">
                <time dateTime={pass.expiresAt}>{pass.expiresAt.slice(0, 10)}</time>
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Issued</dt>
              <dd className="mt-0.5 text-ink">
                <time dateTime={pass.createdAt}>{pass.createdAt.slice(0, 10)}</time>
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Allowed payees</dt>
              <dd className="mt-2 flex flex-wrap gap-1.5">
                {pass.payees.map((payee) => (
                  <Badge key={payee} variant="outline" className="font-mono text-[10px] font-medium">
                    {payee}
                  </Badge>
                ))}
              </dd>
            </div>
            {pass.revokedAt ? (
              <div className="sm:col-span-2">
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Revoked</dt>
                <dd className="mt-0.5 text-ink">
                  <time dateTime={pass.revokedAt}>{pass.revokedAt.slice(0, 10)}</time>
                </dd>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {canEdit ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <PencilLine aria-hidden="true" className="h-4 w-4 text-deep" />
              <CardTitle className="text-base">Edit this pass</CardTitle>
            </div>
            <CardDescription>
              Change the limits, expiry or payees of this active pass. The next .pkpass download is built from the
              updated row. A revoked pass cannot be edited or un-revoked.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={updatePassAction} className="grid gap-4 sm:grid-cols-2">
              <input type="hidden" name="id" value={pass.id} />
              <div className="space-y-1.5">
                <Label htmlFor="edit_max_per_call_usdc">Max per call (USD)</Label>
                <Input
                  id="edit_max_per_call_usdc"
                  name="max_per_call_usdc"
                  inputMode="decimal"
                  defaultValue={pass.maxPerCallUsdc}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit_max_per_day_usdc">Max per day (USD)</Label>
                <Input
                  id="edit_max_per_day_usdc"
                  name="max_per_day_usdc"
                  inputMode="decimal"
                  defaultValue={pass.maxPerDayUsdc}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit_expires_at">Expires</Label>
                <Input id="edit_expires_at" name="expires_at" type="date" defaultValue={editExpiry} required />
                <p className="text-[11px] text-muted">Choose a future date; a date means the end of that day (UTC).</p>
              </div>
              <div className="space-y-1.5 sm:row-span-2">
                <Label htmlFor="edit_payees">Allowed payees</Label>
                <textarea
                  id="edit_payees"
                  name="payees"
                  rows={3}
                  defaultValue={pass.payees.join("\n")}
                  className="flex w-full rounded-md border border-ink/15 bg-paper px-3 py-2 text-sm text-ink shadow-sm placeholder:text-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep/40"
                />
                <p className="text-[11px] text-muted">One host or address per line. At least one.</p>
              </div>
              <div className="flex items-end">
                <Button type="submit" className="w-full sm:w-auto">
                  <Save aria-hidden="true" />
                  Save changes
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : pass.status === "revoked" ? (
        <Card className="border-red/20">
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldAlert aria-hidden="true" className="h-4 w-4 text-red" />
              <CardTitle className="text-base">This pass is revoked</CardTitle>
            </div>
            <CardDescription>
              A revoke is terminal. This pass cannot be edited, un-revoked or reused; issue a new pass from the
              dashboard if you need one.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : pass.status === "expired" ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">This pass has expired</CardTitle>
            <CardDescription>An expired pass cannot be edited; issue a new pass from the dashboard.</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Editing needs the pass owner</CardTitle>
            <CardDescription>
              This session is a wallet holder, not the account that issued the pass. Sign in with the one-use email
              link that owns this pass to edit it; you can still download its .pkpass here.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  );
}

const VERDICT_VARIANT: Record<Verdict, "active" | "gold" | "revoked"> = {
  pay: "active",
  review: "gold",
  "do not pay": "revoked",
};

export default async function PassDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ serial: string }>;
  searchParams?: Promise<{ error?: string; detail?: string; edited?: string }>;
}) {
  const { serial } = await params;
  const query = searchParams ? await searchParams : {};
  const pass = passBySerial(serial);

  // A serial this dashboard was not built with is either one of this session's stored passes or a *live* mandate.
  // The stored row is the thing issuing creates, so it is checked first and owns its own detail page: the limits and
  // the download button are the row's, and the Add to Apple Wallet control must not appear unless the card is real.
  if (!pass) {
    const session = await getSession();
    if (session) {
      const stored = await getPass(session, serial);
      if (stored.ok) {
        const readiness = pkpassReadiness(await runtimeEnv());
        const errorReason = typeof query.error === "string" ? query.error : null;
        const errorDetail =
          typeof query.detail === "string" && /^\d{3}(?: · [^\n]{1,200})?$/.test(query.detail) ? query.detail : null;
        return (
          <StoredPassDetail
            pass={stored.pass}
            readiness={readiness}
            canEdit={!session.walletAddress && stored.pass.status === "active"}
            errorReason={errorReason}
            errorDetail={errorDetail}
            edited={query.edited === "1"}
          />
        );
      }
    }
    const { passes, fetchedAt, error } = await getLivePasses();
    const live = passes.find((candidate) => candidate.serial === serial);
    if (error || !live) notFound();
    return (
      <div className="space-y-6">
        <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink">
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          All passes
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-mono text-lg font-semibold text-deep">{live.serial}</h1>
          <StatusBadge status={live.status} />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">A live mandate</CardTitle>
            <CardDescription>
              Read from the API at {new Date(fetchedAt).toISOString().slice(11, 19)}Z — not a fixture.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Principal</dt>
              <dd className="mt-0.5 text-ink">{live.principal ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Per purchase</dt>
              <dd className="mt-0.5 text-ink">{live.perPayment ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Window</dt>
              <dd className="mt-0.5 text-ink">
                {live.windowAmount ?? "—"} {live.windowLabel}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Expires</dt>
              <dd className="mt-0.5 text-ink">{live.expiresAt ? live.expiresAt.slice(0, 10) : "—"}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">A seller sees</dt>
              <dd className="mt-0.5 text-ink">{live.verdictForSeller ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Public page</dt>
              <dd className="mt-0.5">
                <Link href={`https://paystage.xyz/m/${live.serial}`} className="text-deep hover:underline">
                  /m/{live.serial.slice(0, 12)}…
                </Link>
              </dd>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const activity = activityForSerial(pass.serial);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/dashboard"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
        >
          <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
          All passes
        </Link>
        <div className="mt-3 flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-mono text-xl font-bold tracking-tight text-ink sm:text-2xl">{pass.serial}</h1>
              <StatusBadge status={pass.status} />
            </div>
            <p className="mt-1 text-sm text-ink/60">
              {pass.teammate} · {pass.platform} · principal {pass.principal}
            </p>
          </div>
          <p className="max-w-xs text-right text-xs leading-relaxed text-muted">{pass.statusNote}</p>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="bg-tint-1/10 p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={pass.image}
              alt={`The ${pass.teammate} pass face: ${pass.perPurchase} per purchase, ${pass.perWindow} ${pass.window}.`}
              width={750}
              height={1035}
              className="pass-shadow w-full rounded-xl border border-ink/10"
            />
          </div>
          <CardContent className="p-4">
            <p className="text-[11px] leading-relaxed text-muted">
              Illustrative Wallet asset from the shared renderer. The plain card is the pass; the phone frame is not a
              claim about a live integration.
            </p>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Limits</CardTitle>
              <CardDescription>What the mandate authorises, as it would be shown on the pass.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-ink/10 bg-ink/[0.02] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Per purchase</p>
                  <p className="mt-1 text-2xl font-bold text-ink">{pass.perPurchase}</p>
                </div>
                <div className="rounded-lg border border-ink/10 bg-ink/[0.02] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Per 24h window</p>
                  <p className="mt-1 text-2xl font-bold text-ink">
                    {pass.perWindow}
                    <span className="ml-1 text-xs font-medium text-muted">{pass.window}</span>
                  </p>
                </div>
              </div>

              <Separator />

              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Expires</dt>
                  <dd className="mt-0.5 text-ink">{pass.expires}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Issued</dt>
                  <dd className="mt-0.5 text-ink">{pass.issued}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Funded by</dt>
                  <dd className="mt-0.5 text-ink">{pass.fundedFrom}</dd>
                </div>
                <div>
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted">Issuer line</dt>
                  <dd className="mt-0.5 text-ink">vouched by PayStage</dd>
                </div>
              </dl>

              <Separator />

              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted">Allowed payees</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {pass.payees.map((payee) => (
                    <Badge key={payee} variant="outline" className="font-mono text-[10px] font-medium">
                      {payee}
                    </Badge>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-red/20">
            <CardHeader>
              <div className="flex items-center gap-2">
                <ShieldAlert aria-hidden="true" className="h-4 w-4 text-red" />
                <CardTitle className="text-base">Revoke this pass</CardTitle>
              </div>
              <CardDescription>
                A revoke is a signed statement, not a UI toggle: it has to be visible on the next scan and to the
                seller. The control is rendered here on purpose.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div id="revoke-reason" className="rounded-lg border border-ink/10 bg-ink/[0.02] p-3 text-xs leading-relaxed text-ink/70">
                <span className="font-semibold text-ink">Disabled in this preview.</span> Revoking writes a signed
                statement to the mandate store, which does not exist yet (#423/#436). No request is sent from this
                button.
              </div>
              <Button variant="destructive" disabled aria-describedby="revoke-reason" className="w-full sm:w-auto">
                <Ban aria-hidden="true" />
                Revoke pass
              </Button>
              <p className="flex items-center gap-1.5 text-[11px] text-muted">
                <Clock3 aria-hidden="true" className="h-3 w-3" />
                No-op control — state is not changed anywhere.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Activity</CardTitle>
            <CardDescription>Requests the gate would have judged for this serial.</CardDescription>
          </div>
          <Badge variant="secondary" className="gap-1">
            <KeyRound aria-hidden="true" className="h-3 w-3" />
            {activity.length} fixture{activity.length === 1 ? "" : "s"}
          </Badge>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {activity.length === 0 ? (
            <p className="px-6 py-8 text-sm text-muted">No fixture rows for this serial.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">When</TableHead>
                  <TableHead>Payee</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Verdict</TableHead>
                  <TableHead className="hidden pr-6 md:table-cell">Rule</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activity.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="pl-6">
                      <span className="block text-sm text-ink">{row.at}</span>
                      <span className="block text-[11px] text-muted">{row.day}</span>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-ink/80">{row.payee}</TableCell>
                    <TableCell className="text-sm tabular-nums text-ink">{row.amount}</TableCell>
                    <TableCell>
                      <Badge variant={VERDICT_VARIANT[row.verdict]}>{row.verdict}</Badge>
                    </TableCell>
                    <TableCell className="hidden pr-6 text-xs text-muted md:table-cell">{row.rule}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
