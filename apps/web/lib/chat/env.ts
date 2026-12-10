import "server-only";

import { existsSync } from "node:fs";
import path from "node:path";

export { cleanEnv, findClaudeCli } from "@/lib/data";

/** Repo root: the nearest ancestor of the server's cwd holding pnpm-workspace.yaml. */
export function repoRoot(): string {
  let dir = process.cwd();
  while (!existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
    const parent = path.dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
  return dir;
}

export function mcpServerPath(): string {
  return path.join(repoRoot(), "apps", "mcp", "dist", "server.js");
}
