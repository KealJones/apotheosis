'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { NativeSelect } from '@/components/ui/native-select';

interface CommitmentFiltersProps {
  sources: readonly string[];
  statuses: readonly string[];
  source: string;
  status: string;
}

/** Source/status filter pickers for /commitments, backed by URL params so a filtered view is linkable. */
export function CommitmentFilters({ sources, statuses, source, status }: CommitmentFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function set(key: 'source' | 'status', value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'all') {
      params.delete(key);
    } else {
      params.set(key, value);
    }
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <NativeSelect value={source} onChange={(e) => set('source', e.target.value)} aria-label="Filter by source">
        <option value="all">All sources</option>
        {sources.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </NativeSelect>

      <NativeSelect value={status} onChange={(e) => set('status', e.target.value)} aria-label="Filter by status">
        <option value="all">All statuses</option>
        {statuses.map((s) => (
          <option key={s} value={s}>
            {s.charAt(0).toUpperCase() + s.slice(1)}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
