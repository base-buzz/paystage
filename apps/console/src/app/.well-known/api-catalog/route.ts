import { apiCatalogHeadResponse, apiCatalogResponse } from "@/lib/api-catalog";

/** `/.well-known/api-catalog` on paystage.xyz — RFC 9727 (#1268). */
export const dynamic = "force-static";

export function GET() {
  return apiCatalogResponse("paystage");
}

export function HEAD() {
  return apiCatalogHeadResponse("paystage");
}
