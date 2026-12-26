import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { resolveDashboardSubject } from "@/lib/dashboard-subject";
import { readDashboardUsage } from "@/lib/dashboard-usage";
import {
  ALLOWANCE_LINES,
  COLLECTED,
  accountView,
  appCounts,
  appsByProperty,
  summariseUsage,
} from "@/lib/dashboard";
import { listApps, listOfferCounters } from "@/lib/developer-store";
import { developerProperty, isDeveloperProperty } from "@/lib/developer-program";
import { allOffers, OFFER_MARKET_NOTE, offersFor } from "@/lib/offers";
import { DASHBOARD_PATH } from "@/lib/dashboard-paths";
import { walletFromCookie } from "@/lib/dashboard-key-cookie";
import {
  FIXTURE_ACCOUNT,
  FIXTURE_APPS,
  FIXTURE_OFFER_COUNTERS,
  FIXTURE_USAGE,
  dashboardFixtureMode,
} from "@/lib/dashboard-fixtures";
import { formatNzt } from "@/lib/admin-format";
import { KeyEntry } from "./KeyEntry";
import { OfferCounts } from "./OfferCounts";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ property?: string }>;
}): Promise<Metadata> {
  const { property } = await searchParams;
  const label = property && isDeveloperProperty(property) ? developerProperty(property)?.label : null;
  return {
    title: "Account dashboard",
    description: `One account's dashboard${label ? ` on ${label}` : " on every PayStage property"}: its keys and usage, its allowance, the wallet that claimed it, its apps and the property's offers.`,
    // Private by nature: the account is named by a key or a session, never by a URL a crawler could hold.
    robots: { index: false, follow: false, nocache: true },
  };
}

const SHOWN_COLLECTED = COLLECTED;

