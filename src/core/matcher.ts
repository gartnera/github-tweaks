// Matching semantics follow Geld's packages/core/src/matcher.ts (AGPL-3.0-only), less its custom and change-kind categories.
import type { Category } from './categories';
import { CATEGORIES, groupKey } from './categories';
import type { CompiledGlobs } from './glob';
import { compileGlobs, globToRegExp } from './glob';
import { compileRepoRules, decideRepo } from './repo-rules';
import type { Settings } from './settings';
import { lines } from './settings';

export type Verdict =
  | { readonly category: Category; readonly pattern: string; readonly source: 'built-in' | 'custom' }
  | { readonly category: null; readonly rescuedBy: string | null };

export interface FileMatcher {
  /** The category a path is set aside in, or null when it stays with the rest of the change. */
  categorize(path: string): Category | null;
  /** Which category and pattern decided, for the settings path tester. */
  explain(path: string): Verdict;
  /** The categories switched on, in matching order (whether or not they have patterns): they decide the labels' words. */
  readonly categories: readonly Category[];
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

/** One category ready to match: its switched-on built-in patterns, the user's extras, and the user's rescues, which apply to it alone. */
interface CompiledCategory {
  readonly category: Category;
  readonly builtIn: CompiledGlobs;
  readonly custom: CompiledGlobs;
  readonly rescues: CompiledGlobs;
}

/**
 * The matcher for `settings` in `repo`. Categories are tried in their fixed order, the first to claim a path has it;
 * within one, built-in patterns are credited before the user's extras, and a rescue (`!pattern`) only takes the path
 * out of that category, so a later one may still claim it.
 */
export function createMatcher(settings: Settings, repo: string | null): FileMatcher {
  const categories = CATEGORIES.filter((category) => settings.categories.includes(category.id));
  const compiled: CompiledCategory[] = categories.map((category) => {
    const builtIn = category.groups.filter((group) => !settings.disabledGroups.includes(groupKey(category.id, group.id))).flatMap((group) => group.patterns);
    const user = resolveScopedPatterns(lines(settings.extraPatterns[category.id] ?? ''), repo);
    return { category, builtIn: compileGlobs(builtIn), custom: compileGlobs(user.includes), rescues: compileGlobs(user.excludes) };
  });
  const cache = new Map<string, Category | null>();

  const explain = (path: string): Verdict => {
    let rescuedBy: string | null = null;
    for (const entry of compiled) {
      const rescue = entry.rescues.firstMatch(path);
      if (rescue !== null) {
        rescuedBy = '!' + rescue;
        continue;
      }
      const fromBuiltIn = entry.builtIn.firstMatch(path);
      if (fromBuiltIn !== null) return { category: entry.category, pattern: fromBuiltIn, source: 'built-in' };
      const fromCustom = entry.custom.firstMatch(path);
      if (fromCustom !== null) return { category: entry.category, pattern: fromCustom, source: 'custom' };
    }
    return { category: null, rescuedBy };
  };

  return {
    categories,
    explain,
    categorize(path: string): Category | null {
      let result = cache.get(path);
      if (result === undefined) {
        result = explain(path).category;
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
