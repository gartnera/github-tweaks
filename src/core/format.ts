// Adapted from Geld's packages/core/src/format.ts (AGPL-3.0-only).

const numberFormatter = new Intl.NumberFormat('en-US');

/**
 * A count as GitHub prints it, which follows the reader's browser locale: `1234`, `1,234`, `1.234`, `1 234` with a
 * no-break space, `1’234` or `1,23,456`. A regular expression source, to build into a pattern.
 */
export const COUNT_PATTERN = String.raw`\d+(?:[.,'’\u00a0\u202f]\d{2,3})*`;

const GROUP_SEPARATOR = /\d([.,'’\u00a0\u202f])\d{2,3}(?!\d)/;

/** Format like GitHub does: `1,234`. */
export function formatCount(value: number): string {
  return numberFormatter.format(Math.max(0, value));
}

/** {@link formatCount}, grouped as `original`, a count GitHub printed, is grouped: 3776 like `+8.270` is `3.776`. */
export function formatCountLike(original: string, value: number): string {
  const separator = GROUP_SEPARATOR.exec(original)?.[1];
  return separator === undefined ? formatCount(value) : formatCount(value).replace(/,/g, separator);
}

/** Parse a GitHub-formatted count such as `+1,234`, `+1.234`, `−53` or `18`. */
export function parseCount(text: string | null | undefined): number | null {
  if (text === null || text === undefined) return null;
  const digits = text.replace(/[^\d]/g, '');
  if (digits === '') return null;
  const value = Number.parseInt(digits, 10);
  return Number.isFinite(value) ? value : null;
}

export function pluralize(count: number, singular: string, plural: string): string {
  return formatCount(count) + ' ' + (count === 1 ? singular : plural);
}

/** Aggregate additions/deletions/file count. */
export interface ChangeTotals {
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
}

export const EMPTY_TOTALS: ChangeTotals = { files: 0, additions: 0, deletions: 0 };

export function addTotals(a: ChangeTotals, b: ChangeTotals): ChangeTotals {
  return { files: a.files + b.files, additions: a.additions + b.additions, deletions: a.deletions + b.deletions };
}

export function subtractTotals(a: ChangeTotals, b: ChangeTotals): ChangeTotals {
  return { files: Math.max(0, a.files - b.files), additions: Math.max(0, a.additions - b.additions), deletions: Math.max(0, a.deletions - b.deletions) };
}

const STATS_TEXT = new RegExp(String.raw`(${COUNT_PATTERN})\s+additions?\s*(?:&|and)\s*(${COUNT_PATTERN})\s+deletions?`, 'i');

/**
 * GitHub's screen-reader summaries: "Lines changed: 8 additions & 7 deletions" (React headers), "15 changes: 8 additions
 * & 7 deletions" (classic file header), "Showing 18 changed files with 93 additions and 53 deletions" (compare).
 */
export function parseLineStats(text: string | null | undefined): { readonly additions: number; readonly deletions: number } | null {
  const match = STATS_TEXT.exec(text ?? '');
  if (match === null) return null;
  const additions = parseCount(match[1]);
  const deletions = parseCount(match[2]);
  return additions === null || deletions === null ? null : { additions, deletions };
}

const COUNT_NOUNS = /\b(files?|additions?|deletions?|changes?|lines?)\b/i;
const FIRST_COUNT = new RegExp(COUNT_PATTERN);
const BARE_COUNT = new RegExp(String.raw`^\s*[+\-\u2212]?\s*${COUNT_PATTERN}\s*$`);

/** Replace the first number in `text`, and the noun after it to agree: "1 file changed", "2 additions". */
export function replaceCount(text: string, count: number): string {
  return text.replace(FIRST_COUNT, formatCountLike(text, count)).replace(COUNT_NOUNS, (word) => {
    const singular = word.endsWith('s') ? word.slice(0, -1) : word;
    return count === 1 ? singular : singular + 's';
  });
}

/**
 * A header number rewritten the way GitHub wrote it: bare signed numbers ("+93", "−53", "18") keep their sign (or take
 * `fallbackSign`), sentences ("93 additions", "18 files changed") keep their words.
 */
export function rewriteCount(original: string, value: number, fallbackSign: string): string {
  if (BARE_COUNT.test(original)) {
    const sign = /^\s*([^\d\s]*)/.exec(original)?.[1] ?? '';
    return (sign === '' ? fallbackSign : sign) + formatCountLike(original, value);
  }
  return replaceCount(original, value);
}
