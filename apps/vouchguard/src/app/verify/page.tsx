import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, FileCheck2, Search, ShieldCheck, Wallet } from "lucide-react";

import { Brand } from "@/components/brand";
import { CreateKeyButton } from "@/components/create-key-button";
import { Badge } from "@/components/ui/badge";
import { brand } from "@/lib/brand-config";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  buildVerifyView,
  fetchMandate,
  pageApiBase,
  serialFromInput,
  type VerifyTone,
  type VerifyView,
} from "@/lib/verify";
import { WALLET_SUPPORT_HEADING, WALLET_SUPPORT_LINE } from "@/lib/wallet-support";

/**
 * `/verify` — the seller-facing pass check on this domain (#1310).
 *
 * A stranger can enter a serial or paste the link from the pass's QR and get one of the four
 * answers the record service gives: active, revoked, expired or unknown. No account, no cookie,
 * no query log and no list of passes — the page knows exactly the serial in the query string.
 *
 * It reads the same source `.well-known/vouchguard.json` publishes: `GET {apiBase}/v1/mandate/:serial`.
 * The fetch is `no-store` and the route is `force-dynamic`, because a cached `active` outlives
 * the revocation that makes it false. The result is built by `buildVerifyView`, which only
 * renders the pass's own public fields — never an owner email, payee list or spend history.
 */

export const metadata: Metadata = {
  title: "Verify a pass",
  description:
    "Check a Vouch pass before accepting it: active, revoked, expired or unknown, with its limits, expiry and the time the record was read. No account needed.",
  robots: { index: false, follow: false, nocache: true },
};

/** A cached HTML 200 on this route would outlive a revocation; that is a safety incident. */
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type PageProps = { searchParams: Promise<{ serial?: string | string[] }> };

const TONE_VARIANT: Record<VerifyTone, "active" | "revoked" | "expired" | "unknown"> = {
  active: "active",
  revoked: "revoked",
  expired: "expired",
  unknown: "unknown",
  unreadable: "revoked",
  malformed: "unknown",
};

const TONE_ACCENT: Record<VerifyTone, string> = {
  active: "border-t-emerald-600",
  revoked: "border-t-red",
  expired: "border-t-ink/30",
  unknown: "border-t-ink/30",
  unreadable: "border-t-red",
  malformed: "border-t-ink/30",
};

const STATE_HELP: { tone: VerifyTone; label: string; body: string }[] = [
  { tone: "active", label: "Active", body: "The record exists, is unexpired and has not been revoked. Compare the limits with the deal." },
  { tone: "revoked", label: "Revoked", body: "The authority was ended. Do not accept it." },
  { tone: "expired", label: "Expired", body: "The expiry has passed. Do not accept it." },
  { tone: "unknown", label: "Unknown", body: "No record with that serial. Do not trust the pass." },
];

