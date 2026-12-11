import type { TestPatternGroupId } from './test-patterns';
import { TEST_PATTERN_GROUP_IDS, isTestPatternGroupId } from './test-patterns';

export interface Settings {
  /** Tweak: test files in their own section at the bottom of diffs (behind a row that can hide them) and of the file tree. */
  readonly testSplit: boolean;
  /** Tweak: header line and file counts leave out test files, with an "N tests" label whose hover gives the breakdown. */
  readonly headerCounts: boolean;
  /** Tweak: the review group (✓ ✗ 💬) in place of GitHub's review button. */
  readonly approve: boolean;
  /** Tweak: 🚀 in the review group, approving and merging in one click while ⌘ (Ctrl) is held. */
  readonly approveMerge: boolean;
  /** Ask before Approve and merge sends anything. */
  readonly confirmMerge: boolean;
  /** Built-in test pattern groups that are switched off. */
  readonly disabledGroups: readonly TestPatternGroupId[];
  /**
   * Extra test patterns, one per line, gitignore-style. `!pattern` rescues a path,
   * `[owner/repo]` headers scope the lines below them (`[*]` returns to global), `#` comments.
   */
  readonly extraPatterns: string;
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
  disabledGroups: [],
  extraPatterns: '',
  repoRules: '',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  const groups = Array.isArray(raw.disabledGroups) ? raw.disabledGroups.filter(isTestPatternGroupId) : [];
  return {
    testSplit: bool('testSplit', DEFAULT_SETTINGS.testSplit),
    headerCounts: bool('headerCounts', DEFAULT_SETTINGS.headerCounts),
    approve: bool('approve', DEFAULT_SETTINGS.approve),
    approveMerge: bool('approveMerge', DEFAULT_SETTINGS.approveMerge),
    confirmMerge: bool('confirmMerge', DEFAULT_SETTINGS.confirmMerge),
    disabledGroups: TEST_PATTERN_GROUP_IDS.filter((id) => groups.includes(id)),
    extraPatterns: text('extraPatterns'),
    repoRules: text('repoRules'),
  };
}

export function lines(text: string): readonly string[] {
  return text.split(/\r?\n/);
}
