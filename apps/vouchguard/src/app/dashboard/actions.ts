"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth";
import { buildPkpass, issuePass } from "@/lib/passes";

/**
 * The dashboard's only write (#607).
 *
 * It reads the session itself rather than accepting an owner from the form, so the row's `owner_id` cannot be chosen by
 * the caller. A failure redirects with its **code**, and the page turns that code into a sentence — a server action that
 * silently does nothing is exactly the no-op this lane bans.
 */
export async function issuePassAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/signin?error=sign-in-required");

  const result = await issuePass(session, {
    maxPerCallUsdc: formData.get("max_per_call_usdc"),
    maxPerDayUsdc: formData.get("max_per_day_usdc"),
    expiresAt: formData.get("expires_at"),
    payees: formData.get("payees"),
  });

  if (!result.ok) {
    // Carry the machine detail beside the fixed sentence, so the next failure names its own status and code.
    const params = new URLSearchParams({ error: result.reason });
    if (result.detail) params.set("detail", result.detail);
    redirect(`/dashboard?${params.toString()}`);
  }

  // The signer is a named stub today (see `buildPkpass`); the row is real either way, and the page says which half is.
  const pkpass = buildPkpass(result.pass);
  revalidatePath("/dashboard");
  redirect(
    `/dashboard?issued=${encodeURIComponent(result.pass.id)}&card=${pkpass ? "ready" : "unavailable"}`,
  );
}
