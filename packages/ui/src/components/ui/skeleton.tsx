import { cn } from "cn"

/** `shape="card"` gives the placeholder a card's rounded corners (shells round, data square). */
function Skeleton({ className, shape = "block", ...props }: React.ComponentProps<"div"> & { shape?: "block" | "card" }) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-none bg-muted motion-reduce:animate-none", shape === "card" && "rounded-2xl", className)}
      {...props}
    />
  )
}

export { Skeleton }
