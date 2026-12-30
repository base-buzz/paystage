/**
 * Catalogue entry for the Tarrant County, TX source module.
 *
 * `catalogue.json` is the single source of truth; its shape is the
 * recordseal.catalogue / catalogue.v1 row from row #2182. The same object is
 * re-exported here for module consumers.
 */

import { readFileSync } from "node:fs";

const catalogueUrl = new URL("./catalogue.json", import.meta.url);

export const CATALOGUE_ENTRY = JSON.parse(readFileSync(catalogueUrl, "utf8"));

export default CATALOGUE_ENTRY;
