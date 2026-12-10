import * as React from "react"
import { ChevronDownIcon } from "lucide-react"
import { cn } from "cn"

/**
 * A styled native <select>: matches Input/Button sizing and gets the OS
 * picker (dark via `color-scheme`) for free. Use the base-ui Select when you
 * need custom option rendering.
 */
function NativeSelect({
  className,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"select">, "size"> & { size?: "default" | "sm" | "xs" }) {
  return (
    <div data-slot="native-select-wrapper" className="relative inline-flex w-fit">
      <select
        data-slot="native-select"
        data-size={size}
        className={cn(
          "h-8 w-full min-w-0 appearance-none rounded-lg border border-input bg-transparent py-1 pr-7 pl-2.5 text-sm transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-[size=sm]:h-7 data-[size=xs]:h-6 data-[size=xs]:rounded-md data-[size=xs]:pl-2 data-[size=xs]:text-xs dark:hover:bg-accent",
          className
        )}
        {...props}
      />
      <ChevronDownIcon
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
}

export { NativeSelect }
