import * as React from "react";

import { cn } from "@/lib/utils";

/** shadcn's Separator: a rule that is decorative unless it is the one thing splitting content. */
const Separator = ({
  className,
  orientation = "horizontal",
  decorative = true,
  ...props
}: React.ComponentProps<"div"> & { orientation?: "horizontal" | "vertical"; decorative?: boolean }) => (
  <div
    data-slot="separator"
    role={decorative ? "none" : "separator"}
    aria-orientation={decorative ? undefined : orientation}
    data-orientation={orientation}
    className={cn("dash-separator", orientation === "vertical" && "dash-separator-vertical", className)}
    {...props}
  />
);

export { Separator };
