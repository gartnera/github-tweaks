import { build } from 'vite';
import { readFileSync } from 'node:fs';
import type { FullConfig } from '@playwright/test';
import { REVIEWER_STATE, ROOT, SIGNATURE_BUNDLE, WORK, hasReviewerSession } from './env.ts';

/**
 * Stops the run before any test when a signed-in project is selected and the saved session has expired, so an expired
 * session reads as "log in again" rather than as failing tests (and nobody retries logins against GitHub's limits).
 */
function checkSession(config: FullConfig): void {
  const signedIn = config.projects.some((project) => (project.use as { prUi?: unknown }).prUi != null);
  if (!signedIn || !hasReviewerSession()) return;
  const state = JSON.parse(readFileSync(REVIEWER_STATE, 'utf8')) as { cookies: Array<{ name: string; expires: number }> };
  const session = state.cookies.find((cookie) => cookie.name === 'user_session');
  if (session === undefined || (session.expires > 0 && session.expires * 1000 < Date.now())) {
    throw new Error('the saved reviewer session has expired: run pnpm e2e:login');
  }
  const days = Math.floor((session.expires * 1000 - Date.now()) / 86_400_000);
  console.log('[e2e] reviewer session valid for ' + String(days) + ' more day(s)');
}

/** Bundles src/testing/signature.ts for the browser: injected as an init script, so GitHub's CSP does not apply. */
export default async function globalSetup(config: FullConfig): Promise<void> {
  checkSession(config);
  await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      lib: { entry: ROOT + '/src/testing/signature.ts', formats: ['iife'], name: 'GhtSignature', fileName: () => 'signature.js' },
      outDir: WORK + '/bundle',
      emptyOutDir: true,
      minify: false,
    },
  });
  console.log('[e2e] signature bundle at ' + SIGNATURE_BUNDLE);
}
