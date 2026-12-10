import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const listVariants = cva("flex flex-col divide-y", {
  variants: {
    variant: {
      /** Standalone: a bordered surface, like a Card. */
      default: "overflow-hidden rounded-xl border bg-card",
      /** Inside a Card's content: dividers only, rows align with the card padding. */
      flush: "-my-3 [&>[data-slot=list-item]]:px-0",
    },
  },
  defaultVariants: { variant: "default" },
})

/** Dense divided rows: the default way to show a collection of records. */
function List({
  className,
  variant,
  ...props
}: React.ComponentProps<"ul"> & VariantProps<typeof listVariants>) {
  return <ul data-slot="list" className={cn(listVariants({ variant }), className)} {...props} />
}

function ListItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="list-item"
      className={cn("flex min-w-0 flex-col gap-1.5 px-4 py-3", className)}
      {...props}
    />
  )
}

export { List, ListItem, listVariants }
