import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * shadcn's Badge, without `class-variance-authority` (the same reasoning as `ui/button`: cva is
 * 24 months stale on `npm-check`, and two string maps do the job).
 */
type Variant = "default" | "secondary" | "outline" | "destructive";

const VARIANTS: Record<Variant, string> = {
  default: "dash-badge dash-badge-default",
  secondary: "dash-badge dash-badge-secondary",
  outline: "dash-badge dash-badge-outline",
  destructive: "dash-badge dash-badge-destructive",
};

const Badge = ({ className, variant = "default", ...props }: React.ComponentProps<"span"> & { variant?: Variant }) => (
  <span data-slot="badge" className={cn(VARIANTS[variant], className)} {...props} />
);

export { Badge };
