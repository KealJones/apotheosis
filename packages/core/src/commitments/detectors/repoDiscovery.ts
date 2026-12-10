import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { ReadonlyDb } from '../types.js';

export interface LocalRepo {
  /** Absolute path to the repo's working tree root (the directory containing `.git`). */
  root: string;
  /** "owner/repo" parsed from the `origin` remote, if it points at github.com. */
  nwo: string | null;
}

/**
 * Repos to scan for the github_unaddressed/github_stale/github_ci_failing/git_local
 * detectors, derived from *where you've actually been working* rather than the whole
 * filesystem: distinct `document_path`s (files with focus/edits recorded by the capture
 * daemon) seen in `samples` and `context_events` since `since`, walked up to their nearest
 * `.git` root and deduped. A repo you haven't touched recently drops out on its own — no
 * separate cleanup needed.
 */
export function discoverLocalRepos(db: ReadonlyDb, since: number): LocalRepo[] {
  return reposForPaths(recentDocumentPaths(db, since));
}

/**
 * A directory's repo root and a repo's remote rarely change, and a review page render walks
 * thousands of captured paths, so lookups are reused for this long.
 */
const LOOKUP_TTL_MS = 10 * 60 * 1000;
const lookups = new Map<string, { value: string | null; at: number }>();
function remembered(key: string, fn: () => string | null): string | null {
  const hit = lookups.get(key);
  if (hit && Date.now() - hit.at < LOOKUP_TTL_MS) return hit.value;
  const value = fn();
  lookups.set(key, { value, at: Date.now() });
  return value;
}

/** The git repos containing `paths`, deduped. Many paths share a directory, so each is walked once. */
export function reposForPaths(paths: Iterable<string>): LocalRepo[] {
  const roots = new Set<string>();
  for (const p of paths) {
    const dir = startDir(p);
    const root = remembered(`root:${dir}`, () => findGitRoot(dir));
    if (root) roots.add(root);
  }
  return [...roots].map((root) => ({ root, nwo: remembered(`remote:${root}`, () => getRemoteNwo(root)) }));
}

function startDir(filePath: string): string {
  try {
    return fs.statSync(filePath).isDirectory() ? filePath : path.dirname(filePath);
  } catch {
    // File no longer exists (renamed/deleted since capture) — still worth checking its
    // parent directory for a repo root.
    return path.dirname(filePath);
  }
}

function recentDocumentPaths(db: ReadonlyDb, since: number): string[] {
  const rows = db.prepare(`
    SELECT DISTINCT document_path FROM (
      SELECT document_path FROM samples WHERE document_path IS NOT NULL AND taken_at >= ?
      UNION
      SELECT document_path FROM context_events WHERE document_path IS NOT NULL AND taken_at >= ?
    )
  `).all(since, since) as { document_path: string }[];
  return rows.map((r) => r.document_path).filter((p): p is string => !!p);
}

function findGitRoot(start: string): string | null {
  let dir = start;
  for (let i = 0; i < 25; i++) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function getRemoteNwo(root: string): string | null {
  try {
    const url = git(root, 'remote get-url origin');
    const m = url.match(/github\.com[:/]([^/]+\/[^/.]+?)(\.git)?$/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Local, no-network git plumbing shared by the git_local detector. */
export function git(root: string, args: string): string {
  // stderr ignored: a failure is reported by the throw, and git's own message would land in the server log.
  return execSync(`git ${args}`, { cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

export function tryGit(root: string, args: string): string | null {
  try {
    return git(root, args);
  } catch {
    return null;
  }
}
