/**
 * Catalogue entry for Cook County, IL in the catalogue.v1 row shape
 * (apps/recordseal/catalog/catalogue.v1.schema.json, row #2182).
 *
 * catalogue.json is the single source of truth; the same object is
 * re-exported here for module consumers.
 */

import { readFileSync } from "node:fs";

const catalogueUrl = new URL("./catalogue.json", import.meta.url);

export const CATALOGUE_ENTRY = JSON.parse(readFileSync(catalogueUrl, "utf8"));

export default CATALOGUE_ENTRY;
