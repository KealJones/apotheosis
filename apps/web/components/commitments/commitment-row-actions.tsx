'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ExternalLink, X } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { resolveCommitmentAction, snoozeCommitmentAction } from '@/app/commitments/actions';

interface CommitmentRowActionsProps {
  id: number;
  sourceUrl: string | null;
}

/**
 * The four one-click row actions C6/C8 specify: Done / Snooze / Not a thing / Open source.
 * Only rendered for open/snoozed rows - a done/dismissed row is terminal (see runner.ts's
 * "terminal is terminal" rule), so there's nothing left to act on.
 */
export function CommitmentRowActions({ id, sourceUrl }: CommitmentRowActionsProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function resolve(resolution: 'done' | 'not_a_thing', note: string) {
    setError(null);
    startTransition(async () => {
      const result = await resolveCommitmentAction(id, resolution, note);
      if (!result.success) {
        setError(result.error ?? 'Failed');
        return;
      }
      router.refresh();
    });
  }

  function snooze(until: string) {
    setError(null);
    startTransition(async () => {
      const result = await snoozeCommitmentAction(id, until);
      if (!result.success) {
        setError(result.error ?? 'Failed');
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button
        size="xs"
        variant="outline"
        disabled={pending}
        onClick={() => resolve('done', 'Marked done from dashboard')}
      >
        <Check data-icon="inline-start" />
        Done
      </Button>

      <NativeSelect
        size="xs"
        disabled={pending}
        defaultValue=""
        aria-label="Snooze until"
        onChange={(e) => {
          const value = e.target.value;
          e.target.value = '';
          if (value) snooze(value);
        }}
      >
        <option value="" disabled>
          Snooze&hellip;
        </option>
        <option value="tomorrow">Tomorrow</option>
        <option value="next monday">Next Monday</option>
        <option value="next week">Next week</option>
      </NativeSelect>

      <Button
        size="xs"
        variant="ghost"
        disabled={pending}
        onClick={() => resolve('not_a_thing', 'Not a thing (dashboard)')}
      >
        <X data-icon="inline-start" />
        Not a thing
      </Button>

      {sourceUrl && (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: 'ghost', size: 'xs' })}
        >
          <ExternalLink data-icon="inline-start" />
          Open source
        </a>
      )}

      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}
