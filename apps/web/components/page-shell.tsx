import { Suspense, type ReactNode } from "react";

import { AskClaudeButton } from "@/components/ask-claude-button";
import { DateRangePicker } from "@/components/date-range-picker";
import { buttonVariants } from "@/components/ui/button";

interface PageShellProps {
  title: string;
  /** One muted line beside the title: what the page shows, or a live summary. */
  description?: ReactNode;
  /** Page-specific controls, placed before the shared ones. */
  actions?: ReactNode;
  /** Show the URL-backed date range picker. Turn off on pages that ignore `?since=&until=`. */
  dateRange?: boolean;
  children: ReactNode;
}

/**
 * Shared chrome for every dashboard route: a sticky header with the title,
 * optional description and actions, the URL-backed date range picker, and the
 * "Ask Claude about this page" entry point (B7).
 *
 * DateRangePicker reads useSearchParams(), which opts a page out of static
 * rendering unless wrapped in Suspense. The fallback below is what a static
 * shell shows for the instant before the client component hydrates.
 */
export function PageShell({ title, description, actions, dateRange = true, children }: PageShellProps) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b bg-background/90 backdrop-blur">
        <div className="mx-auto flex min-h-14 w-full max-w-screen-2xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 md:px-6">
          <div className="flex min-w-0 items-baseline gap-3">
            <h1 className="shrink-0 text-xl font-semibold tracking-tight">{title}</h1>
            {description && (
              <p className="hidden truncate text-sm text-muted-foreground sm:block">{description}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            {dateRange && (
              <Suspense
                fallback={
                  <span className={buttonVariants({ variant: "outline", size: "sm" })}>Last 24 hours</span>
                }
              >
                <DateRangePicker />
              </Suspense>
            )}
            <AskClaudeButton />
          </div>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-screen-2xl flex-1 flex-col px-4 py-6 md:px-6">{children}</div>
    </div>
  );
}
