import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Everything local the e2e layer keeps: browsers, the extension, the session, reports, logs. Git-ignored. */
export const WORK = join(ROOT, '.e2e');
export const AUTH_DIR = join(WORK, 'auth');
export const REVIEWER_STATE = join(AUTH_DIR, 'reviewer.json');
export const FIXTURE_DIR = join(ROOT, 'test', 'fixtures');
export const USERSCRIPT = join(ROOT, 'dist', 'github-tweaks.user.js');
/** The official Violentmonkey MV3 release, unpacked by `pnpm e2e:install`. */
export const VIOLENTMONKEY_VERSION = '2.50.0';
export const VIOLENTMONKEY_DIR = join(WORK, 'extensions', 'violentmonkey-' + VIOLENTMONKEY_VERSION);
/** src/testing/signature.ts for the browser, built by e2e/global-setup.ts. */
export const SIGNATURE_BUNDLE = join(WORK, 'bundle', 'signature.js');
/** An organization's: merge queues exist only there. */
export const TEST_REPO = process.env.GHT_TEST_REPO ?? 'gh-tweaks/github-tweaks-testing';
export const CREDENTIALS_FILE = process.env.GHT_CREDENTIALS_FILE ?? join(ROOT, '.env');
/** Opens the fixture pull requests: an admin of the testing repository's organization, unless GHT_AUTHOR says otherwise. */
export const AUTHOR = process.env.GHT_AUTHOR ?? 'gartnera';

export function ensureDir(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

export interface Credentials {
  readonly username: string;
  readonly password: string;
  readonly totpSecret: string | null;
}

/**
 * Reads KEY=VALUE lines: TEST_USER, TEST_PASSWORD and optional TEST_TOTP_SECRET (GITHUB_USERNAME, GITHUB_PASSWORD and
 * GITHUB_TOTP_SECRET also work). The values only ever go to the login form: never print or log them.
 */
export function loadCredentials(file = CREDENTIALS_FILE): Credentials {
  if (!existsSync(file)) throw new Error('credentials file not found: ' + file + ' (set GHT_CREDENTIALS_FILE)');
  const values = new Map<string, string>();
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match === null || match[1] === undefined) continue;
    values.set(match[1], (match[2] ?? '').replace(/^(['"])(.*)\1$/, '$2'));
  }
  const pick = (...keys: string[]): string | null => keys.map((key) => values.get(key)).find((value) => value !== undefined && value !== '') ?? null;
  const need = (...keys: string[]): string => {
    const value = pick(...keys);
    if (value === null) throw new Error('credentials file is missing ' + keys.join(' or '));
    return value;
  };
  return { username: need('TEST_USER', 'GITHUB_USERNAME'), password: need('TEST_PASSWORD', 'GITHUB_PASSWORD'), totpSecret: pick('TEST_TOTP_SECRET', 'GITHUB_TOTP_SECRET') };
}

export function hasReviewerSession(): boolean {
  return existsSync(REVIEWER_STATE);
}

export function lockDown(file: string): void {
  chmodSync(file, 0o600);
}
