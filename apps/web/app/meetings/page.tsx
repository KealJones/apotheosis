'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Search, Users } from 'lucide-react';

import { PageShell } from '@/components/page-shell';
import { EmptyState } from '@/components/empty-state';
import { ListSkeleton } from '@/components/list-skeleton';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { List, ListItem } from '@/components/ui/list';
import { formatDateTime, formatDuration } from '@/lib/date';
import { listMeetingsAction } from './actions';

interface Meeting {
  id: number;
  title: string | null;
  start: string;
  duration_seconds: number | null;
  platform: string | null;
  has_summary: boolean;
  segment_count: number;
}

export default function MeetingsPage() {
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // State updates happen in promise callbacks, never synchronously in the effect body.
  const fetchMeetings = useCallback(
    () =>
      listMeetingsAction()
        .then((result) => {
          if (result.success && result.data) {
            setMeetings(result.data.meetings);
          } else {
            setError(result.error || 'Failed to load meetings');
          }
        })
        .catch((err) => setError(err instanceof Error ? err.message : 'Unknown error'))
        .finally(() => setLoading(false)),
    []
  );

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  const filteredMeetings = meetings.filter((m) =>
    m.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    m.platform?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <PageShell
      title="Meetings"
      description={loading ? undefined : `${meetings.length} most recent`}
      dateRange={false}
    >
      <div className="flex flex-col gap-4">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search meetings"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-8"
          />
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {loading ? (
          <ListSkeleton />
        ) : filteredMeetings.length === 0 ? (
          <EmptyState
            icon={Users}
            title={searchQuery ? 'No meetings match your search' : 'No meetings yet'}
            description={searchQuery ? undefined : 'Meetings appear here once the capture daemon records a call.'}
          />
        ) : (
          <List>
            {filteredMeetings.map((meeting) => {
              const duration = formatDuration(meeting.duration_seconds);
              return (
                <ListItem key={meeting.id} className="p-0">
                  <Link
                    href={`/meetings/${meeting.id}`}
                    className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-accent/50"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <p className="truncate text-sm font-medium">{meeting.title || 'Untitled meeting'}</p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {meeting.platform && <Badge variant="outline">{meeting.platform}</Badge>}
                        {meeting.has_summary && <Badge variant="secondary">Summary</Badge>}
                        <span className="tabular-nums">{meeting.segment_count} segments</span>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted-foreground tabular-nums">
                      <span className="text-foreground">{formatDateTime(meeting.start)}</span>
                      <span>{duration ?? '–'}</span>
                    </div>
                  </Link>
                </ListItem>
              );
            })}
          </List>
        )}
      </div>
    </PageShell>
  );
}
