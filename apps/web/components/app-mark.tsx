import { cn } from "cn";

/** The Apotheosis mark: an ascending peak with a point of light above it. Static copy for the favicon and docs: app/icon.svg. */
export function AppMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md bg-brand text-brand-foreground",
        className
      )}
    >
      <svg viewBox="0 0 16 16" fill="none" className="size-3.5">
        <path d="M3 12.5 8 6l5 6.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="8" cy="2.75" r="1.25" fill="currentColor" />
      </svg>
    </span>
  );
}
