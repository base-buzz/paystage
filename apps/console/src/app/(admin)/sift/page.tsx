import { redirect } from "next/navigation";

/**
 * `/sift` is a doorway, not a page.
 *
 * The dashboard is three pages — `/sift/prospects` (the researched targets), `/sift/sellers` (the market), `/sift/costs` — and there was no
 * index here, so an operator who followed the admin host's own redirect or typed the obvious URL got a **404 after signing in**
 * (2026-12-10). The gate returns 401 before the 404 for an unauthenticated caller, which is why the missing page hid behind the auth check.
 */
export default function SiftIndexPage(): never {
  redirect("/sift/prospects");
}
