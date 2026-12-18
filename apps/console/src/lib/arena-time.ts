/**
 * New Zealand local time for the arena's evidence layer.
 *
 * The operator's rule is NZ time only (2026-12-04 and 2026-12-05): compute the zone, never add hours by hand. These are
 * browser-safe and server-safe, so the live strip, the panel stamps and `ArenaPulse` all print the same clock.
 */
export function nzClock(ms: number): string {
  return new Intl.DateTimeFormat("en-NZ", {
    timeZone: "Pacific/Auckland",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

/** `NZDT` in daylight saving, `NZST` outside it — read from ICU rather than guessed from the month. */
export function nzZone(ms: number): "NZDT" | "NZST" {
  const part = new Intl.DateTimeFormat("en-NZ", { timeZone: "Pacific/Auckland", timeZoneName: "short" })
    .formatToParts(new Date(ms))
    .find((entry) => entry.type === "timeZoneName")?.value;
  return part === "NZST" ? "NZST" : "NZDT";
}

/** `2026-12-13 20:34 NZDT` — the full stamp for titles and the footer. */
export function nzStamp(ms: number): string {
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Pacific/Auckland",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
  return `${date} ${nzClock(ms).slice(0, 5)} ${nzZone(ms)}`;
}
