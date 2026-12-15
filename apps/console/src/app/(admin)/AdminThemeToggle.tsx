"use client";

/**
 * A theme control for the admin host.
 *
 * The public header carries the only theme switch on `paystage.xyz`, and the admin shell hides that header — so without this the dashboard
 * inherited whatever the system said with no way to change it (2026-12-11). Same storage key and the same three states as the header, so the
 * choice is one preference across both hosts.
 */
import { useEffect, useState } from "react";

type Theme = "system" | "light" | "dark";
const KEY = "paystage.theme";

export function AdminThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    try {
      const stored = localStorage.getItem(KEY);
      if (stored === "light" || stored === "dark") setTheme(stored);
    } catch {
      // Private mode: the default is the system theme, which is what the button already shows.
    }
  }, []);

  function apply(next: Theme) {
    setTheme(next);
    const root = document.documentElement;
    if (next === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // Persisting is best-effort; the page still changes.
    }
  }

  return (
    <label className="inline-flex shrink-0 items-center gap-2 text-[11px] text-[var(--muted)]" title="Theme">
      <span className="uppercase tracking-wider">theme</span>
      <select
        value={theme}
        onChange={(e) => apply(e.target.value as Theme)}
        aria-label="Theme"
        className="max-w-[6.5rem] rounded-md border border-[var(--border)] bg-[var(--panel-2)] px-1.5 py-0.5 text-[11px] text-[var(--text)]"
      >
        <option value="system">system</option>
        <option value="light">light</option>
        <option value="dark">dark</option>
      </select>
    </label>
  );
}
