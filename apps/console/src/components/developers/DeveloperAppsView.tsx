"use client";

import { useState } from "react";

import {
  MAX_APP_NAME_LENGTH,
  groupAppsByProperty,
  type DeveloperApp,
  type DeveloperPropertyId,
} from "@/lib/developer-program";

export interface DeveloperAppsViewProps {
  storage: "ok" | "not_configured" | "unavailable";
  address: string | null;
  isMember: boolean;
  initialApps: DeveloperApp[];
}

interface CreatedKey {
  name: string;
  property: string;
  key: string;
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function errorSentence(code: string, status: number): string {
  switch (code) {
    case "not_configured":
      return "App storage is not configured on this deployment, so nothing was saved.";
    case "not_a_member":
      return "This wallet has no membership row yet. Join with one signature first.";
    case "unauthorized":
    case "session_unconfigured":
      return "Your wallet session is missing or has expired. Sign in again to continue.";
    case "invalid_name":
      return `Give the app a name between 1 and ${MAX_APP_NAME_LENGTH} characters.`;
    case "invalid_property":
      return "Choose one of the developer properties.";
    case "conflict":
      return "That app record id already exists, so nothing was changed. Try again.";
    case "not_found":
      return "That app record does not exist for this wallet, or is already gone.";
    default:
      return `The request failed (HTTP ${status}). Nothing was changed.`;
  }
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const data = await res.json();
    return data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The apps screen: one section per property, the caller's own keys, and a revoke button per app. */
export function DeveloperAppsView({ storage, address, isMember, initialApps }: DeveloperAppsViewProps) {
  const [apps, setApps] = useState<DeveloperApp[]>(initialApps);
  const [names, setNames] = useState<Record<string, string>>({});
  const [busyProperty, setBusyProperty] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedKey | null>(null);

  if (!address) {
    return (
      <div className="dev-card">
        <h2>Sign in with your wallet</h2>
        <p>
          App records belong to the wallet that signed in. Connect a wallet and sign one message to join the
          developer program — there is no form and no second account.
        </p>
        <div className="dev-actions">
          <a className="dev-btn dev-btn-primary" href="/developers">
            Join or sign in
          </a>
          <a className="dev-btn" href="/developers/resources">
            View resources
          </a>
        </div>
      </div>
    );
  }

  if (storage !== "ok") {
    return (
      <div className="dev-card">
        <h2>App storage is not available</h2>
        <p>
          {storage === "not_configured"
            ? "Membership and app records need server-side storage, and this deployment has no database configured. Nothing can be created or listed here until it is."
            : "The membership and app records could not be read just now. That is a failure on our side, not an empty list — nothing here is being shown as if it did not exist."}
        </p>
        <div className="dev-actions">
          <a className="dev-btn" href="/developers/resources">
            View resources
          </a>
        </div>
      </div>
    );
  }

  if (!isMember) {
    return (
      <div className="dev-card">
        <h2>Not a member yet</h2>
        <p>
          Wallet <code className="dev-mono">{address}</code> is signed in, but this server has no membership row
          for it. Membership is stored against the address, not inferred from the cookie. Joining takes one
          signature.
        </p>
        <div className="dev-actions">
          <a className="dev-btn dev-btn-primary" href="/developers">
            Join the developer program
          </a>
        </div>
      </div>
    );
  }

  async function createApp(event: React.FormEvent<HTMLFormElement>, property: DeveloperPropertyId) {
    event.preventDefault();
    const name = (names[property] ?? "").trim();
    if (name.length === 0) {
      setError(`Give the app a name between 1 and ${MAX_APP_NAME_LENGTH} characters.`);
      return;
    }
    setBusyProperty(property);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/developers/apps", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ property, name }),
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(errorSentence(typeof data.error === "string" ? data.error : "", res.status));
        return;
      }
      const app = data.app as DeveloperApp | undefined;
      const key = typeof data.key === "string" ? data.key : null;
      if (!app || !key) {
        setError("The app record was created but the response was incomplete. Reload the list before retrying.");
        return;
      }
      setApps((current) => [app, ...current]);
      setNames((current) => ({ ...current, [property]: "" }));
      setCreated({ name: app.name, property: app.property, key });
      setNotice(`${app.name} created on ${app.property} with key prefix ${app.key_prefix}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyProperty(null);
    }
  }

  async function revokeApp(app: DeveloperApp) {
    setBusyId(app.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/developers/apps/${encodeURIComponent(app.id)}/revoke`, {
        method: "POST",
        credentials: "include",
      });
      const data = await readJson(res);
      if (!res.ok) {
        setError(errorSentence(typeof data.error === "string" ? data.error : "", res.status));
        return;
      }
      const updated = data.app as DeveloperApp | undefined;
      if (updated) {
        setApps((current) => current.map((candidate) => (candidate.id === updated.id ? updated : candidate)));
      }
      setNotice(`${app.name} is revoked. The record stays listed with its revoke date.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  const grouped = groupAppsByProperty(apps);

  return (
    <>
      <div className="dev-account">
        <span>Signed in as</span>
        <code className="dev-mono" title={address}>
          {shortAddress(address)}
        </code>
        <span>· developer member</span>
      </div>

      {created ? (
        <div className="dev-success" role="status">
          <strong>New key for {created.name} on {created.property}</strong>
          <code className="dev-key">{created.key}</code>
          <p className="dev-note">
            Copy this key now. Only its SHA-256 hash is stored server-side, so it cannot be shown again. Revoking the
            app ends it.
          </p>
          <div className="dev-actions">
            <button
              type="button"
              className="dev-btn dev-btn-sm"
              onClick={() => {
                void (async () => {
                  try {
                    await navigator.clipboard.writeText(created.key);
                  } catch {
                    /* selection works when the clipboard is blocked */
                  }
                })();
              }}
            >
              Copy key
            </button>
            <button type="button" className="dev-btn dev-btn-sm" onClick={() => setCreated(null)}>
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {notice ? (
        <p className="dev-success" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="dev-error" role="alert">
          {error}
        </p>
      ) : null}

      {grouped.map(({ property, apps: propertyApps }) => (
        <section
          key={property.id}
          className="dev-property"
          aria-labelledby={`dev-property-${property.id}`}
          data-property={property.id}
        >
          <div className="dev-property-head">
            <h2 id={`dev-property-${property.id}`}>{property.label}</h2>
            <code className="dev-property-host">{property.id}</code>
          </div>
          <div className="dev-card">
            <form className="dev-form" onSubmit={(event) => createApp(event, property.id)}>
              <div className="dev-field">
                <label htmlFor={`dev-app-name-${property.id}`}>New app name on {property.id}</label>
                <input
                  id={`dev-app-name-${property.id}`}
                  className="dev-input"
                  type="text"
                  name="name"
                  required
                  maxLength={MAX_APP_NAME_LENGTH}
                  autoComplete="off"
                  placeholder="e.g. checkout-agent"
                  value={names[property.id] ?? ""}
                  onChange={(event) =>
                    setNames((current) => ({ ...current, [property.id]: event.target.value }))
                  }
                  disabled={busyProperty === property.id}
                />
              </div>
              <button
                type="submit"
                className="dev-btn dev-btn-primary"
                disabled={busyProperty === property.id}
              >
                {busyProperty === property.id ? "Creating…" : "Create app"}
              </button>
            </form>

            {propertyApps.length === 0 ? (
              <p className="dev-empty">No apps on this property yet.</p>
            ) : (
              <ul className="dev-app-list">
                {propertyApps.map((app) => {
                  const revoked = Boolean(app.revoked_at);
                  return (
                    <li key={app.id} className={revoked ? "dev-app is-revoked" : "dev-app"} data-app={app.id}>
                      <div className="dev-app-top">
                        <h3 className="dev-app-name">{app.name}</h3>
                        <span className={revoked ? "dev-status dev-status-revoked" : "dev-status dev-status-active"}>
                          {revoked ? "revoked" : "active"}
                        </span>
                      </div>
                      <p className="dev-app-meta">
                        <span>key {app.key_prefix}…</span>
                        <span>id {app.id}</span>
                        <span>created {app.created_at.slice(0, 10)}</span>
                        {revoked && app.revoked_at ? (
                          <span>revoked {app.revoked_at.slice(0, 10)}</span>
                        ) : null}
                      </p>
                      {!revoked ? (
                        <div className="dev-actions" style={{ marginTop: 10 }}>
                          <button
                            type="button"
                            className="dev-btn dev-btn-sm"
                            onClick={() => revokeApp(app)}
                            disabled={busyId === app.id}
                          >
                            {busyId === app.id ? "Revoking…" : "Revoke"}
                          </button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      ))}
    </>
  );
}
