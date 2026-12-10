import { DbBrowser } from "@/components/db-browser";
import { PageShell } from "@/components/page-shell";

export default function DbPage() {
  return (
    <PageShell title="Database" description="Browse and query the local SQLite store" dateRange={false}>
      <DbBrowser />
    </PageShell>
  );
}
