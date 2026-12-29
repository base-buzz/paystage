import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * shadcn's Card, on the console's own tokens.
 *
 * The shadcn source styles the card with Tailwind utilities (`rounded-xl border bg-card
 * text-card-foreground shadow-sm`). Tailwind is compiled in this app, but its default theme
 * has no `card` colour, so a copied shadcn class would render an unstyled box. These components
 * keep shadcn's contract exactly — `Card`, `CardHeader`, `CardTitle`, `CardDescription`,
 * `CardContent`, `CardFooter`, every one carrying its `data-slot` — and map the styling onto
 * the `dev-*` classes the developer screens already use, so one surface has one look.
 */
const Card = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="card" className={cn("dev-card", "dash-card", className)} {...props} />
);

const CardHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="card-header" className={cn("dash-card-header", className)} {...props} />
);

const CardTitle = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="card-title" className={cn("dash-card-title", className)} {...props} />
);

const CardDescription = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="card-description" className={cn("dash-card-description", className)} {...props} />
);

const CardContent = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="card-content" className={cn("dash-card-content", className)} {...props} />
);

const CardFooter = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div data-slot="card-footer" className={cn("dash-card-footer", className)} {...props} />
);

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };
