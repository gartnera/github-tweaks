/**
 * Opens a visible Chromium for trying the script by hand: Violentmonkey with the freshly built script installed,
 * signed in as the reviewer, in the chosen PR UI, with a fresh fixture pull request that requests their review (so it
 * shows in notifications). Tabs: notifications, the pull request, its files. Close the browser to finish: the pull
 * request is then closed and its branch deleted (unless it was merged, which deletes nothing but the branch).
 *
 *   pnpm try [--ui classic|new]
 */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { REVIEWER_STATE, TEST_REPO, WORK, ensureDir, hasReviewerSession, loadCredentials } from './env.ts';
import { cleanUp, createFixturePull, pullState, requestReview } from './github.ts';
import type { PrUi } from './previews.ts';
import { setPrUi } from './previews.ts';
import { launchWithViolentmonkey } from './violentmonkey.ts';

const logFile = join(ensureDir(WORK), 'try.log');
const log = (message: string): void => {
  const line = new Date().toISOString() + ' ' + message;
  console.log(line);
  appendFileSync(logFile, line + '\n');
};

const uiFlag = process.argv.indexOf('--ui');
const ui = (uiFlag > 0 ? process.argv[uiFlag + 1] : 'new') as PrUi;
if (ui !== 'classic' && ui !== 'new') throw new Error('--ui classic|new');
if (!hasReviewerSession()) throw new Error('no reviewer session: run pnpm e2e:login');

const pull = await createFixturePull('try');
log('fixture pull request #' + String(pull.number) + ' https://github.com' + pull.path);
try {
  await requestReview(pull.number, loadCredentials().username);
  // Previews are switched in a hidden browser first, the same way the tests do it, before the window opens.
  log('setting the ' + ui + ' PR UI');
  const hidden = await chromium.launch();
  try {
    const context = await hidden.newContext({ storageState: REVIEWER_STATE, viewport: { width: 1440, height: 1000 } });
    await setPrUi(context, ui);
  } finally {
    await hidden.close();
  }
  log('opening the browser');
  // A profile per run, so a new session can start while an old window is still open.
  const context = await launchWithViolentmonkey('try-' + String(Date.now()), true, true);
  // Playwright dismisses dialogs nobody handles, so with "Ask before Approve and merge" switched on the answer would
  // always be Cancel. Accept them instead, and log that one was shown.
  context.on('page', (page) => page.on('dialog', (dialog) => { log('dialog accepted: ' + dialog.message().split('\n')[0]); void dialog.accept(); }));
  for (const page of context.pages()) page.on('dialog', (dialog) => { log('dialog accepted: ' + dialog.message().split('\n')[0]); void dialog.accept(); });
  const [first] = context.pages();
  const notifications = first ?? (await context.newPage());
  await notifications.goto('https://github.com/notifications?query=' + encodeURIComponent('repo:' + TEST_REPO));
  await (await context.newPage()).goto('https://github.com' + pull.path);
  await (await context.newPage()).goto('https://github.com' + pull.path + '/files');
  log('ready; close the browser window when done');
  await new Promise<void>((resolve) => context.on('close', () => resolve()));
} finally {
  const state = await pullState(pull.number).catch(() => null);
  log('pull request #' + String(pull.number) + ' ended ' + (state === null ? 'unknown' : state.merged ? 'merged' : state.state));
  await cleanUp(pull).catch((error: unknown) => log('clean-up failed: ' + String(error).split('\n')[0]));
  log('cleaned up');
}
