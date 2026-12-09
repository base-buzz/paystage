import seasonJson from "@/lib/season.json";
import type { FeaturedSlot, SeasonConfig } from "@/lib/board-model";

/**
 * 402board's season settings, in one committed JSON file.
 *
 * The season is **data, not a constant**: `season.json` holds the start instant and the length, and
 * `deriveSeason()` in `board-model.ts` computes the countdown and the close from those two fields. Season 2
 * therefore starts with an edit to this file — a new `id`, `name` and `startsOn` — not a code change.
 *
 * The committed file is parsed rather than cast, so a malformed date fails the build instead of rendering
 * `NaN` as a countdown. `featured` is the one manual write: an operator commits the winner here at the
 * season close, which is the smallest honest thing until a writable settings store exists.
 */
export function parseSeason(value: unknown): SeasonConfig {
  if (value === null || typeof value !== "object") throw new Error("season.json must be an object");
  const raw = value as Record<string, unknown>;

  const text = (key: string): string => {
    const entry = raw[key];
    if (typeof entry !== "string" || entry.trim() === "") {
      throw new Error(`season.json: "${key}" must be a non-empty string`);
    }
    return entry;
  };

  const startsOn = text("startsOn");
  const startsAt = Date.parse(startsOn);
  if (!Number.isFinite(startsAt)) throw new Error(`season.json: "startsOn" is not a readable instant (${startsOn})`);

  const lengthDays = raw.lengthDays;
  if (typeof lengthDays !== "number" || !Number.isFinite(lengthDays) || lengthDays <= 0) {
    throw new Error('season.json: "lengthDays" must be a positive number');
  }

  const featured = raw.featured;
  if (featured !== null && featured !== undefined && typeof featured !== "object") {
    throw new Error('season.json: "featured" must be null or an object');
  }
  let parsedFeatured: FeaturedSlot | null = null;
  if (featured && typeof featured === "object") {
    const slot = featured as Record<string, unknown>;
    const field = (key: string): string => {
      const entry = slot[key];
      if (typeof entry !== "string" || entry.trim() === "") {
        throw new Error(`season.json: featured.${key} must be a non-empty string`);
      }
      return entry;
    };
    parsedFeatured = { seasonId: field("seasonId"), host: field("host"), setOn: field("setOn") };
  }

  return {
    id: text("id"),
    name: text("name"),
    startsOn,
    lengthDays,
    prize: text("prize"),
    featured: parsedFeatured,
  };
}

/** The parsed settings both board surfaces read. A bad file is a build failure, not a silent zero. */
export const SEASON = parseSeason(seasonJson);
