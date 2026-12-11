/**
 * Opens a visible Chromium for trying the script by hand: Violentmonkey with the freshly built script installed,
 * signed in as the reviewer, in the chosen PR UI, with a fresh fixture pull request that requests their review. One
 * window, two tabs: the pull request and its files. Close the browser to finish: the pull
 * request is then closed and its branch deleted (unless it was merged, which deletes nothing but the branch). Stopping
 * the process ends it the same way, the browser closed first: Ctrl-C, SIGTERM or SIGHUP (a stopped background task), or
 * its parent going away (pnpm killed outright). A second signal exits at once, without the clean-up.
 *
 *   pnpm try [--ui classic|new]
 */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { chromium } from '@playwright/test';
import { REVIEWER_STATE, WORK, ensureDir, hasReviewerSession, loadCredentials } from './env.ts';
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

// The task that ran this may be gone with its pipe: a failed write to stdout must not end the process before clean-up.
process.stdout.on('error', () => undefined);

/** Ends the session as closing the window does; before the window is up, the setup stops at its next step. */
let pendingStop: string | null = null;
let stop: ((reason: string) => void) | null = null;
const requestStop = (reason: string): void => {
  pendingStop ??= reason;
  stop?.(reason);
};
const checkStop = (): void => {
  if (pendingStop !== null) throw new Error('stopped (' + pendingStop + ')');
};
let signals = 0;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    signals += 1;
    if (signals > 1) {
      log(signal + ' again: exiting without clean-up');
      process.exit(130);
    }
    log(signal + ' received: closing the browser');
    requestStop(signal);
  });
}
// A stopped task can take pnpm down with no signal reaching this process, which is then handed to another parent.
const parent = process.ppid;
const watchdog = setInterval(() => {
  if (process.ppid !== parent) requestStop('parent process gone');
}, 1000);

const pull = await createFixturePull('try');
log('fixture pull request #' + String(pull.number) + ' https://github.com' + pull.path);
let context: BrowserContext | null = null;
try {
  checkStop();
  await requestReview(pull.number, loadCredentials().username);
  // Previews are switched in a hidden browser first, the same way the tests do it, before the window opens.
  log('setting the ' + ui + ' PR UI');
  const hidden = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  try {
    const context = await hidden.newContext({ storageState: REVIEWER_STATE, viewport: { width: 1440, height: 1000 } });
    await setPrUi(context, ui);
  } finally {
    await hidden.close();
  }
  checkStop();
  log('opening the browser');
  // One window: the setup runs in its first tab, which ends on the Files tab with the script running.
  const launched = await launchWithViolentmonkey('try-' + String(Date.now()), true, { headed: true, warmUrl: 'https://github.com' + pull.path + '/files', log, handleSignals: false });
  context = launched.context;
  const files = launched.page;
  checkStop();
  // Playwright dismisses dialogs nobody handles, so with "Ask before Approve and merge" switched on the answer would
  // always be Cancel. Accept them instead, and log that one was shown.
  const accept = (page: Page): void => {
    page.on('dialog', (dialog) => {
      log('dialog accepted: ' + dialog.message().split('\n')[0]);
      void dialog.accept();
    });
  };
  context.on('page', accept);
  accept(files);
  const conversation = await context.newPage();
  await conversation.goto('https://github.com' + pull.path);
  await conversation.bringToFront();
  log('ready; close the browser window when done');
  const open = context;
  const reason = await new Promise<string>((resolve) => {
    open.on('close', () => resolve('window closed'));
    stop = resolve;
    if (pendingStop !== null) resolve(pendingStop);
  });
  log('ending: ' + reason);
} finally {
  clearInterval(watchdog);
  if (context !== null) await context.close().catch(() => undefined);
  const state = await pullState(pull.number).catch(() => null);
  log('pull request #' + String(pull.number) + ' ended ' + (state === null ? 'unknown' : state.merged ? 'merged' : state.state));
  await cleanUp(pull).catch((error: unknown) => log('clean-up failed: ' + String(error).split('\n')[0]));
  log('cleaned up');
}
process.exit(0);
