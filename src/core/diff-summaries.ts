// Adapted from Geld's packages/core/src/diff-summaries.ts (AGPL-3.0-only).

/**
 * Per-file statistics from GitHub's own files-tab data. The React files view loads `/owner/repo/pull/N/changes?_json=1`,
 * whose payload carries a `diffSummaries` entry per file of the pull request: `path`, `linesAdded`, `linesDeleted`.
 * Served by github.com itself with the session cookie (signed out it redirects), so it answers for private repositories,
 * and for a pull request whose files the page has not rendered (its conversation tab, a large diff).
 */

export interface FileStats {
  readonly path: string;
  readonly additions: number;
  readonly deletions: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Every `diffSummaries` entry anywhere in the payload, whatever route object GitHub nests them under. */
function findSummaries(value: unknown, depth = 0): readonly unknown[] | null {
  if (depth > 6 || !isRecord(value)) return null;
  if (Array.isArray(value.diffSummaries)) return value.diffSummaries;
  for (const child of Object.values(value)) {
    const found = findSummaries(child, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);

/** The files of the pull request, from the files tab's JSON document; null when the document is not that shape. */
export function parseDiffSummaries(document: unknown): readonly FileStats[] | null {
  const summaries = findSummaries(isRecord(document) ? document.payload : null);
  if (summaries === null) return null;
  const files: FileStats[] = [];
  for (const entry of summaries) {
    if (!isRecord(entry) || typeof entry.path !== 'string' || entry.path === '') continue;
    files.push({ path: entry.path, additions: count(entry.linesAdded), deletions: count(entry.linesDeleted) });
  }
  return files;
}

/** The files tab's JSON URL for a pull request path (`/owner/repo/pull/N`). */
export function diffSummariesUrl(pullPath: string): string {
  return pullPath + '/changes?_json=1';
}