export default async function VerifyPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const raw = Array.isArray(params.serial) ? params.serial[0] : params.serial;
  const input = typeof raw === "string" ? raw : "";
  const serial = serialFromInput(input);
  const fetchedAt = new Date().toISOString();
  const apiBase = pageApiBase();
  const consoleOrigin = process.env.PAYSTAGE_CONSOLE_ORIGIN ?? process.env.PAYSTAGE_CONSOLE_URL ?? "https://paystage.xyz";

  const view: VerifyView | null =
    input.trim() === ""
      ? null
      : buildVerifyView(serial === "" ? { kind: "malformed", serial: input, apiBase } : await fetchMandate(serial, { apiBase }), fetchedAt);

  return (
    <div className="min-h-screen bg-paper">
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Brand showIssuer />
          <nav aria-label="Primary" className="hidden items-center gap-7 text-sm font-medium text-ink/80 md:flex">
            <Link className="hover:text-ink" href="/">
              Home
            </Link>
            <Link className="text-ink" href="/verify" aria-current="page">
              Verify a pass
            </Link>
            <Link className="hover:text-ink" href="/dashboard">
              Dashboard
            </Link>
          </nav>
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm" className="hidden sm:inline-flex">
              <Link href="/dashboard">Dashboard</Link>
            </Button>
            <CreateKeyButton property="vouchguard.app" consoleOrigin={consoleOrigin} />
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-14">
        <div className="max-w-2xl">
          <p className="inline-flex items-center gap-2 rounded-full border border-ink/10 bg-ink/[0.02] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink/80">
            <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-deep" />
            Public check · no account
          </p>
          <h1 className="mt-4 text-balance text-2xl font-bold leading-tight tracking-tight text-ink sm:text-4xl">
            Check a pass before you accept it.
          </h1>
          <p className="mt-3 text-pretty text-sm leading-relaxed text-ink/80 sm:text-base">
            Enter the serial printed on the pass or paste the link from its QR. The answer comes live from the same
            public record the pass points at — there is no login, and nothing is remembered.
          </p>
        </div>

        <Card className="mt-6 sm:mt-8">
          <CardHeader className="p-5 pb-3 sm:p-6 sm:pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              <Search aria-hidden="true" className="h-4 w-4 text-deep" />
              Verify a pass
            </CardTitle>
            <CardDescription className="text-ink/80">
              This page looks up only the serial you give it. It does not list passes, suggest serials or remember them.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 pt-0 sm:p-6 sm:pt-0">
            <form className="space-y-4" method="get" action="/verify" autoComplete="off">
              <div className="space-y-1.5">
                <Label htmlFor="serial">Pass serial or QR link</Label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <Input
                    id="serial"
                    name="serial"
                    type="text"
                    defaultValue={input}
                    placeholder="vch_… or paste the QR link"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    className="font-mono text-sm sm:flex-1"
                  />
                  <Button type="submit" className="w-full sm:w-auto">
                    Check this pass <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <p className="mt-4 text-pretty text-xs leading-relaxed text-ink/80">
                Accepts a bare serial, the short <span className="font-mono">vch-ABC</span> code, or the pass&apos;s QR
                link.
              </p>
            </form>
          </CardContent>
        </Card>

        {view ? <VerifyResult view={view} /> : null}

        <Card className="mt-6">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">What the answer means</CardTitle>
            <CardDescription className="text-ink/80">
              The same four states as the API and <span className="font-mono">.well-known/vouchguard.json</span>.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {STATE_HELP.map((item) => (
              <div key={item.tone} className="h-full min-w-0 rounded-lg border border-ink/10 bg-ink/[0.02] p-3">
                <Badge variant={TONE_VARIANT[item.tone]}>{item.label}</Badge>
                <p className="mt-2 text-xs leading-relaxed text-ink/80">{item.body}</p>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="mt-6">
          <CardContent className="flex items-start gap-3 p-5 sm:p-6">
            <Wallet aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-deep" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">{WALLET_SUPPORT_HEADING}</p>
              <p className="mt-1 text-pretty text-sm leading-relaxed text-ink/80">{WALLET_SUPPORT_LINE}</p>
            </div>
          </CardContent>
        </Card>

        <p className="mt-6 flex items-start gap-2 text-xs leading-relaxed text-ink/80">
          <FileCheck2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          A pass is a record of authority, not money: it cannot tap to pay, holds no funds and is not a payment card.
        </p>
      </main>

      <footer className="border-t border-ink/10 bg-paper">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-xs text-ink/80 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            © 2026 {brand.name} · vouched by PayStage
          </p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2">
            <Link className="hover:text-ink" href="/">
              Home
            </Link>
            <Link className="hover:text-ink" href="/verify">
              Verify a pass
            </Link>
            <Link className="hover:text-ink" href="/stories/counterparty-scan">
              How a seller checks it
            </Link>
            <Link className="hover:text-ink" href="/dashboard">
              Dashboard
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function VerifyResult({ view }: { view: VerifyView }) {
  return (
    <Card className={`mt-6 overflow-hidden border-t-4 ${TONE_ACCENT[view.tone]}`}>
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <Badge variant={TONE_VARIANT[view.tone]}>{view.badge}</Badge>
        </div>
        <h2 className="text-xl font-semibold leading-snug tracking-tight text-ink sm:text-2xl">{view.headline}</h2>
        <p className="text-sm leading-relaxed text-ink/80">{view.guidance}</p>
      </CardHeader>
      <CardContent className="space-y-5">
        {view.facts.length > 0 ? (
          <dl className="grid gap-3 sm:grid-cols-2">
            {view.facts.map((fact) => (
              <div key={fact.label} className="h-full min-w-0 rounded-lg border border-ink/10 bg-ink/[0.02] p-3">
                <dt className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink/80">{fact.label}</dt>
                <dd
                  className={`mt-1 break-words text-sm font-medium text-ink ${
                    fact.mono ? "break-all font-mono text-xs" : ""
                  }`}
                >
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {view.apiUrl ? (
          <p className="flex items-start gap-1.5 text-xs leading-relaxed text-ink/80">
            <FileCheck2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0">
              Source:{" "}
              <a className="break-all font-mono text-deep hover:underline" href={view.apiUrl}>
                {view.apiUrl}
              </a>
            </span>
          </p>
        ) : null}

        <p className="rounded-lg border border-ink/10 bg-paper px-3 py-2 text-xs leading-relaxed text-ink/80">
          Only the pass&apos;s own public fields are shown — no owner email, payee list or spend history.{" "}
          <strong className="font-semibold text-ink">Unknown means do not trust the pass.</strong>
        </p>
      </CardContent>
    </Card>
  );
}