function short(value: string, head = 6, tail = 4): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string; property?: string }>;
}) {
  const { account: requested, property: propertyParam } = await searchParams;
  const requestedProperty = propertyParam && isDeveloperProperty(propertyParam) ? propertyParam : null;

  /**
   * A key sent as `Authorization: Bearer psk_…` reaches the page through the request headers. The
   * incoming header object is not a `HeadersInit`, so the one header the resolver reads is copied
   * into a real `Headers`: nothing else from the request is forwarded.
   */
  const incoming = await headers();
  const forwarded = new Headers();
  const authorization = incoming.get("authorization");
  if (authorization) forwarded.set("authorization", authorization);

  /**
   * `DASHBOARD_FIXTURES=1` renders the account state from fixtures so a local build can be
   * screenshotted without a database or a sign-in (rule 42; same pattern as ADMIN_FIXTURES). It is
   * never set by a deployment, and the page labels itself when it is on.
   */
  const fixtures = dashboardFixtureMode();
  const subject = fixtures
    ? ({ state: "account", account: FIXTURE_ACCOUNT, via: "key", candidates: 1 } as const)
    : await resolveDashboardSubject(
        new Request("https://paystage.xyz/developers/dashboard", { headers: forwarded }),
        requested ?? null,
      );
  const wallet = fixtures ? FIXTURE_ACCOUNT.owner_address : await walletFromCookie();

  const header = (
    <>
      <p className="dev-eyebrow">Account dashboard</p>
      <h1 className="dev-title">One account, every property.</h1>
      <p className="dev-lead">
        The same dashboard on each of our six properties: what this key has used, what it is allowed, the wallet that
        claimed it, the apps it holds and the offers those properties pitch. <strong>The key is the account; a wallet
        signature is only the claim.</strong>
      </p>
    </>
  );

  if (subject.state === "none") {
    return (
      <>
        {header}
        <section className="dev-section" aria-label="Open your account">
          <Card>
            <CardHeader>
              <CardTitle>Nothing is open yet</CardTitle>
              <CardDescription>
                {subject.reason === "session_unconfigured"
                  ? "This deployment has no session secret, so a wallet sign-in cannot be checked. A key still works."
                  : subject.reason === "store_unavailable" || subject.reason === "not_configured"
                    ? "The account store could not be read just now. That is a failure on our side, not an empty account."
                    : "No key and no signed-in wallet reached this page."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <KeyEntry signedInWallet={wallet} />
              <div className="dash-actions">
                <Link className="dev-btn" href="/developers">
                  Create or claim a key
                </Link>
                <Link className="dev-btn" href="/signin">
                  Sign in with a wallet
                </Link>
                <Link className="dev-btn" href="/developers/resources">
                  Browse the resources
                </Link>
              </div>
            </CardContent>
          </Card>
        </section>
        <Collected />
      </>
    );
  }

  if (subject.state === "key_refused") {
    return (
      <>
        {header}
        <section className="dev-section" aria-label="Key refused">
          <Card>
            <CardHeader>
              <CardTitle>The key was not accepted</CardTitle>
              <CardDescription>
                {subject.reason === "revoked"
                  ? "That key has been revoked. A revoked key names nothing it can read."
                  : subject.reason === "malformed"
                    ? "The Authorization header is not a `Bearer psk_` key. Nothing was looked up."
                    : subject.reason === "store_unavailable" || subject.reason === "not_configured"
                      ? "The account store could not be read just now. Nothing was opened."
                      : "No account matches that key, or it names an account this key does not open."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <KeyEntry signedInWallet={wallet} />
            </CardContent>
          </Card>
        </section>
        <Collected />
      </>
    );
  }

  if (subject.state === "choose") {
    return (
      <>
        {header}
        <section className="dev-section" aria-label="Choose an account">
          <Card>
            <CardHeader>
              <CardTitle>Which account?</CardTitle>
              <CardDescription>
                Wallet {short(subject.wallet)} has claimed {subject.accounts.length} keys. Pick one: usage is per key,
                so showing them together would attribute one key&apos;s calls to another.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="dash-choice-list">
                {subject.accounts.map((row) => (
                  <li key={row.id}>
                    <Link
                      className="dash-choice"
                      href={`${DASHBOARD_PATH}?account=${row.id}`}
                      data-account-choice={row.id}
                    >
                      <span className="dash-mono">{row.key_prefix}…</span>
                      <span>{row.name}</span>
                      <Badge variant="outline">{row.property}</Badge>
                      {row.revoked_at ? <Badge variant="destructive">revoked</Badge> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
        <Collected />
      </>
    );
  }

  const account = accountView(subject.account);
  const usageRead = fixtures
    ? ({ ok: true, rows: FIXTURE_USAGE, limit: 200 } as const)
    : await readDashboardUsage(account.id);
  const usage = usageRead.ok ? summariseUsage(usageRead.rows, account.id, usageRead.limit) : null;
  const appsRead = fixtures ? ({ ok: true, value: FIXTURE_APPS } as const) : await listApps(account.owner ?? "");
  const apps = appsRead.ok ? appsRead.value : [];
  const counts = appCounts(apps);
  const offerCounters = fixtures
    ? ({ ok: true, value: FIXTURE_OFFER_COUNTERS } as const)
    : await listOfferCounters(account.id);

  /**
   * The offers shown are the ones for the property the reader is on, when the host names it
   * (`?property=` is set by that property's rewrite). An account created on one property can be
   * read on another, and the dashboard should pitch the page it is on; with no property in the
   * URL it falls back to the account's own. The counters are always the account's own rows.
   */
  const shownProperty = requestedProperty ?? (isDeveloperProperty(account.property) ? account.property : null);
  const property = shownProperty ? developerProperty(shownProperty) : null;
  const offers = shownProperty ? offersFor(shownProperty) : [];
  const otherOffers = allOffers().filter((entry) => entry.property.id !== shownProperty);

  return (
    <>
      {header}

      <div className="dash-identity" data-dashboard-account={account.id}>
        <span className="dash-mono">{account.keyPrefix}…</span>
        <Badge variant={account.active ? "default" : "destructive"}>{account.active ? "active" : "revoked"}</Badge>
        <span className="dash-muted">
          opened by {subject.via === "key" ? "its key" : "the wallet session"}
          {subject.candidates > 1 ? ` · one of ${subject.candidates} claimed keys` : ""}
        </span>
        {fixtures ? (
          <span className="dash-chip" data-dashboard-fixtures>
            fixture rows, not a live account
          </span>
        ) : null}
      </div>

      <section className="dev-section" aria-label="Keys and usage">
        <div className="dash-grid">
          <Card data-dashboard-card="usage">
            <CardHeader>
              <CardTitle>Usage</CardTitle>
              <CardDescription>
                {usage
                  ? `${usage.calls} keyed call${usage.calls === 1 ? "" : "s"} in the last ${usageRead.ok ? usageRead.limit : 0} rows read${
                      usage.truncated ? " (read capped: there may be older calls)" : ""
                    }`
                  : "The usage rows could not be read just now. That is not zero calls."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {usage ? (
                usage.calls === 0 ? (
                  <p className="dash-empty" data-usage-empty>
                    No keyed call recorded yet. The allowance below is what the first one spends against.
                  </p>
                ) : (
                  <>
                    <dl className="dash-facts">
                      <div>
                        <dt>Calls</dt>
                        <dd>{usage.calls}</dd>
                      </div>
                      <div>
                        <dt>Endpoints</dt>
                        <dd>{usage.endpoints.length}</dd>
                      </div>
                      <div>
                        <dt>Last seen</dt>
                        <dd>{usage.lastSeen ? formatNzt(usage.lastSeen) : "never"}</dd>
                      </div>
                    </dl>
                    <Separator />
                    <h3 className="dash-subhead">By status</h3>
                    <div className="dash-chips">
                      {usage.byStatus.map((band) => (
                        <span key={band.band} className="dash-chip" data-status-band={band.band}>
                          {band.band} <strong>{band.calls}</strong>
                        </span>
                      ))}
                    </div>
                    <h3 className="dash-subhead">Busiest endpoints</h3>
                    <ul className="dash-table" data-usage-endpoints>
                      {usage.endpoints.slice(0, 8).map((endpoint) => (
                        <li key={`${endpoint.method} ${endpoint.path}`}>
                          <span className="dash-method">{endpoint.method}</span>
                          <span className="dash-path dash-mono">{endpoint.path}</span>
                          <span className="dash-num">{endpoint.calls}</span>
                        </li>
                      ))}
                    </ul>
                    <h3 className="dash-subhead">By key prefix</h3>
                    <ul className="dash-table" data-usage-keys>
                      {usage.keys.map((entry) => (
                        <li key={entry.key_prefix}>
                          <span className="dash-path dash-mono">{entry.key_prefix}…</span>
                          <span className="dash-num">{entry.calls}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )
              ) : (
                <p className="dev-error" role="alert">
                  {usageRead.ok
                    ? ""
                    : usageRead.reason === "not_configured"
                      ? "Account storage is not configured on this deployment, so there is no usage to read."
                      : "The usage store answered with a failure. Nothing here is being shown as zero."}
                </p>
              )}
            </CardContent>
          </Card>

          <Card data-dashboard-card="allowance">
            <CardHeader>
              <CardTitle>Allowance</CardTitle>
              <CardDescription>The published free tiers this account spends against.</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="dash-allowance">
                {ALLOWANCE_LINES.map((line) => (
                  <div key={line.label}>
                    <dt>{line.label}</dt>
                    <dd>{line.value}</dd>
                  </div>
                ))}
              </dl>
              <p className="dash-muted">
                Remaining calls today are not shown because the counters live in Worker isolate memory; see{" "}
                <Link href="/developers/resources">every resource and its allowance</Link>.
              </p>
            </CardContent>
          </Card>

          <Card data-dashboard-card="claimed-wallet">
            <CardHeader>
              <CardTitle>Claimed wallet</CardTitle>
              <CardDescription>The wallet that signed a claim for this key, if any.</CardDescription>
            </CardHeader>
            <CardContent>
              {account.claimed && account.owner ? (
                <>
                  <p className="dash-wallet dash-mono" data-claimed-wallet={account.owner}>
                    {account.owner}
                  </p>
                  <p className="dash-muted">
                    Claimed {account.claimedAt ? formatNzt(account.claimedAt) : "at an unrecorded time"}. The claim
                    binds a wallet to this key; it does not move funds and is not a second account.
                  </p>
                </>
              ) : (
                <>
                  <p className="dash-empty" data-claimed-wallet="none">
                    No wallet has claimed this key. It works anonymously; claiming is optional.
                  </p>
                  <div className="dash-actions">
                    <Link className="dev-btn dev-btn-primary" href="/developers/apps">
                      Claim it with a wallet
                    </Link>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card data-dashboard-card="apps">
            <CardHeader>
              <CardTitle>Apps</CardTitle>
              <CardDescription>
                {counts.active} active, {counts.revoked} revoked across the properties
                {appsRead.ok ? "" : " (the app records could not be read just now)"}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="dash-apps">
                {appsByProperty(apps)
                  .filter(({ apps: held }) => held.length > 0)
                  .map(({ property: entry, apps: held }) => (
                    <li key={entry.id} data-app-property={entry.id}>
                      <span className="dash-app-property">{entry.label}</span>
                      {held.map((app) => (
                        <span key={app.id} className="dash-app" data-app-id={app.id}>
                          <span className="dash-mono">{app.key_prefix}…</span> {app.name}
                          {app.revoked_at ? <Badge variant="outline">revoked</Badge> : null}
                        </span>
                      ))}
                    </li>
                  ))}
                {apps.length === 0 ? (
                  <li data-app-empty>
                    <span className="dash-muted">No app records yet.</span>
                  </li>
                ) : null}
              </ul>
              <div className="dash-actions">
                <Link className="dev-btn" href="/developers/apps">
                  Manage apps and keys
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      <section className="dev-section" aria-label="Offers">
        <h2 className="dev-section-title">Offers on {property?.label ?? shownProperty ?? account.property}</h2>
        <p className="dash-muted dash-offer-note">{OFFER_MARKET_NOTE}</p>
        {offers.length === 0 ? (
          <Card>
            <CardContent>
              <p className="dash-empty">
                {property?.label ?? shownProperty ?? account.property} has nothing on offer today: no paid plan, no
                featured slot for sale. An empty list is the honest answer rather than an invented upgrade.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="dash-grid">
            {offers.map((offer) => (
              <Card key={offer.id} data-offer={offer.id}>
                <CardHeader>
                  <CardTitle>{offer.title}</CardTitle>
                  <CardDescription>{offer.exchange}</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="dash-offer-meta">
                    <Badge variant="secondary">{offer.price}</Badge>
                    {offer.conversion ? <span className="dash-muted">Taken when: {offer.conversion}</span> : null}
                  </div>
                  {offerCounters.ok ? (
                    <OfferCounts
                      offerId={offer.id}
                      initial={offerCounters.value[offer.id] ?? { clicks: 0, conversions: 0 }}
                      readHref={offer.href}
                    />
                  ) : (
                    <p className="dash-muted" data-offer-counts="unavailable">
                      Clicks and conversions could not be read just now; they are not being shown as zero.
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        <details className="dash-more-offers">
          <summary>Offers on the other properties</summary>
          <ul className="dash-table">
            {otherOffers.map((entry) => (
              <li key={entry.property.id} data-other-offer-property={entry.property.id}>
                <span>{entry.property.label}</span>
                <span className="dash-muted">
                  {entry.offers.length === 0
                    ? "nothing on offer"
                    : entry.offers.map((offer) => `${offer.title} (${offer.price})`).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <Collected />

      <footer className="dash-foot">
        <span className="dash-muted">
          Account {account.id} · created {formatNzt(account.createdAt)}
          {account.rotatedAt ? ` · key rotated ${formatNzt(account.rotatedAt)}` : ""}
          {account.revokedAt ? ` · revoked ${formatNzt(account.revokedAt)}` : ""}
        </span>
      </footer>
    </>
  );
}

/** What is collected and why, stated on every state of the page. */
function Collected() {
  return (
    <section className="dev-section" aria-labelledby="dash-collected">
      <h2 id="dash-collected" className="dev-section-title">
        What is collected, and why
      </h2>
      <div className="dev-card">
        <dl className="dash-collected">
          {SHOWN_COLLECTED.map((entry) => (
            <div key={entry.what}>
              <dt>{entry.what}</dt>
              <dd>{entry.why}</dd>
            </div>
          ))}
        </dl>
        <p className="dash-muted">
          Nothing is sold, and nothing asks for a contact address: the account is the key. Read the{" "}
          <Link href="/privacy">privacy note</Link> for the full record.
        </p>
      </div>
    </section>
  );
}
