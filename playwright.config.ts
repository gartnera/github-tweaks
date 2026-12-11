import { defineConfig } from '@playwright/test';
import { REVIEWER_STATE, WORK, hasReviewerSession } from './e2e/env.ts';
import type { PrUi } from './e2e/previews.ts';
import type { Manager } from './e2e/fixtures.ts';

const signedIn = /(split|review|navigation|capture|snapshots)\.spec\.ts$/;
const viaManager = /(split|review|navigation|manager)\.spec\.ts$/;
// No traces when signed in: they would hold the reviewer's session cookies.
const reviewer = (prUi: PrUi, manager: Manager = 'inject') => ({ trace: 'off' as const, prUi, manager, ...(hasReviewerSession() ? { storageState: REVIEWER_STATE } : {}) });

export default defineConfig<{ prUi: PrUi | null; manager: Manager }>({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  testMatch: /.*\.spec\.ts$/,
  // One at a time: the tests share the testing repository and one reviewer account, whose previews the projects flip.
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['html', { outputFolder: WORK + '/report', open: 'never' }]],
  outputDir: WORK + '/results',
  // GHT_SLOWMO=<ms> slows every action down, for watching a run with --headed (pnpm e2e:watch).
  use: { viewport: { width: 1440, height: 1000 }, screenshot: 'only-on-failure', launchOptions: { slowMo: Number(process.env.GHT_SLOWMO ?? 0) } },
  projects: [
    { name: 'public', testMatch: /(split|capture|snapshots)\.spec\.ts$/, use: { trace: 'retain-on-failure', prUi: null } },
    // The reviewer's account in GitHub's classic pull request UI, then with the new one's feature previews on.
    { name: 'reviewer-classic', testMatch: signedIn, use: reviewer('classic') },
    { name: 'reviewer-new', testMatch: signedIn, use: reviewer('new') },
    // The same flows with the script installed in a real Violentmonkey (MV3, chrome.userScripts), in the new PR UI.
    { name: 'violentmonkey', testMatch: viaManager, use: reviewer('new', 'violentmonkey') },
  ],
});
