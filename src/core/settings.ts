import type { CategoryId, GroupKey } from './categories';
import { CATEGORY_IDS, DEFAULT_CATEGORY_IDS, GROUP_KEYS, groupKey, isCategoryId, isGroupKey } from './categories';
import { isTestPatternGroupId } from './test-patterns';

export interface Settings {
  /** Tweak: hidden files (the switched-on categories) in their own section at the bottom of diffs and of the file tree. */
  readonly testSplit: boolean;
  /** Tweak: header line and file counts leave out hidden files, with an "N tests" (or "N hidden") label whose hover gives the breakdown. */
  readonly headerCounts: boolean;
  /** Tweak: the review group (✓ ✗ 💬) in place of GitHub's review button. */
  readonly approve: boolean;
  /** Tweak: 🚀 in the review group, approving and merging in one click while ⌘ (Ctrl) is held. */
  readonly approveMerge: boolean;
  /** Ask before Approve and merge sends anything. */
  readonly confirmMerge: boolean;
  /** After a review or a merge from the review group, go to the pull request's main page (Conversation) rather than reloading the tab it was sent from. */
  readonly returnToPull: boolean;
  /** Tweak: click "Load diff" on files GitHub collapsed for their size (not the ones it calls generated). */
  readonly expandLargeDiffs: boolean;
  /** Tweak: diff pages open with GitHub's "Hide whitespace" (`?w=1`), unless turned off there. */
  readonly hideWhitespace: boolean;
  /** Tweak: opening a file from the file tree replaces the page's history entry instead of adding one. */
  readonly treeHistory: boolean;
  /** Categories of files to set aside, in matching order. */
  readonly categories: readonly CategoryId[];
  /** Built-in pattern groups that are switched off (`tests/e2e`). */
  readonly disabledGroups: readonly GroupKey[];
  /**
   * Extra patterns per category, one per line, gitignore-style. `!pattern` rescues a path from that category,
   * `[owner/repo]` headers scope the lines below them (`[*]` returns to global), `#` comments.
   */
  readonly extraPatterns: Readonly<Partial<Record<CategoryId, string>>>;
  /**
   * Where the tweaks run, like a .gitignore of repositories: `acme/widgets` turns them off there,
   * `acme` for the whole owner, `!acme/widgets` back on, last match wins. Empty runs everywhere.
   */
  readonly repoRules: string;
}

export const DEFAULT_SETTINGS: Settings = {
  testSplit: true,
  headerCounts: true,
  approve: true,
  approveMerge: true,
  confirmMerge: false,
  returnToPull: false,
  expandLargeDiffs: true,
  hideWhitespace: false,
  treeHistory: true,
  categories: DEFAULT_CATEGORY_IDS,
  disabledGroups: [],
  extraPatterns: {},
  repoRules: '',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A stored group: `tests/e2e`, or a bare test group id as stored before there were categories. */
function readGroup(value: unknown): GroupKey | null {
  if (isGroupKey(value)) return value;
  return isTestPatternGroupId(value) ? groupKey('tests', value) : null;
}

/** Stored extra patterns: one text per category, or one text for Tests as stored before there were categories. */
function readExtraPatterns(value: unknown): Partial<Record<CategoryId, string>> {
  if (typeof value === 'string') return value === '' ? {} : { tests: value };
  if (!isRecord(value)) return {};
  const result: Partial<Record<CategoryId, string>> = {};
  for (const id of CATEGORY_IDS) {
    const text = value[id];
    if (typeof text === 'string' && text !== '') result[id] = text;
  }
  return result;
}

/** Stored settings, with anything missing or malformed taken from the defaults. */
export function normalizeSettings(raw: unknown): Settings {
  if (!isRecord(raw)) return DEFAULT_SETTINGS;
  const bool = (key: keyof Settings, fallback: boolean): boolean => {
    const value = raw[key];
    return typeof value === 'boolean' ? value : fallback;
  };
  const text = (key: keyof Settings): string => {
    const value = raw[key];
    return typeof value === 'string' ? value : '';
  };
  const categories = Array.isArray(raw.categories) ? raw.categories.filter(isCategoryId) : DEFAULT_SETTINGS.categories;
  const groups = Array.isArray(raw.disabledGroups) ? raw.disabledGroups.map(readGroup) : [];
  return {
    testSplit: bool('testSplit', DEFAULT_SETTINGS.testSplit),
    headerCounts: bool('headerCounts', DEFAULT_SETTINGS.headerCounts),
    approve: bool('approve', DEFAULT_SETTINGS.approve),
    approveMerge: bool('approveMerge', DEFAULT_SETTINGS.approveMerge),
    confirmMerge: bool('confirmMerge', DEFAULT_SETTINGS.confirmMerge),
    returnToPull: bool('returnToPull', DEFAULT_SETTINGS.returnToPull),
    expandLargeDiffs: bool('expandLargeDiffs', DEFAULT_SETTINGS.expandLargeDiffs),
    hideWhitespace: bool('hideWhitespace', DEFAULT_SETTINGS.hideWhitespace),
    treeHistory: bool('treeHistory', DEFAULT_SETTINGS.treeHistory),
    categories: CATEGORY_IDS.filter((id) => categories.includes(id)),
    disabledGroups: GROUP_KEYS.filter((key) => groups.includes(key)),
    extraPatterns: readExtraPatterns(raw.extraPatterns),
    repoRules: text('repoRules'),
  };
}

export function lines(text: string): readonly string[] {
  return text.split(/\r?\n/);
}
