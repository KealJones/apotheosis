import { Skeleton } from "@/components/ui/skeleton";
import { List, ListItem } from "@/components/ui/list";

/** Placeholder rows shaped like a List, shown while a client page fetches. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <List aria-busy aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <ListItem key={i} className="gap-2">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-3 w-1/4" />
        </ListItem>
      ))}
    </List>
  );
}
