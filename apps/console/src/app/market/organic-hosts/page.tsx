import type { Metadata } from "next";

import {
  CHANNEL_LABELS,
  CHANNEL_ORDER,
  ORGANIC_HOSTS,
  REACHABILITY_LABELS,
  channelValues,
  groupOrganicHosts,
  reachabilityOf,
  reachabilitySentence,
  rootStatusLabel,
  channelCount,
  type OrganicHostRow,
} from "@/lib/organic-hosts";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "The organic-bar hosts, and how to reach them",
  description:
    "The 124 hosts clearing the organic bar on the 2026-12-20 snapshot (≥ $23.33/week, ≥ 3 buyers, average ≥ $0.001, no large-value address), each with its root-page reachability, the contact channel where one exists, and same-operator hosts grouped.",
  robots: { index: true, follow: true },
};

const usd = (value: number) =>
  value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: value < 10 ? 2 : 0 });
const count = (value: number) => value.toLocaleString("en-US");

/** One channel link: mailto and Discord are links, an X handle links to its profile, a contact page to the root. */
function ChannelLink({ row, channel }: { row: OrganicHostRow; channel: ReturnType<typeof channelValues>[number] }) {
  const href =
    channel.channel === "x"
      ? `https://x.com/${channel.value.replace(/^@/, "")}`
      : channel.channel === "contact-page"
        ? channel.url
        : channel.value;
  const external = channel.channel !== "contact-page";
  return (
    <a
      className="underline underline-offset-2"
      href={href}
      data-channel={channel.channel}
      {...(external ? { rel: "nofollow noopener", target: "_blank" } : {})}
    >
      {channel.label}
      {channel.channel === "x" || channel.channel === "mailto" ? ` · ${channel.value}` : ""}
    </a>
  );
}

function HostRow({ row }: { row: OrganicHostRow }) {
  const state = reachabilityOf(row);
  const channels = channelValues(row);
  return (
    <tr data-host={row.host} data-reachability={state}>
      <td className="py-2 pr-4 align-top font-mono text-xs">
        <a className="underline underline-offset-2" href={row.rootUrl} rel="nofollow noopener" target="_blank">
          {row.host}
        </a>
      </td>
      <td className="py-2 pr-4 text-right align-top tabular-nums">{usd(row.income7dUsd)}</td>
      <td className="py-2 pr-4 text-right align-top tabular-nums">{count(row.payers7d)}</td>
      <td className="py-2 pr-4 align-top text-xs">{rootStatusLabel(row)}</td>
      <td className="py-2 align-top text-xs" data-channels={row.channels.join(",")}>
        {channels.length > 0 ? (
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            {channels.map((channel) => (
              <ChannelLink channel={channel} key={channel.channel} row={row} />
            ))}
          </span>
        ) : (
          <span className="text-[var(--text)]/65">{REACHABILITY_LABELS[state]}</span>
        )}
      </td>
    </tr>
  );
}

