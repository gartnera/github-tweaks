/**
 * Every page × UI variant the userscript must keep working on, each with a stored snapshot in
 * test/fixtures/<variant>/<page>.html (+ .json). The DOM tests fail when one is missing; `pnpm e2e:capture` makes them
 * and e2e/snapshots.spec.ts checks them against the live pages.
 */
export type Variant = 'signed-out' | 'classic' | 'new';
export type PageId = 'pull-conversation' | 'pull-files' | 'pull-changes' | 'commit' | 'compare';

/** Which Playwright project captures each variant (playwright.config.ts). */
export const PROJECT_VARIANT: Readonly<Record<string, Variant>> = { public: 'signed-out', 'reviewer-classic': 'classic', 'reviewer-new': 'new' };

export type DiffKind = 'react' | 'legacy' | null;

/**
 * Each variant's pages and the diff reader each must reach (null: no diff on the page). This is what makes a variant
 * that one: a "new" snapshot that reads as the classic view was captured with the wrong previews, and fails.
 * Observed Dec 2026; when GitHub moves a page to another view on purpose, change it here with the recapture.
 */
export const EXPECTED: Readonly<Record<Variant, Readonly<Partial<Record<PageId, DiffKind>>>>> = {
  'signed-out': { 'pull-conversation': null, 'pull-files': 'legacy', 'pull-changes': 'legacy', commit: 'react', compare: 'legacy' },
  classic: { 'pull-conversation': null, 'pull-files': 'legacy', 'pull-changes': 'legacy', commit: 'react', compare: 'legacy' },
  new: { 'pull-conversation': null, 'pull-files': 'react', 'pull-changes': 'react', commit: 'react', compare: 'legacy' },
};

export const MATRIX: Readonly<Record<Variant, readonly PageId[]>> = {
  'signed-out': Object.keys(EXPECTED['signed-out']) as PageId[],
  classic: Object.keys(EXPECTED.classic) as PageId[],
  new: Object.keys(EXPECTED.new) as PageId[],
};

/** Path of each page for the shared fixture pull request. */
export function pagePath(page: PageId, repo: string, pull: { readonly number: number; readonly branch: string; readonly headSha: string }): string {
  const base = '/' + repo;
  switch (page) {
    case 'pull-conversation':
      return base + '/pull/' + String(pull.number);
    case 'pull-files':
      return base + '/pull/' + String(pull.number) + '/files';
    case 'pull-changes':
      return base + '/pull/' + String(pull.number) + '/changes';
    case 'commit':
      return base + '/commit/' + pull.headSha;
    case 'compare':
      return base + '/compare/main...' + pull.branch;
  }
}

/** Diff pages must yield the fixture's files; the conversation tab must yield the action bar's inputs. */
export function isDiffPage(page: PageId): boolean {
  return page !== 'pull-conversation';
}
