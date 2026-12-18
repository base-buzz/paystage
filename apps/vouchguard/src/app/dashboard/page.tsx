import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, LogIn, Plus, Send, WalletCards } from "lucide-react";

import { issuePassAction } from "./actions";
import { WalletSignIn } from "@/components/wallet-signin";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getSession, type Session } from "@/lib/auth";
import { getLivePasses } from "@/lib/live-passes";
import { operatorIssueDefaults } from "@/lib/operator-envelope";
import { passLimits } from "@/lib/pass-limits";
import { listPasses, messageForPassStoreReason, pkpassReadiness } from "@/lib/passes";
import { runtimeEnv } from "@/lib/runtime-env";
import { getPassUsage, type PassUsage } from "@/lib/settlements";

export const metadata: Metadata = { title: "Passes" };

/**
 * Two dashboards, one route (#607).
 *
 * Signed out, this is the page it was before: the demo banner, the disabled Issue button and the #436 explanation. Signed
 * in, it lists **only** the rows whose `owner_id` is the session's user — `lib/passes.ts` enforces that on the query and
 * again on the rows — and the Issue form writes one. There is no state in between that renders a fixture as a tenant.
 */
export default async function PassesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; detail?: string; issued?: string; card?: string; welcome?: string }>;
}) {
  const session = await getSession();
  const params = await searchParams;
  if (!session) return <SignedOutPasses />;
  return <SignedInPasses session={session} params={params} />;
}

