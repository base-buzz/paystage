import type { Metadata } from "next";
import Link from "next/link";
import {
  FOUNDATION_COUNTS,
  FOUNDATION_DISCOVERY_HEADLINE,
  FOUNDATION_DISCOVERY_MEMBERS,
  FOUNDATION_MEMBER_SCAN,
  FOUNDATION_PAYABLE_LEAD,
  FOUNDATION_REACHABLE_MEMBERS,
  FOUNDATION_UNREACHABLE_MEMBERS,
  type FoundationMember,
} from "@/lib/foundation-members";
import { BOARD_PAGES, boardUrl } from "@/lib/board-site";

const page = BOARD_PAGES.find((entry) => entry.path === "/members")!;

export const metadata: Metadata = {
  title: page.title,
  description: page.description,
  alternates: { canonical: boardUrl(page.path) },
  robots: { index: true, follow: true },
};

function byHost(a: FoundationMember, b: FoundationMember): number {
  return a.host.localeCompare(b.host);
}

function tierLabel(member: FoundationMember): string {
  if (member.kind === "page-link") return "Foundation page link";
  return `${member.tier.charAt(0).toUpperCase()}${member.tier.slice(1)} member`;
}

function MemberRow({ member }: { member: FoundationMember }) {
  return (
    <li className="bs-member">
      <span className="bs-member-id">
        <a className="bs-member-host" href={`https://${member.host}`} rel="nofollow noopener">
          {member.host}
        </a>
        <span className="bs-member-meta">
          {member.name} · {tierLabel(member)}
        </span>
      </span>
      <span className="bs-member-files">
        {member.discovery.map((file) => (
          <a
            key={file.path}
            className="bs-member-file"
            href={`https://${member.host}${file.path}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span className="bs-member-file-type">{file.type === "openapi" ? "OpenAPI" : "MCP"}</span>
            <span className="bs-member-file-path">{file.path}</span>
            {file.paths != null ? (
              <span className="bs-member-file-meta">{file.paths.toLocaleString("en-US")} paths</span>
            ) : null}
            {file.payableLead ? <span className="bs-member-file-lead">payable lead</span> : null}
          </a>
        ))}
      </span>
    </li>
  );
}

function CompactMemberRow({ member, status }: { member: FoundationMember; status?: string }) {
  return (
    <li className="bs-member-compact-row">
      <span className="bs-member-compact-line">
        {member.reachable ? (
          <a className="bs-member-host" href={`https://${member.host}`} rel="nofollow noopener">
            {member.host}
          </a>
        ) : (
          <span className="bs-member-host">{member.host}</span>
        )}
        {status ? <span className="bs-member-status">{status}</span> : null}
      </span>
      <span className="bs-member-meta">
        {member.name} · {tierLabel(member)}
      </span>
      {member.note ? <span className="bs-member-note-inline">{member.note}</span> : null}
    </li>
  );
}

export default function FoundationMembersPage() {
  const scan = FOUNDATION_MEMBER_SCAN;
  const counts = FOUNDATION_COUNTS;
  const lead = FOUNDATION_PAYABLE_LEAD;
  const withFiles = [...FOUNDATION_DISCOVERY_MEMBERS].sort(byHost);
  const withoutFiles = FOUNDATION_REACHABLE_MEMBERS.filter((member) => member.discovery.length === 0).sort(byHost);
  const unreachable = [...FOUNDATION_UNREACHABLE_MEMBERS].sort(byHost);

  return (
    <main className="board bs-page bs-members-page">
      <header className="bs-page-head">
        <h1>Foundation member discovery</h1>
        <p>{FOUNDATION_DISCOVERY_HEADLINE}</p>
        <p className="bs-member-stamp">
          Read {scan.probedOn} · {counts.listed} hostnames linked from the Foundation&apos;s{" "}
          <a href={scan.source}>members page</a> ({counts.memberCards} member cards + {counts.pageLinks} Foundation
          links) · {counts.reachable} reachable · {scan.pathsPerHost} standard paths each = {counts.probes} probes ·{" "}
          {counts.paths200} paths answered HTTP 200
        </p>
      </header>

      <div className="bs-member-layout">
        <aside className="bs-member-aside" aria-label="Discovery summary">
          <section className="bs-member-card" aria-labelledby="count-heading">
            <h2 id="count-heading">The count</h2>
            <dl className="bs-member-facts">
              <div>
                <dt>Discovery members</dt>
                <dd>
                  {counts.discoveryMembers} of {counts.reachable} reachable
                </dd>
              </div>
              <div>
                <dt>Discovery files</dt>
                <dd>
                  {counts.discoveryFiles} — {counts.openApiSpecs} OpenAPI specs, {counts.mcpFiles} MCP file
                </dd>
              </div>
              <div>
                <dt>Payment addresses</dt>
                <dd>
                  {counts.payToHits} — no member publishes a payTo
                </dd>
              </div>
              <div>
                <dt>Probe</dt>
                <dd>
                  <span>{scan.probedOn}</span> · <span>{counts.probes} probes</span> ·{" "}
                  <span>{counts.paths200} HTTP 200s</span>
                </dd>
              </div>
              <div>
                <dt>Hostnames read</dt>
                <dd>
                  {counts.listed} · {counts.unreachable} did not answer
                </dd>
              </div>
            </dl>
            <p className="bs-member-card-note">{scan.payToNote}</p>
          </section>

          {lead ? (
            <section className="bs-member-card bs-member-lead-card" aria-labelledby="lead-heading">
              <h2 id="lead-heading">The one payable lead</h2>
              <p>
                <a href={`https://${lead.host}`} rel="nofollow noopener">
                  {lead.host}
                </a>{" "}
                — its <code>{lead.path}</code> ({lead.paths?.toLocaleString("en-US")} paths) is titled{" "}
                <strong>{lead.title}</strong> and carries{" "}
                <code>x-service-info.protocols</code> ={" "}
                <code className="bs-member-code-nowrap">[{lead.protocols?.map((p) => `"${p}"`).join(", ")}]</code>. The
                spec describes its APIs as payable over MPP (Machine Payments Protocol / Tempo), x402, and np.
                The path count is an API count; APIs and hosts are different units — one host can publish many
                paths, so the two numbers are never added.
              </p>
              <p>
                <strong>A lead, not a seller.</strong> No payment address (<code>payTo</code>) was observed from
                Orthogonal in this scan — no 402 challenge and no attributed settlement. It is named here as a lead,
                not as a seller on the board.
              </p>
              {lead.recheckPaths != null && lead.recheckPaths !== lead.paths ? (
                <p className="bs-member-card-note">
                  A later re-read the same day returned {lead.recheckPaths.toLocaleString("en-US")} paths; the spec is
                  a live file.
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="bs-member-card" aria-labelledby="dated-heading">
            <h2 id="dated-heading">A dated level, not a verdict</h2>
            <p>
              This is a snapshot at {scan.probedOn}, not a verdict: the x402 protocol is two months old and supply is
              arriving. Leading indicator: the member 402 rate and the number publishing an x402 discovery document
              with a <code>payTo</code>, re-probed monthly. Orthogonal&apos;s spec is the first non-zero lead.
            </p>
            <p className="bs-member-card-note">{scan.correctionNote}</p>
            <p className="bs-member-card-note">
              Method and vocabulary: <Link href="/method">how attribution works</Link>. Sellers ranked on the board:{" "}
              <Link href="/">the board</Link>.
            </p>
          </section>
        </aside>

        <section className="bs-member-main" aria-labelledby="list-heading">
          <h2 id="list-heading">The member list</h2>
          <p className="bs-member-list-intro">
            The {counts.listed} hostnames linked from x402.org/members on {scan.probedOn}: {counts.memberCards} member
            cards and {counts.pageLinks} Foundation page links (GitHub, Slack, LFX enrollment and events).{" "}
            {counts.reachable} were reachable and probed; {counts.unreachable} did not answer. A 200 on a path is not
            a discovery file when it returns the site&apos;s own HTML — the {counts.discoveryMembers} below publish
            real OpenAPI or MCP JSON.
          </p>

          <h3>Publishing a machine-readable file ({counts.discoveryMembers})</h3>
          <ul className="bs-member-list">
            {withFiles.map((member) => (
              <MemberRow key={member.host} member={member} />
            ))}
          </ul>

          <h3>Reachable, no discovery file ({withoutFiles.length})</h3>
          <ul className="bs-member-compact-list bs-member-compact-grid">
            {withoutFiles.map((member) => (
              <CompactMemberRow key={member.host} member={member} />
            ))}
          </ul>

          <h3>Unreachable on {scan.probedOn} ({counts.unreachable})</h3>
          <ul className="bs-member-compact-list">
            {unreachable.map((member) => (
              <CompactMemberRow
                key={member.host}
                member={member}
                status={member.unreachableStatus ?? "no response"}
              />
            ))}
          </ul>
        </section>
      </div>

      <p className="board-method-links">
        <Link href="/">← the board</Link>
        <Link href="/sellers">Every probed seller listing →</Link>
      </p>
    </main>
  );
}
