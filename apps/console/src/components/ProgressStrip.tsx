import bakedCommits from "@/lib/recent-commits.json";
/**
 * Published versions come from the registry, not from this file.
 *
 * They used to be hardcoded here and went stale the moment a release shipped:
 * the console advertised 0.2.1 while npm had 0.3.0, for a week. A version the
 * console cannot verify is a version it should not print.
 */
const PACKAGES = [
  { name: "@paystage/mcp" },
  { name: "@paystage/preflight" },
  { name: "@paystage/velocity" },
  { name: "@paystage/auth-watch" },
  { name: "@paystage/trade-preflight" },
  { name: "@paystage/policy" },
] as const;

const REPO = "base-buzz/paystage";

interface PkgStat {
  name: string;
  version: string | null;
  downloads: number | null;
  /** Published versions, so the total can be read as a rate (#627). */
  versions?: number | null;
  perVersion?: number | null;
}

interface CommitRow {
  sha: string;
  message: string;
  date: string | null;
}

async function fetchDownloads(name: string): Promise<number | null> {
  try {
    const res = await fetch(
      `https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(name)}`,
      { next: { revalidate: 3600 } },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { downloads?: number };
    return typeof data.downloads === "number" ? data.downloads : null;
  } catch {
    return null;
  }
}

async function fetchVersion(name: string): Promise<string | null> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, {
      next: { revalidate: 3600 },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { version?: string };
    return typeof data.version === "string" ? data.version : null;
  } catch {
    return null;
  }
}

/**
 * How many versions exist, so the download total can be read as a rate per version (#627).
 *
 * R42 measured **r = 0.98** between publishes/day and downloads/day, and ~180–200 fetches per published version. The number tracks **releases**, not people —
 * which is why it must never be called installs or users, and why the version count belongs beside it.
 */
async function fetchVersions(name: string): Promise<number | null> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}`, { next: { revalidate: 3600 } });
    if (!res.ok) return null;
    const data = (await res.json()) as { versions?: Record<string, unknown> };
    const count = data.versions ? Object.keys(data.versions).length : null;
    return typeof count === "number" && count > 0 ? count : null;
  } catch {
    return null;
  }
}

async function fetchStars(): Promise<number | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}`, {
      next: { revalidate: 3600 },
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "PayStageConsole/0.1",
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { stargazers_count?: number };
    return typeof data.stargazers_count === "number"
      ? data.stargazers_count
      : null;
  } catch {
    return null;
  }
}

async function fetchCommits(): Promise<CommitRow[]> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${REPO}/commits?per_page=5`,
      {
        next: { revalidate: 3600 },
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "PayStageConsole/0.1",
        },
      },
    );
    if (!res.ok) return bakedCommits as CommitRow[];
    const data = (await res.json()) as Array<{
      sha: string;
      commit?: { message?: string; author?: { date?: string } };
    }>;
    return data.map((c) => ({
      sha: c.sha,
      message: (c.commit?.message ?? "").split("\n")[0] ?? "",
      date: c.commit?.author?.date ?? null,
    }));
  } catch {
    return bakedCommits as CommitRow[];
  }
}

async function fetchLatestRelease(): Promise<string | null> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      {
        next: { revalidate: 3600 },
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "PayStageConsole/0.1",
        },
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { tag_name?: string; name?: string };
    return data.tag_name ?? data.name ?? null;
  } catch {
    return null;
  }
}

function fmt(n: number | null): string {
  if (n == null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function relativeDate(iso: string | null): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const sec = Math.floor((Date.now() - then) / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  return `${Math.floor(day / 30)}mo ago`;
}

export async function ProgressStrip() {
  const [stars, commits, release, ...rest] = await Promise.all([
    fetchStars(),
    fetchCommits(),
    fetchLatestRelease(),
    ...PACKAGES.flatMap((p) => [fetchDownloads(p.name), fetchVersion(p.name), fetchVersions(p.name)]),
  ]);
  const pkgs: PkgStat[] = PACKAGES.map((p, i) => {
    const downloads = (rest[i * 3] as number | null) ?? null;
    const versions = (rest[i * 3 + 2] as number | null) ?? null;
    return {
      ...p,
      downloads,
      version: (rest[i * 3 + 1] as string | null) ?? null,
      versions,
      /** The per-version constant: a rate, not a count of people. Null when either figure is missing — never a zero standing in. */
      perVersion: downloads !== null && versions ? Math.round(downloads / versions) : null,
    };
  });

  return (
    <section
      aria-labelledby="progress-heading"
      className="panel"
      style={{ padding: 16 }}
    >
      <h2 id="progress-heading" className="panel-title">
        Progress
      </h2>
      <div className="progress-grid">
        {pkgs.map((p) => (
          <div key={p.name} className="progress-item">
            <code className="progress-name">{p.name}</code>
            <span className="muted">{p.version ? `v${p.version}` : "version unknown"}</span>
            <span className="progress-dl">
              {fmt(p.downloads)} /mo
              {p.versions && p.perVersion != null ? (
                <span className="muted" style={{ display: "block", fontSize: 11.5 }}>
                  across {p.versions} version{p.versions === 1 ? "" : "s"} · ~{fmt(p.perVersion ?? null)} each
                </span>
              ) : null}
            </span>
          </div>
        ))}
      </div>
      {/*
        * The caption is part of the number (#613). npm's point counts every install, including **our own CI on every push**, mirrors and cache hits — it is not a
        * count of users, and R36/R37 measured how little it tracks anything real: a weekday/weekend ratio of 1.25, and a 0 → 5,983 swing with no listing change.
        * A download figure without that sentence beside it is a vanity metric wearing a denominator it does not have.
        */}
      <p className="muted" style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.6 }}>
        <strong>What these numbers include:</strong> npm&apos;s last-month download count, stated with the number of published versions and the per-version
        constant, because the figure tracks <strong>releases, not people</strong> — every fetch of a tarball, <strong>including our own CI</strong> on
        every push, registry mirrors and cache misses. It is not a count of people, and it does not move when a listing changes: across five weeks our own figure
        swung from 0 to 5,983 with nothing announced, and weekday downloads are only 1.25× weekend ones. Treat it as liveness, not demand.
      </p>
      <div className="progress-footer">
        <span className="muted">GitHub ★ {fmt(stars)}</span>
        {release ? (
          <span className="muted">release {release}</span>
        ) : null}
        <a
          href={`https://registry.modelcontextprotocol.io/v0/servers?search=io.github.base-buzz`}
          target="_blank"
          rel="noopener noreferrer"
          className="link"
        >
          MCP registry · io.github.base-buzz
        </a>
      </div>
      {commits.length > 0 ? (
        <div style={{ marginTop: 12 }}>
          <h3 className="panel-title" style={{ marginBottom: 8 }}>
            Recent commits
          </h3>
          <ul
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "grid",
              gap: 6,
              fontSize: 13,
            }}
          >
            {commits.map((c) => (
              <li
                key={c.sha}
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  alignItems: "baseline",
                  borderBottom: "1px solid var(--border)",
                  paddingBottom: 6,
                }}
              >
                <a
                  className="link"
                  style={{ minHeight: "auto", fontFamily: "monospace", fontSize: 12 }}
                  href={`https://github.com/${REPO}/commit/${c.sha}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {c.sha.slice(0, 7)}
                </a>
                <span style={{ overflowWrap: "anywhere" }}>{c.message}</span>
                <span className="muted" style={{ marginLeft: "auto", fontSize: 12 }}>
                  {relativeDate(c.date)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
