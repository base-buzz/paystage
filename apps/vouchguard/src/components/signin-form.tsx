"use client";

import { useState } from "react";
import { Mail } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The request half of sign-in (#607).
 *
 * The address is posted to `/api/auth/magic-link` and is not kept anywhere in the browser — no state, no storage — and
 * the message the server sends back is used verbatim, because it is written to be the same for every address. A failure
 * always names why nothing was sent.
 */
export function SignInForm() {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "sent" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const email = String(form.get("email") ?? "");
    setPending(true);
    setStatus({ kind: "idle", message: "" });
    try {
      const response = await fetch("/api/auth/magic-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const body = (await response.json()) as { message?: unknown; error?: unknown };
      const message = typeof body.message === "string" ? body.message : "Sign-in failed. Nothing was sent.";
      if (response.ok) {
        setStatus({ kind: "sent", message });
        formElement.reset();
      } else {
        setStatus({ kind: "error", message });
      }
    } catch {
      setStatus({
        kind: "error",
        message: "The sign-in request could not be sent. Check the connection and try again — nothing was sent.",
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="email">Email address</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          disabled={pending}
        />
        <p className="text-xs leading-relaxed text-muted">
          We mail a one-use link. No password, and the address is stored only as a salted hash.
        </p>
      </div>
      <Button type="submit" disabled={pending} className="w-full">
        <Mail aria-hidden="true" />
        {pending ? "Sending…" : "Email me a sign-in link"}
      </Button>
      {status.kind !== "idle" ? (
        <p
          role="status"
          aria-live="polite"
          className={
            status.kind === "error"
              ? "rounded-md border border-red/30 bg-red/5 px-3 py-2 text-sm text-ink"
              : "rounded-md border border-active/30 bg-active/5 px-3 py-2 text-sm text-ink"
          }
        >
          {status.message}
        </p>
      ) : null}
    </form>
  );
}
