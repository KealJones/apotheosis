import Link from 'next/link';
import { CircleCheck } from 'lucide-react';

import { CommitmentRowActions } from '@/components/commitments/commitment-row-actions';
import { EmptyState } from '@/components/empty-state';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { List, ListItem } from '@/components/ui/list';
import type { TodoItem } from '@/lib/data';

interface TodoPanelProps {
  todos: TodoItem[];
  totalOpen: number;
}

/**
 * Today's To-Do card (C6/C8): the ranked, capped-at-7 list from `getTodoList`. Purely
 * presentational over server-fetched props: after a row action mutates the DB,
 * `CommitmentRowActions` calls `router.refresh()`, which re-runs `app/page.tsx` and passes
 * fresh `todos` back down; no client-side state to keep in sync here.
 */
export function TodoPanel({ todos, totalOpen }: TodoPanelProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>To-do</CardTitle>
        <CardDescription>
          {totalOpen} open across every source
          {todos.length < totalOpen ? `, top ${todos.length} shown` : ''}
        </CardDescription>
        <CardAction>
          <Link href="/commitments" className={buttonVariants({ variant: 'ghost', size: 'xs' })}>
            View all
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent>
        {todos.length === 0 ? (
          <EmptyState
            icon={CircleCheck}
            title="All caught up"
            description="Nothing open right now, or the detectors haven't run yet (see the scheduled runner in the README)."
            className="border-0 py-6"
          />
        ) : (
          <List variant="flush">
            {todos.map((t) => (
              <ListItem key={t.id} className="gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium" title={t.title}>
                    {t.title}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Badge variant="outline">{t.source}</Badge>
                    {t.counterparty && <span>{t.counterparty}</span>}
                    <span className="tabular-nums">{t.age_days}d old</span>
                    {t.due_hint && <span>due {t.due_hint}</span>}
                  </p>
                </div>
                <CommitmentRowActions id={t.id} sourceUrl={t.source_url} />
              </ListItem>
            ))}
          </List>
        )}
      </CardContent>
    </Card>
  );
}
