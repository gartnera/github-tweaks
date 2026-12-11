// Matching semantics follow Geld's packages/core/src/matcher.ts (AGPL-3.0-only), reduced to the Tests category.
import { compileGlobs, globToRegExp } from './glob';
import { compileRepoRules, decideRepo } from './repo-rules';
import type { Settings } from './settings';
import { lines } from './settings';
import { TEST_PATTERN_GROUPS } from './test-patterns';

export type Verdict =
  | { readonly test: true; readonly pattern: string; readonly source: 'built-in' | 'custom' }
  | { readonly test: false; readonly rescuedBy: string | null };

export interface TestMatcher {
  isTest(path: string): boolean;
  /** Which pattern decided, for the settings path tester. */
  explain(path: string): Verdict;
}

interface ScopedPatterns {
  readonly includes: readonly string[];
  readonly excludes: readonly string[];
}

const SCOPE_HEADER = /^\[(.*)\]$/;

/** Split a user pattern list into the includes and `!` rescues that apply to `repo`; `[acme/*]` headers scope the lines after them. */
export function resolveScopedPatterns(input: readonly string[], repo: string | null): ScopedPatterns {
  const includes: string[] = [];
  const excludes: string[] = [];
  let applies = true;
  for (const raw of input) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const header = SCOPE_HEADER.exec(line);
    if (header !== null) {
      const scopes = (header[1] ?? '')
        .split(',')
        .map((scope) => scope.trim())
        .filter((scope) => scope !== '');
      applies = scopes.length === 0 || scopes.includes('*') || (repo !== null && scopes.some((scope) => repoScopeMatches(scope, repo)));
      continue;
    }
    if (!applies) continue;
    if (line.startsWith('!')) excludes.push(line.slice(1));
    else includes.push(line);
  }
  return { includes, excludes };
}

function repoScopeMatches(scope: string, repo: string): boolean {
  const pattern = scope.includes('/') ? scope : scope + '/*';
  return globToRegExp(pattern, { caseSensitive: false }).test(repo);
}

export function createTestMatcher(settings: Settings, repo: string | null): TestMatcher {
  const builtInPatterns = TEST_PATTERN_GROUPS.filter((group) => !settings.disabledGroups.includes(group.id)).flatMap((group) => group.patterns);
  const user = resolveScopedPatterns(lines(settings.extraPatterns), repo);
  const builtIn = compileGlobs(builtInPatterns);
  const custom = compileGlobs(user.includes);
  const rescues = compileGlobs(user.excludes);
  const cache = new Map<string, boolean>();

  const explain = (path: string): Verdict => {
    const rescue = rescues.firstMatch(path);
    if (rescue !== null) return { test: false, rescuedBy: '!' + rescue };
    const fromBuiltIn = builtIn.firstMatch(path);
    if (fromBuiltIn !== null) return { test: true, pattern: fromBuiltIn, source: 'built-in' };
    const fromCustom = custom.firstMatch(path);
    if (fromCustom !== null) return { test: true, pattern: fromCustom, source: 'custom' };
    return { test: false, rescuedBy: null };
  };

  return {
    explain,
    isTest(path: string): boolean {
      let result = cache.get(path);
      if (result === undefined) {
        result = explain(path).test;
        cache.set(path, result);
      }
      return result;
    },
  };
}

/** Whether the tweaks run in `repo` under the repository rules. */
export function repoAllowed(settings: Settings, repo: string | null): boolean {
  if (repo === null) return true;
  return decideRepo(compileRepoRules(lines(settings.repoRules)), repo).allowed;
}
