import names from "./product-names.json";

/**
 * #724 — the naming decision, in one place.
 *
 * Three published lists measure three different things, so the product is named **unclaimed property**
 * and never "unclaimed money": that phrase belongs to a municipal cheque list, not to the state-held
 * escheated-property list this product screens. The three names below are the only ones a page may use,
 * and `scripts/check-dataset-names.mjs` fails when a page uses the escheated name for a cheque dataset.
 */
export type ProductClass = {
  id: "escheated-property" | "uncashed-cheques" | "name-lookup";
  name: string;
  soldAs?: string;
  definition: string;
};

export const PRODUCT_NAME = names.productName;
export const PRODUCT_RULE = names.productRule;
export const PRODUCT_CLASSES = names.classes as ProductClass[];

export function productClass(id: ProductClass["id"]): ProductClass {
  const found = PRODUCT_CLASSES.find((entry) => entry.id === id);
  if (!found) throw new Error(`unknown product class: ${id}`);
  return found;
}
