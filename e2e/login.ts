/**
 * Signs the reviewer account in to github.com and saves only the browser session (cookies) to
 * .e2e/auth/reviewer.json, mode 600. Credentials are read from GHT_CREDENTIALS_FILE and go nowhere but the
 * login form: nothing here prints them, and no trace or video is recorded.
 *
 *   pnpm e2e:login            headless; fails if GitHub asks for something it cannot answer
 *   pnpm e2e:login --headed   a window opens, so you can finish a device-verification or passkey prompt yourself
 */
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { AUTH_DIR, REVIEWER_STATE, WORK, ensureDir, loadCredentials, lockDown } from './env.ts';
import { totp } from './totp.ts';

const LOG = join(ensureDir(WORK), 'login.log');
function log(message: string): void {
  const line = new Date().toISOString() + ' ' + message;
  console.log(line);
  appendFileSync(LOG, line + '\n');
}

const headed = process.argv.includes('--headed');
const credentials = loadCredentials();
ensureDir(AUTH_DIR);

const browser = await chromium.launch({ headless: !headed });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('https://github.com/login');
  await page.locator('#login_field').fill(credentials.username);
  await page.locator('#password').fill(credentials.password);
  await Promise.all([page.waitForLoadState('domcontentloaded'), page.locator('input[type="submit"][name="commit"]').click()]);
  log('submitted the login form');

  if (/\/sessions\/two-factor/.test(new URL(page.url()).pathname)) {
    if (credentials.totpSecret === null) {
      if (!headed) throw new Error('GitHub asks for two-factor and the credentials file has no TEST_TOTP_SECRET; rerun with --headed');
      log('two-factor prompt: finish it in the browser window');
    } else {
      if (!/\/sessions\/two-factor\/app/.test(page.url())) await page.goto('https://github.com/sessions/two-factor/app');
      await page.locator('#app_totp').fill(totp(credentials.totpSecret));
      log('entered the authenticator code');
    }
  }
  if (/\/sessions\/verified-device/.test(new URL(page.url()).pathname)) {
    if (!headed) throw new Error('GitHub asks to verify this device by email; rerun with --headed and enter the code');
    log('device verification: enter the emailed code in the browser window');
  }

  await page.waitForFunction(() => document.querySelector('meta[name="user-login"]')?.getAttribute('content'), undefined, { timeout: headed ? 300_000 : 30_000 });
  const signedIn = await page.evaluate(() => document.querySelector('meta[name="user-login"]')?.getAttribute('content') ?? '');
  if (signedIn.toLowerCase() !== credentials.username.toLowerCase()) throw new Error('signed in, but as a different account than the credentials file names');
  await context.storageState({ path: REVIEWER_STATE });
  lockDown(REVIEWER_STATE);
  log('signed in; session saved to ' + REVIEWER_STATE);
} catch (error) {
  // First line only: Playwright appends a call log, which is not worth the risk of echoing a typed value.
  log('login failed: ' + (error instanceof Error ? error.message : String(error)).split('\n')[0]);
  process.exitCode = 1;
} finally {
  await browser.close();
}
