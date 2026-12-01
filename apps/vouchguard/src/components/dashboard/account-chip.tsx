"use client";

import { ChevronDown, KeyRound, LogOut, UserRound } from "lucide-react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * The account control (#607).
 *
 * Signed out it is the same labelled demo chip as before — "Demo account · not signed in" in the trigger itself, so the
 * label cannot be missed by not opening the menu. Signed in it is **not** a dropdown: it shows the account state and a
 * POST form that clears the cookie. Sign-out is a write, so it is a button, not a link a prefetcher can fire.
 */
export function AccountChip({ signedIn = false }: { signedIn?: boolean }) {
  if (signedIn) {
    return (
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-2 rounded-full border border-ink/10 bg-paper py-1 pl-1 pr-3 shadow-sm">
          <Avatar className="h-8 w-8">
            <AvatarFallback>·</AvatarFallback>
          </Avatar>
          <span className="hidden flex-col leading-tight sm:flex">
            <span className="text-xs font-semibold text-ink">Signed in</span>
            <span className="text-[10px] font-medium uppercase tracking-wider text-muted">your passes only</span>
          </span>
        </div>
        <form action="/api/auth/sign-out" method="post">
          <button
            type="submit"
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold text-muted transition-colors hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep"
          >
            <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
            Sign out
          </button>
        </form>
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-2 rounded-full border border-ink/10 bg-paper py-1 pl-1 pr-2.5 text-left shadow-sm outline-none transition-colors hover:bg-ink/[0.03] focus-visible:ring-2 focus-visible:ring-deep">
        <Avatar className="h-8 w-8">
          <AvatarFallback>D</AvatarFallback>
        </Avatar>
        <span className="hidden flex-col leading-tight sm:flex">
          <span className="text-xs font-semibold text-ink">Demo account</span>
          <span className="text-[10px] font-medium uppercase tracking-wider text-muted">not signed in</span>
        </span>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>
          <span className="block text-sm">Demo account</span>
          <span className="block text-xs font-normal text-muted">No account is signed in.</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>
          <UserRound className="h-4 w-4" />
          Profile
        </DropdownMenuItem>
        <DropdownMenuItem disabled>
          <KeyRound className="h-4 w-4" />
          Sign in from the dashboard card
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>
          <LogOut className="h-4 w-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
