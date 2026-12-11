import { createMatcher, repoAllowed, resolveScopedPatterns } from './matcher';
import type { Settings } from './settings';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings';

const matcher = (overrides: Partial<Settings> = {}, repo: string | null = 'acme/widgets') => createMatcher({ ...DEFAULT_SETTINGS, ...overrides }, repo);
const categoryOf = (m: ReturnType<typeof createMatcher>, path: string) => m.categorize(path)?.id ?? null;

describe('createMatcher', () => {
  it('matches the built-in test patterns, and nothing else by default', () => {
    const m = matcher();
    for (const path of ['src/a.test.ts', 'pkg/foo_test.go', 'tests/test_x.py', 'e2e/login.ts', 'src/__snapshots__/a.snap', 'conftest.py', 'src/FooTest.java']) {
      expect(categoryOf(m, path)).toBe('tests');
    }
    for (const path of ['src/a.ts', 'api.spec.yaml', 'README.md', 'src/testing.ts', 'pnpm-lock.yaml', 'CLAUDE.md']) {
      expect(categoryOf(m, path)).toBeNull();
    }
    expect(m.categories.map((category) => category.id)).toEqual(['tests']);
  });

  it('matches the other categories once switched on, first category first', () => {
    const m = matcher({ categories: ['tests', 'generated', 'vendored', 'agents', 'docs', 'tooling', 'stories'] });
    expect(categoryOf(m, 'pnpm-lock.yaml')).toBe('generated');
    expect(categoryOf(m, 'api/v1/service.pb.go')).toBe('generated');
    expect(categoryOf(m, 'vendor/github.com/x/y.go')).toBe('vendored');
    expect(categoryOf(m, 'CLAUDE.md')).toBe('agents');
    expect(categoryOf(m, 'docs/guide.md')).toBe('docs');
    expect(categoryOf(m, '.github/workflows/ci.yml')).toBe('tooling');
    expect(categoryOf(m, 'src/Button.stories.tsx')).toBe('stories');
    // A test under docs/ is a test: Tests comes first.
    expect(categoryOf(m, 'docs/a.test.ts')).toBe('tests');
    expect(categoryOf(m, 'src/a.ts')).toBeNull();
  });

  it('honours switched-off groups', () => {
    const m = matcher({ disabledGroups: ['tests/directories'] });
    expect(categoryOf(m, 'tests/helpers.py')).toBeNull();
    expect(categoryOf(m, 'tests/test_x.py')).toBe('tests');
    expect(categoryOf(matcher({ categories: ['generated'], disabledGroups: ['generated/lockfiles'] }), 'yarn.lock')).toBeNull();
  });

  it('adds extra patterns per category, with rescues that only leave that category', () => {
    const m = matcher({ categories: ['tests', 'docs'], extraPatterns: { tests: 'fixtures/\n!src/special.test.ts', docs: 'notes/' } });
    expect(m.explain('fixtures/a.json')).toMatchObject({ category: { id: 'tests' }, pattern: 'fixtures/', source: 'custom' });
    expect(m.explain('notes/a.json')).toMatchObject({ category: { id: 'docs' }, pattern: 'notes/', source: 'custom' });
    expect(m.explain('src/special.test.ts')).toEqual({ category: null, rescuedBy: '!src/special.test.ts' });
    // Rescued from Tests, still claimed by Docs.
    const rescued = matcher({ categories: ['tests', 'docs'], extraPatterns: { tests: '!docs/' } });
    expect(categoryOf(rescued, 'docs/a.test.md')).toBe('docs');
  });

  it('scopes extra patterns to repositories', () => {
    const extraPatterns = { tests: '[acme/widgets]\nbench/\n[*]\nqa/' };
    expect(categoryOf(matcher({ extraPatterns }), 'bench/a.go')).toBe('tests');
    expect(categoryOf(matcher({ extraPatterns }, 'other/repo'), 'bench/a.go')).toBeNull();
    expect(categoryOf(matcher({ extraPatterns }, 'other/repo'), 'qa/a.go')).toBe('tests');
  });

  it('scopes a bare owner to all its repositories', () => {
    expect(resolveScopedPatterns(['[acme]', 'x/'], 'acme/widgets').includes).toEqual(['x/']);
    expect(resolveScopedPatterns(['[acme]', 'x/'], 'other/widgets').includes).toEqual([]);
  });

  it('hides nothing with every category off', () => {
    const m = matcher({ categories: [] });
    expect(categoryOf(m, 'src/a.test.ts')).toBeNull();
    expect(m.categories).toEqual([]);
  });
});

describe('repoAllowed', () => {
  it('follows the repository rules', () => {
    expect(repoAllowed(DEFAULT_SETTINGS, 'acme/widgets')).toBe(true);
    expect(repoAllowed({ ...DEFAULT_SETTINGS, repoRules: 'acme' }, 'acme/widgets')).toBe(false);
    expect(repoAllowed({ ...DEFAULT_SETTINGS, repoRules: '*\n!acme/widgets' }, 'acme/widgets')).toBe(true);
    expect(repoAllowed({ ...DEFAULT_SETTINGS, repoRules: '*\n!acme/widgets' }, 'acme/gadgets')).toBe(false);
  });
});

describe('normalizeSettings', () => {
  it('falls back to defaults and drops unknown groups and categories', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ approve: false, disabledGroups: ['tests/e2e', 'tests/nope', 'nope/e2e'], categories: ['docs', 'nope', 'tests'] })).toEqual({
      ...DEFAULT_SETTINGS,
      approve: false,
      disabledGroups: ['tests/e2e'],
      categories: ['tests', 'docs'],
    });
  });

  it('reads settings stored before there were categories', () => {
    expect(normalizeSettings({ disabledGroups: ['e2e', 'tooling'], extraPatterns: 'bench/' })).toEqual({
      ...DEFAULT_SETTINGS,
      disabledGroups: ['tests/e2e', 'tests/tooling'],
      extraPatterns: { tests: 'bench/' },
    });
    expect(normalizeSettings({ extraPatterns: '' }).extraPatterns).toEqual({});
  });

  it('keeps an empty category list', () => {
    expect(normalizeSettings({ categories: [] }).categories).toEqual([]);
  });
});
