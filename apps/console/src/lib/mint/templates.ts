/**
 * Working example source URLs for the mint wizard, with one-click fill.
 *
 * Every template is a keyless, public JSON endpoint the inspector can fetch inside its 256 KB / 5 second caps, so a
 * stranger can mint something real without finding a URL first. The list is short on purpose (3–5): each entry is a
 * different kind of data, not variants of the same API.
 */
export interface MintTemplate {
  id: string;
  label: string;
  source: string;
  url: string;
  what: string;
}

export const MINT_TEMPLATES: readonly MintTemplate[] = [
  {
    id: "weather",
    label: "Weather forecast",
    source: "Open-Meteo",
    url: "https://api.open-meteo.com/v1/forecast?latitude=52.52&longitude=13.41",
    what: "Current weather for Berlin as JSON — no API key.",
  },
  {
    id: "fx",
    label: "Exchange rate",
    source: "Frankfurter",
    url: "https://api.frankfurter.dev/v1/latest?from=NZD&to=USD",
    what: "NZD to USD reference rate — daily ECB data, no key.",
  },
  {
    id: "quakes",
    label: "Earthquake feed",
    source: "USGS",
    url: "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&limit=1",
    what: "Latest earthquake as GeoJSON, one event per call.",
  },
  {
    id: "github",
    label: "Repository metadata",
    source: "GitHub REST API",
    url: "https://api.github.com/repos/base-buzz/paystage",
    what: "Public repo stats for paystage via the GitHub API.",
  },
];
