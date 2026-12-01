import * as React from "react";

/**
 * shadcn's Button contract (`variant` / `size` / `className`) without `class-variance-authority`.
 *
 * `class-variance-authority` last published 24 months ago and `clsx` 31 months ago (checked with `scripts/npm-check.mjs`, both exit 2 on
 * staleness). Two string maps do the same job with no dependency, and the variant names stay identical so a later migration is a copy-paste.
 */
type Variant = "default" | "outline" | "ghost" | "secondary";
type Size = "default" | "sm" | "icon";

const VARIANTS: Record<Variant, string> = {
  default: "btn btn-primary",
  outline: "btn btn-outline",
  ghost: "btn btn-ghost",
  secondary: "btn btn-secondary",
};
const SIZES: Record<Size, string> = { default: "", sm: "btn-sm", icon: "btn-icon" };

const Button = React.forwardRef<HTMLButtonElement, React.ComponentProps<"button"> & { variant?: Variant; size?: Size }>(
  ({ className = "", variant = "default", size = "default", ...props }, ref) => (
    <button ref={ref} data-slot="button" className={`${VARIANTS[variant]} ${SIZES[size]} ${className}`} {...props} />
  ),
);
Button.displayName = "Button";
export { Button };
