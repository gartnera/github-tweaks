import { repoFromPathname } from '../core/repo-rules';

/** `/owner/repo/pull/N` from any of the pull request's paths, or null off a pull request. */
export function pullPathOf(pathname: string): string | null {
  return /^\/[^/]+\/[^/]+\/pull\/\d+/.exec(pathname)?.[0] ?? null;
}

export function repoOf(pathname: string): string | null {
  return repoFromPathname(pathname);
}

/** Pages that list changed files: a pull request's Files changed (classic `/files`, React `/changes`), a commit, a compare. */
export function isDiffPage(pathname: string): boolean {
  return /^\/[^/]+\/[^/]+\/(?:pull\/\d+\/(?:files|changes)|commit\/[0-9a-f]{7,40}|compare\/)/i.test(pathname);
}

export function viewerLogin(): string | null {
  const login = document.querySelector<HTMLMetaElement>('meta[name="user-login"]')?.content.trim() ?? '';
  return login === '' ? null : login;
}

/** The pull request's author as the page header names them, in either UI. */
export function authorLogin(): string | null {
  const react = [...document.querySelectorAll<HTMLAnchorElement>('[data-component="PageHeader"] a.text-bold[href]')].find((link) => /^\/[^/]+\/?$/.test(link.getAttribute('href') ?? ''));
  const legacy = document.querySelector<HTMLAnchorElement>('.gh-header-meta a.author');
  const login = (react ?? legacy)?.textContent?.trim().replace(/^@/, '') ?? '';
  return login === '' ? null : login;
}
