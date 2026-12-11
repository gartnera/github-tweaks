import { createTestMatcher, repoAllowed, resolveScopedPatterns } from './matcher';
import { DEFAULT_SETTINGS, normalizeSettings } from './settings';

const matcher = (overrides: Partial<typeof DEFAULT_SETTINGS> = {}, repo: string | null = 'acme/widgets') =>
  createTestMatcher({ ...DEFAULT_SETTINGS, ...overrides }, repo);

describe('createTestMatcher', () => {
  it('matches the built-in test patterns', () => {
    const m = matcher();
    for (const path of ['src/a.test.ts', 'pkg/foo_test.go', 'tests/test_x.py', 'e2e/login.ts', 'src/__snapshots__/a.snap', 'conftest.py', 'src/FooTest.java']) {
      expect(m.isTest(path)).toBe(true);
    }
    for (const path of ['src/a.ts', 'api.spec.yaml', 'README.md', 'src/testing.ts']) {
      expect(m.isTest(path)).toBe(false);
    }
  });

  it('honours switched-off groups', () => {
    const m = matcher({ disabledGroups: ['directories'] });
    expect(m.isTest('tests/helpers.py')).toBe(false);
    expect(m.isTest('tests/test_x.py')).toBe(true);
  });

  it('adds extra patterns and rescues', () => {
    const m = matcher({ extraPatterns: 'fixtures/\n!src/special.test.ts' });
    expect(m.explain('fixtures/a.json')).toEqual({ test: true, pattern: 'fixtures/', source: 'custom' });
    expect(m.explain('src/special.test.ts')).toEqual({ test: false, rescuedBy: '!src/special.test.ts' });
  });

  it('scopes extra patterns to repositories', () => {
    const text = '[acme/widgets]\nbench/\n[*]\nqa/';
    expect(matcher({ extraPatterns: text }).isTest('bench/a.go')).toBe(true);
    expect(matcher({ extraPatterns: text }, 'other/repo').isTest('bench/a.go')).toBe(false);
    expect(matcher({ extraPatterns: text }, 'other/repo').isTest('qa/a.go')).toBe(true);
  });

  it('scopes a bare owner to all its repositories', () => {
    expect(resolveScopedPatterns(['[acme]', 'x/'], 'acme/widgets').includes).toEqual(['x/']);
    expect(resolveScopedPatterns(['[acme]', 'x/'], 'other/widgets').includes).toEqual([]);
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
  it('falls back to defaults and drops unknown groups', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ approve: false, disabledGroups: ['e2e', 'nope'] })).toEqual({ ...DEFAULT_SETTINGS, approve: false, disabledGroups: ['e2e'] });
  });
});
