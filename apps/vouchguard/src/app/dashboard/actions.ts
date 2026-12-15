"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth";
import { issuePass, pkpassReadiness, updatePass } from "@/lib/passes";
import { runtimeEnv } from "@/lib/runtime-env";

/**
 * The dashboard's writes (#607): issue a pass, and edit an active one (#1307).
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
    holderAddress: formData.get("holder_address"),
  });

  if (!result.ok) {
    // Carry the machine detail beside the fixed sentence, so the next failure names its own status and code.
    const params = new URLSearchParams({ error: result.reason });
    if (result.detail) params.set("detail", result.detail);
    redirect(`/dashboard?${params.toString()}`);
  }

  // Do not build the card just to decide whether one can be built: the four secrets answer that, and the
  // download route builds on demand. The page shows the named reason when they are not all set.
  const card = pkpassReadiness(await runtimeEnv());
  revalidatePath("/dashboard");
  redirect(
    `/dashboard?issued=${encodeURIComponent(result.pass.id)}&card=${card.ready ? "ready" : "unavailable"}`,
  );
}

/**
 * Edit an active pass owned by this session (#1307).
 *
 * The pass id comes from the form; the owner comes from the session only. A failure redirects to the pass page with
 * its named reason (and upstream machine detail when there is one), and success redirects with `edited=1` so the page
 * can say the next `.pkpass` download carries the new values.
 */
export async function updatePassAction(formData: FormData): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/signin?error=sign-in-required");

  const id = formData.get("id");
  const passId = typeof id === "string" ? id.trim() : "";
  const result = await updatePass(session, passId, {
    maxPerCallUsdc: formData.get("max_per_call_usdc"),
    maxPerDayUsdc: formData.get("max_per_day_usdc"),
    expiresAt: formData.get("expires_at"),
    payees: formData.get("payees"),
  });

  const target = passId ? `/dashboard/passes/${encodeURIComponent(passId)}` : "/dashboard";
  if (!result.ok) {
    const params = new URLSearchParams({ error: result.reason });
    if (result.detail) params.set("detail", result.detail);
    redirect(`${target}?${params.toString()}`);
  }

  revalidatePath("/dashboard");
  revalidatePath(`/dashboard/passes/${encodeURIComponent(result.pass.id)}`);
  redirect(`/dashboard/passes/${encodeURIComponent(result.pass.id)}?edited=1`);
}
