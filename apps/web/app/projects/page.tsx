'use client';

import { useState, useEffect, useCallback } from 'react';
import { Folder, Plus, Search } from 'lucide-react';

import { PageShell } from '@/components/page-shell';
import { CreateProjectDialog } from '@/components/create-project-dialog';
import { EmptyState } from '@/components/empty-state';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { listProjectsAction } from './actions';

interface Project {
  id: number;
  slug: string;
  name: string;
  status: string | null;
}

const GRID = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3';

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // State updates happen in promise callbacks, never synchronously in the effect body.
  const fetchProjects = useCallback(
    () =>
      listProjectsAction()
        .then((result) => {
          if (result.success && result.data) {
            setProjects(result.data.projects);
          } else {
            setError(result.error || 'Failed to load projects');
          }
        })
        .catch((err) => setError(err instanceof Error ? err.message : 'Unknown error'))
        .finally(() => setLoading(false)),
    []
  );

  useEffect(() => {
    fetchProjects();
  }, [fetchProjects]);

  const loadProjects = () => {
    setLoading(true);
    setError('');
    fetchProjects();
  };

  const filteredProjects = projects.filter((p) =>
    p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    p.slug.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <PageShell
      title="Projects"
      description={loading ? undefined : `${projects.length} tracked`}
      dateRange={false}
      actions={
        <Button size="sm" onClick={() => setCreateDialogOpen(true)}>
          <Plus data-icon="inline-start" />
          New project
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search projects"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-8"
          />
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {loading ? (
          <div className={GRID} aria-busy aria-label="Loading">
            {Array.from({ length: 6 }, (_, i) => (
              <Card key={i} size="sm" className="gap-2 px-4">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-1/3" />
              </Card>
            ))}
          </div>
        ) : filteredProjects.length === 0 ? (
          <EmptyState
            icon={Folder}
            title={searchQuery ? 'No projects match your search' : 'No projects yet'}
            description={searchQuery ? undefined : 'Create one to start linking captured activity as evidence.'}
          />
        ) : (
          <div className={GRID}>
            {filteredProjects.map((project) => (
              <Card key={project.id} size="sm" className="gap-1 px-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm font-medium">{project.name}</p>
                  {project.status && <StatusBadge status={project.status} />}
                </div>
                <p className="truncate font-mono text-xs text-muted-foreground">{project.slug}</p>
              </Card>
            ))}
          </div>
        )}
      </div>

      <CreateProjectDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onSuccess={loadProjects}
      />
    </PageShell>
  );
}