export default function OrganicHostsPage() {
  const view = ORGANIC_HOSTS;
  const groups = groupOrganicHosts(view.rows);
  const grouped = groups.filter((group) => group.rows.length > 1);
  const signalRows = view.rows.filter((row) => reachabilityOf(row) === "signal");

  return (
    <main className="mx-auto max-w-6xl break-words px-6 py-16">
      <p className="text-xs uppercase tracking-wide text-[var(--text)]/60">The x402 market · organic hosts</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-[var(--text)]">Who clears the bar, and who can be reached</h1>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[var(--text)]/80">
        The bar is the one used for the organic-business list: <strong>≥ {usd(view.bar.income7dUsdMin)} a week</strong>,{" "}
        <strong>≥ {view.bar.payers7dMin} buyers</strong>, an average payment of <strong>≥ ${view.bar.avgPaymentMin}</strong>{" "}
        and <strong>no large-value address</strong>. On the {view.at} snapshot ({count(view.snapshot.rows)} hosts) it
        yields <strong>{view.summary.hosts} hosts</strong>. Each root was fetched once on {view.probeAt.slice(0, 10)}; no
        message was sent.
      </p>

      <section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-organic-summary>
        <div className="rounded border border-[var(--text)]/15 bg-[var(--text)]/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-[var(--text)]/60">clear the bar</p>
          <p className="mt-1 text-3xl font-bold text-[var(--text)]" data-figure="organic.hosts">
            {count(view.summary.hosts)}
          </p>
          <p className="mt-1 text-xs text-[var(--text)]/70">of {count(view.snapshot.rows)} hosts in the snapshot</p>
        </div>
        <div className="rounded border border-[var(--text)]/15 bg-[var(--text)]/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-[var(--text)]/60">serve a root page</p>
          <p className="mt-1 text-3xl font-bold text-[var(--text)]" data-figure="organic.serves">
            {count(view.summary.serves)}
          </p>
          <p className="mt-1 text-xs text-[var(--text)]/70">{count(view.summary.noRoot)} do not answer with a page</p>
        </div>
        <div className="rounded border border-[var(--text)]/15 bg-[var(--text)]/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-[var(--text)]/60">carry a contact signal</p>
          <p className="mt-1 text-3xl font-bold text-[var(--text)]" data-figure="organic.any-signal">
            {count(view.summary.anySignal)}
          </p>
          <p className="mt-1 text-xs text-[var(--text)]/70">
            {view.summary.mailto} email · {view.summary.x} X · {view.summary.contactPage} contact ·{" "}
            {view.summary.discord} Discord
          </p>
        </div>
        <div className="rounded border border-[var(--text)]/15 bg-[var(--text)]/[0.03] p-5">
          <p className="text-xs uppercase tracking-wide text-[var(--text)]/60">serve, name no channel</p>
          <p className="mt-1 text-3xl font-bold text-[var(--text)]" data-figure="organic.serves-no-signal">
            {count(view.summary.servesNoSignal)}
          </p>
          <p className="mt-1 text-xs text-[var(--text)]/70">a page that does not say how to reach its owner</p>
        </div>
      </section>

      <p className="mt-4 max-w-3xl text-sm leading-relaxed text-[var(--text)]/80" data-organic-sentence>
        {reachabilitySentence(view)}
      </p>

      <section className="mt-10">
        <h2 className="text-xl font-semibold text-[var(--text)]">Same operator, more than one host</h2>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[var(--text)]/70">
          Grouped by the single payTo a host sweep saw, then by registrable domain. {grouped.length} groups hold{" "}
          {grouped.reduce((n, group) => n + group.rows.length, 0)} of {view.summary.hosts} hosts; the rest are one host
          each. A shared payee is one business with several hostnames, not several sellers.
        </p>
        <ul className="mt-3 grid gap-2 text-sm" data-organic-groups>
          {grouped.map((group) => (
            <li className="rounded border border-[var(--text)]/10 px-4 py-3" data-group={group.key} key={group.key}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="break-all font-mono text-xs">{group.label}</span>
                <span className="text-xs text-[var(--text)]/70">
                  {group.kind} · {usd(group.income7dUsd)} · {group.rows.length} hosts
                </span>
              </div>
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {group.rows.map((row) => (
                  <li className="break-all" key={row.host}>
                    <a className="underline underline-offset-2" href={row.rootUrl} rel="nofollow noopener" target="_blank">
                      {row.host}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-semibold text-[var(--text)]">Every host, by income</h2>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[var(--text)]/70">
          The channel column shows what the root page published, linked where it is a link. &ldquo;Contact page&rdquo; is
          the word contact on the page, not a verified form. A host with no root page keeps its status, so a 404 is not
          mistaken for a quiet seller.
        </p>
        <div className="mt-3 overflow-x-auto rounded border border-[var(--text)]/15">
          <table className="w-full min-w-[720px] text-sm" data-organic-table>
            <thead>
              <tr className="border-b border-[var(--text)]/15 text-left text-xs uppercase tracking-wide text-[var(--text)]/65">
                <th className="py-2 pr-4 font-medium">host</th>
                <th className="py-2 pr-4 text-right font-medium">7-day income</th>
                <th className="py-2 pr-4 text-right font-medium">buyers</th>
                <th className="py-2 pr-4 font-medium">root</th>
                <th className="py-2 font-medium">channel</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--text)]/10">
              {view.rows.map((row) => (
                <HostRow key={row.host} row={row} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10 max-w-3xl text-xs leading-relaxed text-[var(--text)]/70">
        <h2 className="text-base font-semibold text-[var(--text)]/85">What this measures, and what it does not</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            The bar is recomputed from <code>{view.snapshot.file}</code> (sha256 <code>{view.snapshot.sha256}</code>), not
            retyped: {view.summary.hosts} hosts clear it.
          </li>
          <li>
            Reachability is one GET of <code>https://&lt;host&gt;/</code> per host. A non-page root (
            {Object.entries(view.summary.noRootCounts)
              .sort((a, b) => b[1] - a[1])
              .map(([status, n]) => `${n} ${status}`)
              .join(", ")}
            ) is recorded as it answered, never as &ldquo;dead&rdquo;.
          </li>
          <li>
            A signal is a hint on the root page. {view.summary.anySignal} hosts carry one:{" "}
            {CHANNEL_ORDER.map((channel) => `${CHANNEL_LABELS[channel]} ${channelCount(view, channel)}`).join(", ")}
            . {signalRows.length} rows are in the signal state after the join.
          </li>
          <li>
            {view.summary.withPayee} hosts join to a swept payTo; the others group by domain only, because a payTo the
            sweep did not see is unknown, not absent.
          </li>
          <li>
            Source: <code>{view.probe.file}</code>, generated {view.probe.at.slice(0, 10)}. No form was submitted and no
            message was sent.
          </li>
        </ul>
      </section>
    </main>
  );
}