async function SignedOutPasses() {
  const { passes, fetchedAt, error } = await getLivePasses();
  const active = passes.filter((pass) => pass.status === "active").length;
  const revoked = passes.filter((pass) => pass.status === "revoked").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Passes</h1>
          <p className="mt-1 text-sm text-ink/60">
            Every pass is a mandate on a card. Open one to read its limits and its activity.
          </p>
        </div>
        <div className="text-right">
          <Button disabled title="Issuing needs a session that can prove a human authorised it — see #436.">
            <Plus aria-hidden="true" />
            Issue a pass
          </Button>
          <p className="mt-1.5 max-w-[16rem] text-[11px] leading-snug text-muted">
            Reading is live. Issuing needs the session that proves a human authorised it (#436).
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-ink/10 bg-paper px-4 py-3">
        <div className="sm:flex sm:items-center sm:justify-between sm:gap-4">
          <div>
            <p className="text-sm font-semibold text-ink">Sign in to issue a pass</p>
            <p className="mt-0.5 text-xs text-ink/60">
              A one-use email link, or a wallet that already holds a pass. Signed in, this page lists only the passes
              your account owns.
            </p>
          </div>
          <Button asChild variant="outline" className="mt-3 w-full sm:mt-0 sm:w-auto">
            <Link href="/signin">
              <LogIn aria-hidden="true" />
              Sign in
            </Link>
          </Button>
        </div>
        {process.env.SIWE_SESSION_SECRET ? (
          <div className="mt-4 border-t border-ink/10 pt-4 sm:max-w-xs">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink/60">Wallet sign-in</p>
            <WalletSignIn />
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Active passes</CardDescription>
            <CardTitle className="text-3xl">{active}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted">of {passes.length} live pass(es)</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Revoked</CardDescription>
            <CardTitle className="text-3xl">{revoked}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted">a revoke is terminal and visible on a scan</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Read live</CardDescription>
            <CardTitle className="text-3xl">{passes.length}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted">as of {new Date(fetchedAt).toISOString().slice(11, 19)}Z</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">All passes</CardTitle>
            <CardDescription>
              {error
                ? "Could not read the mandates this dashboard is configured for — nothing is shown rather than something older."
                : `Read live at ${new Date(fetchedAt).toISOString().slice(11, 19)}Z. A pass is a mandate on a card; open one for its limits.`}
            </CardDescription>
          </div>
          <Badge variant="secondary" className="gap-1">
            <WalletCards aria-hidden="true" className="h-3 w-3" />
            Preview
          </Badge>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {error ? (
            <p className="mx-6 my-4 rounded-md border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-ink">
              <strong>Could not read.</strong> {error}
            </p>
          ) : null}
          {/* Mobile: cards, because a five-column table at 375px wraps the serial one character at a time. */}
          <ul className="divide-y divide-ink/10 md:hidden">
            {passes.map((pass) => (
              <li key={pass.serial} className="px-4 py-4">
                <Link href={`/dashboard/passes/${pass.serial}`} className="block no-underline">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-xs font-semibold text-deep">{pass.serial}</span>
                    <StatusBadge status={pass.status} />
                  </div>
                  <p className="mt-1 text-sm font-medium text-ink">{pass.principal ?? "—"}</p>
                  <p className="mt-2 text-xs text-ink/70">
                    {pass.perPayment ?? "—"} each purchase · {pass.windowAmount ?? "—"} {pass.windowLabel} · expires{" "}
                    {pass.expiresAt ? pass.expiresAt.slice(0, 10) : "—"}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-6">Pass</TableHead>
                  <TableHead>Limits</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="pr-6 text-right">
                    <span className="sr-only">Open</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {passes.map((pass) => (
                  <TableRow key={pass.serial}>
                    <TableCell className="pl-6">
                      <Link href={`/dashboard/passes/${pass.serial}`} className="group block no-underline">
                        <span className="block font-mono text-xs font-semibold text-deep group-hover:underline">
                          {pass.serial}
                        </span>
                        <span className="mt-0.5 block text-sm font-medium text-ink">{pass.principal ?? "—"}</span>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <span className="block text-sm text-ink">{pass.perPayment ?? "—"} each purchase</span>
                      <span className="block text-xs text-muted">
                        {pass.windowAmount ?? "—"} {pass.windowLabel}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm text-ink/70">
                      {pass.expiresAt ? pass.expiresAt.slice(0, 10) : "—"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={pass.status} />
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <Link
                        href={`/dashboard/passes/${pass.serial}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-deep hover:underline"
                      >
                        Open <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

async function SignedInPasses({
  session,
  params,
}: {
  session: Session;
  params: { error?: string; detail?: string; issued?: string; card?: string };
}) {
  const result = await listPasses(session);
  const passes = result.ok ? result.passes : [];
  /**
   * #1079: usage is computed here, on the server, from settlements. There is no client arithmetic and no
   * caller-supplied headroom: a page render cannot become the authority for a number.
   */
  const usage = new Map<string, PassUsage>(
    await Promise.all(
      passes.map(async (pass) => [pass.id, await getPassUsage(session, pass)] as const),
    ),
  );
  const defaults = operatorIssueDefaults();
  const rows = passes.map((pass) => ({ pass, limits: passLimits(pass), usage: usage.get(pass.id) }));
  // One readiness answer for the page: the table link and the banner must not disagree about whether a card exists.
  const card = pkpassReadiness(await runtimeEnv());
  const active = passes.filter((pass) => pass.status === "active").length;
  const revoked = passes.filter((pass) => pass.status === "revoked").length;
  const errorReason = typeof params.error === "string" ? params.error : null;
  // A redirect parameter is attacker-editable; only a machine line that starts with an HTTP status is shown.
  const errorDetail =
    typeof params.detail === "string" && /^\d{3}(?: · [^\n]{1,200})?$/.test(params.detail) ? params.detail : null;
  const issued = typeof params.issued === "string" ? params.issued : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Passes</h1>
          <p className="mt-1 text-sm text-ink/60">
            {session.walletAddress
              ? "Passes this wallet holds. Nothing else is read — the holder lookup is scoped to the address that signed."
              : "Passes your account owns. Another account's pass is not here — the store filters by owner, and this page filters again."}
          </p>
        </div>
        <p className="text-[11px] text-muted">Signed in · your passes only</p>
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
      {issued ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md border border-gold/50 bg-gold/10 px-4 py-3 text-sm text-ink"
        >
          <p className="font-medium">Pass recorded.</p>
          <p className="mt-1 text-xs leading-relaxed">
            {params.card === "ready" && card.ready
              ? "Its .pkpass is ready to download."
              : card.ready
                ? "Its .pkpass can be built; open the pass to download it."
                : card.reason}
          </p>
          <p className="mt-1 font-mono text-[11px] text-muted">{issued}</p>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Active passes</CardDescription>
            <CardTitle className="text-3xl">{active}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted">of {passes.length} pass(es) {session.walletAddress ? "this wallet holds" : "you own"}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Revoked</CardDescription>
            <CardTitle className="text-3xl">{revoked}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted">a revoke is terminal and visible on a scan</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Owner</CardDescription>
            <CardTitle className="font-mono text-sm">
              {session.walletAddress ? `${session.walletAddress.slice(0, 6)}…${session.walletAddress.slice(-4)}` : session.userId.slice(0, 8) + "…"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted">
              {session.walletAddress ? "the wallet that signed in" : "your account id, never your address"}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Send aria-hidden="true" className="h-4 w-4 text-deep" />
            <CardTitle className="text-base">Issue a pass</CardTitle>
          </div>
          <CardDescription>
            {session.walletAddress ? (
              <>
                One row in <span className="font-mono text-[11px]">vouchguard_passes</span>, held by this wallet. The card
                itself needs the signing certificate; the mandate does not.
              </>
            ) : (
              <>
                One row in <span className="font-mono text-[11px]">vouchguard_passes</span>, owned by this session. The card
                itself needs the signing certificate; the mandate does not.
              </>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={issuePassAction} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="max_per_call_usdc">Max per call (USD)</Label>
              <Input
                id="max_per_call_usdc"
                name="max_per_call_usdc"
                inputMode="decimal"
                defaultValue={defaults.maxPerCallUsdc}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="max_per_day_usdc">Max per 24h (USD)</Label>
              <Input
                id="max_per_day_usdc"
                name="max_per_day_usdc"
                inputMode="decimal"
                defaultValue={defaults.maxPer24hUsdc}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="max_total_usdc">Lifetime cap (USD)</Label>
              <Input
                id="max_total_usdc"
                name="max_total_usdc"
                inputMode="decimal"
                defaultValue={defaults.maxTotalUsdc}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="expires_at">Expires</Label>
              <Input id="expires_at" name="expires_at" type="date" defaultValue={defaults.expiresAt} required />
            </div>
            {session.walletAddress ? (
              <div className="space-y-1.5">
                <Label>Holder wallet</Label>
                <p className="break-all font-mono text-[11px] text-ink">{session.walletAddress}</p>
                <input type="hidden" name="holder_address" value={session.walletAddress} />
                <p className="text-[11px] text-muted">The wallet that signed this session will hold the pass.</p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="holder_address">Holder wallet (optional)</Label>
                <Input
                  id="holder_address"
                  name="holder_address"
                  placeholder="0x…"
                  pattern="^0x[0-9a-fA-F]{40}$"
                  spellCheck={false}
                />
                <p className="text-[11px] text-muted">
                  The address that may sign in with this pass. Leave empty for an email-only pass.
                </p>
              </div>
            )}
            <div className="space-y-1.5 sm:row-span-2">
              <Label htmlFor="payees">Allowed payees</Label>
              <textarea
                id="payees"
                name="payees"
                rows={3}
                defaultValue={defaults.payees}
                className="flex w-full rounded-md border border-ink/15 bg-paper px-3 py-2 text-sm text-ink shadow-sm placeholder:text-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep/40"
              />
              <p className="text-[11px] text-muted">One host or address per line. At least one.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="allowed_networks">Network (CAIP-2)</Label>
              <Input id="allowed_networks" name="allowed_networks" defaultValue={defaults.allowedNetworks.join(",")} />
            </div>
            <div className="flex items-end">
              <Button type="submit" className="w-full sm:w-auto">
                <Plus aria-hidden="true" />
                Issue a pass
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Your passes</CardTitle>
            <CardDescription>
              {result.ok
                ? session.walletAddress
                  ? `Read from the holder lookup for ${session.walletAddress.slice(0, 6)}…${session.walletAddress.slice(-4)} at ${new Date().toISOString().slice(11, 19)}Z.`
                  : `Read from vouchguard_passes where owner_id is this session at ${new Date().toISOString().slice(11, 19)}Z.`
                : "The store could not be read; no passes are shown rather than a stale list."}
            </CardDescription>
          </div>
          <Badge variant="secondary" className="gap-1">
            <WalletCards aria-hidden="true" className="h-3 w-3" />
            {passes.length}
          </Badge>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {!result.ok ? (
            <div className="mx-6 my-4 rounded-md border border-red/30 bg-red/5 px-3 py-2 text-sm text-ink">
              <p>
                <strong>Could not read.</strong> {result.message}
              </p>
              {result.detail ? (
                <p className="mt-1 break-words font-mono text-[11px] text-muted">Upstream: {result.detail}</p>
              ) : null}
            </div>
          ) : passes.length === 0 ? (
            <div className="mx-6 my-8 rounded-lg border border-dashed border-ink/15 px-5 py-8 text-center">
              <WalletCards aria-hidden="true" className="mx-auto h-6 w-6 text-muted" />
              <p className="mt-2 text-sm font-semibold text-ink">No passes yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-ink/60">
                Nothing is wrong: this account has not issued one. Use the form above and the first pass appears here.
              </p>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-ink/10 md:hidden">
                {rows.map(({ pass, limits, usage }) => (
                  <li key={pass.id} className="px-4 py-4">
                    <div className="flex items-center justify-between gap-3">
                      <Link
                        href={card.ready ? `/dashboard/passes/${pass.id}/pkpass` : `/dashboard/passes/${pass.id}`}
                        className="font-mono text-xs font-semibold text-deep hover:underline"
                        download={card.ready ? `${pass.id}.pkpass` : undefined}
                      >
                        {pass.id.slice(0, 8)}…
                      </Link>
                      <StatusBadge status={pass.status} />
                    </div>
                    <p className="mt-1 text-xs text-ink/70">
                      {limits.perCallLabel} per call · {limits.per24hLabel}
                      {limits.totalCapLabel === null ? "" : ` · ${limits.totalCapLabel}`} · expires{" "}
                      {limits.expiryLabel}
                    </p>
                    <p className="mt-1 text-[11px] text-ink/70">
                      {usage?.available
                        ? `${usage.spentTotalUsdc ? `$${usage.spentTotalUsdc}` : "—"} spent · ${usage.settledCalls} settled call${usage.settledCalls === 1 ? "" : "s"} · ${usage.headroomUsdc ? `$${usage.headroomUsdc} headroom` : "headroom unavailable"}`
                        : `Spend not shown: ${usage?.reason ?? "no settlement read"}`}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">{limits.payees.join(", ")}</p>
                    <Link href={`/dashboard/passes/${pass.id}`} className="mt-2 inline-block text-xs font-semibold text-deep hover:underline">
                      Details
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-6">Pass</TableHead>
                      <TableHead>Limits</TableHead>
                      <TableHead>Spent / headroom</TableHead>
                      <TableHead>Expires</TableHead>
                      <TableHead className="pr-6">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map(({ pass, limits, usage }) => (
                      <TableRow key={pass.id}>
                        <TableCell className="pl-6 font-mono text-xs font-semibold text-deep">
                          <Link
                            href={card.ready ? `/dashboard/passes/${pass.id}/pkpass` : `/dashboard/passes/${pass.id}`}
                            className="hover:underline"
                            download={card.ready ? `${pass.id}.pkpass` : undefined}
                            title={card.ready ? "Download the .pkpass" : "The card cannot be built on this deployment"}
                          >
                            {pass.id.slice(0, 8)}…
                          </Link>
                          <Link
                            href={`/dashboard/passes/${pass.id}`}
                            className="mt-0.5 block text-[11px] font-normal text-muted hover:underline"
                          >
                            Details
                          </Link>
                        </TableCell>
                        <TableCell>
                          <span className="block text-sm text-ink">{limits.perCallLabel} per call</span>
                          <span className="block text-xs text-muted">{limits.per24hLabel}</span>
                          <span className="block text-xs text-muted">
                            {limits.totalCapLabel ?? "no lifetime cap"}
                          </span>
                        </TableCell>
                        <TableCell className="max-w-[15rem] text-xs text-ink/70">
                          <span className="block">
                            {usage?.available
                              ? `${usage.spentTotalUsdc ? `$${usage.spentTotalUsdc}` : "—"} spent · ${usage.settledCalls} settled`
                              : "Spend not shown"}
                          </span>
                          <span className="block text-muted">
                            {usage?.available
                              ? `${usage.headroomUsdc ? `$${usage.headroomUsdc} headroom` : "headroom unavailable"} · from settlements`
                              : usage?.reason ?? ""}
                          </span>
                          <span className="mt-1 block text-[10px] text-muted">{limits.payees.join(", ")}</span>
                        </TableCell>
                        <TableCell className="text-sm text-ink/70">{limits.expiryLabel}</TableCell>
                        <TableCell className="pr-6">
                          <StatusBadge status={pass.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {passes.length > 0 && usage.get(passes[0]!.id) ? (
        <p className="text-[11px] leading-relaxed text-muted" data-settlement-source>
          Spend and headroom are computed on the server from {usage.get(passes[0]!.id)!.source}.{" "}
          {usage.get(passes[0]!.id)!.limitation}
        </p>
      ) : null}
      <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
        <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Reading is live. The .pkpass card needs an Apple Pass Type ID certificate, so issuing records the mandate and names
        the missing card instead of handing over an unsigned file.
      </p>
    </div>
  );
}
