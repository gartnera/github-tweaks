import { test as base } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import { REVIEWER_STATE, hasReviewerSession } from './env.ts';
import type { PrUi } from './previews.ts';
import { setPrUi } from './previews.ts';
import { launchWithViolentmonkey } from './violentmonkey.ts';

export type Manager = 'inject' | 'violentmonkey';

/**
 * Project options: `prUi` sets the reviewer's feature previews once per worker (signed-in projects); `manager` says
 * how the userscript gets into the page: injected by the harness, or installed in a real Violentmonkey.
 */
export const test = base.extend<{ signedIn: boolean }, { prUi: PrUi | null; manager: Manager; previews: void; vmContext: BrowserContext | null }>({
  prUi: [null, { option: true, scope: 'worker' }],
  manager: ['inject', { option: true, scope: 'worker' }],
  previews: [
    async ({ prUi, browser }, use) => {
      if (prUi !== null && hasReviewerSession()) {
        const context = await browser.newContext({ storageState: REVIEWER_STATE });
        await setPrUi(context, prUi);
        await context.close();
      }
      await use();
    },
    { scope: 'worker', auto: true },
  ],
  vmContext: [
    async ({ manager, prUi }, use, workerInfo) => {
      if (manager !== 'violentmonkey') return use(null);
      const { context, page } = await launchWithViolentmonkey(workerInfo.project.name, prUi !== null && hasReviewerSession());
      // Every test opens its own tab.
      await page.close();
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],
  // Under Violentmonkey every test gets a fresh tab in the one extension profile.
  page: async ({ manager, vmContext, page }, use) => {
    if (manager !== 'violentmonkey' || vmContext === null) return use(page);
    const tab = await vmContext.newPage();
    await use(tab);
    await tab.close();
  },
  signedIn: async ({ prUi }, use) => {
    await use(prUi !== null);
  },
});

export { expect } from '@playwright/test';
