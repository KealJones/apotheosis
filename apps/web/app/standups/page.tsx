'use client';

import { useState, useEffect, useCallback } from 'react';
import { ClipboardList, Plus, Search } from 'lucide-react';

import { PageShell } from '@/components/page-shell';
import { EmptyState } from '@/components/empty-state';
import { Markdown } from '@/components/markdown';
import { ListSkeleton } from '@/components/list-skeleton';
import { StandupDraftDialog } from '@/components/standup-draft-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { List, ListItem } from '@/components/ui/list';
import { listStandupsAction } from './actions';

interface Standup {
  date: string;
  yesterday: string | null;
  today: string | null;
  blockers: string | null;
  generated_at: string;
}

function Section({ label, text }: { label: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <Markdown text={text} />
    </div>
  );
}

export default function StandupsPage() {
  const [standups, setStandups] = useState<Standup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draftDialogOpen, setDraftDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // State updates happen in promise callbacks, never synchronously in the effect body.
  const fetchStandups = useCallback(
    () =>
      listStandupsAction(100, 0)
        .then((result) => {
          if (result.success && result.data) {
            setStandups(result.data.standups);
          } else {
            setError(result.error || 'Failed to load standups');
          }
        })
        .catch((err) => setError(err instanceof Error ? err.message : 'Unknown error'))
        .finally(() => setLoading(false)),
    []
  );

  useEffect(() => {
    fetchStandups();
  }, [fetchStandups]);

  const loadStandups = () => {
    setLoading(true);
    setError('');
    fetchStandups();
  };

  const filteredStandups = standups.filter((s) =>
    s.date.includes(searchQuery) ||
    s.today?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    s.blockers?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <PageShell
      title="Standups"
      description="Daily updates, newest first"
      dateRange={false}
      actions={
        <Button size="sm" onClick={() => setDraftDialogOpen(true)}>
          <Plus data-icon="inline-start" />
          Generate for date
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search standups"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-8"
          />
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {loading ? (
          <ListSkeleton rows={4} />
        ) : filteredStandups.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={searchQuery ? 'No standups match your search' : 'No standups yet'}
            description={searchQuery ? undefined : 'Generate one from captured activity to get started.'}
          />
        ) : (
          <List>
            {filteredStandups.map((standup) => (
              <ListItem key={standup.date} className="gap-3 py-4 md:grid md:grid-cols-[9rem_1fr] md:gap-6">
                <div className="flex items-baseline justify-between gap-2 md:flex-col md:justify-start md:gap-0.5">
                  <p className="text-sm font-medium tabular-nums">{standup.date}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Generated {new Date(standup.generated_at).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex min-w-0 flex-col gap-3">
                  {standup.today && <Section label="Today" text={standup.today} />}
                  {standup.blockers && <Section label="Blockers" text={standup.blockers} />}
                  {!standup.today && !standup.blockers && (
                    <p className="text-sm text-muted-foreground">Nothing logged for today or blockers.</p>
                  )}
                </div>
              </ListItem>
            ))}
          </List>
        )}
      </div>

      <StandupDraftDialog
        open={draftDialogOpen}
        onOpenChange={setDraftDialogOpen}
        onSuccess={loadStandups}
      />
    </PageShell>
  );
}
