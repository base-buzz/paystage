import * as React from "react";

/** shadcn's Input, same API (`type`, `className`, forwarded props), styled by the app's own class. */
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(({ className = "", type = "text", ...props }, ref) => (
  <input ref={ref} type={type} data-slot="input" className={`input ${className}`} {...props} />
));
Input.displayName = "Input";
export { Input };
