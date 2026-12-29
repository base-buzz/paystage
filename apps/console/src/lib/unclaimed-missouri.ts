import manifest from "./unclaimed-missouri.generated.json";

/**
 * #1561 — Missouri's plain-GET unclaimed-property lookup is capped at 250 matches.
 *
 * The one browser-free state lookup exposes owner-level rows (Property#, owner Name, Full
 * Address, Amount, Co-Owner and an internal claim id) at 10 records per page, but its own
 * page says "Only the first 250 search result matches are listed." and page 26 is empty.
 * One surname search is not a full list: a cap-aware prefix partition narrows most buckets
 * below 250, but a token that prefixes the surname (e.g. Sm for Smith) matches every Smith
 * record, so the cap's tail cannot be reached and a complete list needs a bulk source.
 * The figures below are generated from `docs/state/unclaimed-missouri-2026-12-17.json`.
 */
export type MissouriLookup = typeof manifest;

export const MISSOURI_LOOKUP: MissouriLookup = manifest;
export const MISSOURI_GET_URL: string = manifest.url;
export const MISSOURI_PER_PAGE: number = manifest.per_page;
export const MISSOURI_PAGES_FOR_SMITH: number = manifest.pages_for_smith;
export const MISSOURI_MATCH_CAP: number = manifest.match_cap;
export const MISSOURI_CAP_SENTENCE: string = manifest.cap_sentence;
export const MISSOURI_PAGE_26_EMPTY: boolean = manifest.page_26_empty;
export const MISSOURI_FIELDS: readonly string[] = manifest.fields;
export const MISSOURI_SINGLE_SURNAME_IS_FULL_LIST: boolean = manifest.single_surname_search_is_full_list;
export const MISSOURI_PARTITION = manifest.partition;
