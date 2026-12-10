import { Skeleton } from "@/components/ui/skeleton";

/** Route-level fallback while a server page streams in: the PageShell frame with placeholder blocks. */
export default function Loading() {
  return (
    <div className="flex flex-1 flex-col" aria-busy aria-label="Loading">
      <div className="flex min-h-14 items-center border-b px-4 md:px-6">
        <Skeleton className="h-5 w-32" />
      </div>
      <div className="flex flex-col gap-4 px-4 py-6 md:px-6">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-22 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-72 rounded-xl" />
      </div>
    </div>
  );
}
