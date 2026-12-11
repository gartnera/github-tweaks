/**
 * The userscript as people run it: installed through Violentmonkey's own install page into Playwright's Chromium
 * (headless, persistent profile), with Chrome's per-extension "Allow User Scripts" switched on, which its MV3 build
 * needs for chrome.userScripts. The extension is the official MV3 release, fetched once by `pnpm e2e:install`.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Worker } from '@playwright/test';
import { chromium } from '@playwright/test';
import { REVIEWER_STATE, TEST_REPO, USERSCRIPT, VIOLENTMONKEY_DIR, WORK, ensureDir } from './env.ts';

export async function launchWithViolentmonkey(profileName: string, signedIn: boolean, headed = false): Promise<BrowserContext> {
  if (!existsSync(join(VIOLENTMONKEY_DIR, 'manifest.json'))) throw new Error('Violentmonkey is not unpacked at ' + VIOLENTMONKEY_DIR + ': run pnpm e2e:install');
  const profile = join(ensureDir(join(WORK, 'profiles')), profileName);
  rmSync(profile, { recursive: true, force: true });
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: !headed,
    viewport: { width: 1440, height: 1000 },
    args: ['--disable-extensions-except=' + VIOLENTMONKEY_DIR, '--load-extension=' + VIOLENTMONKEY_DIR],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;

  const settings = await context.newPage();
  await settings.goto('chrome://extensions/?id=' + id);
  const allow = settings.locator('#allow-user-scripts');
  if ((await allow.evaluate((el) => (el as unknown as { checked?: boolean }).checked)) !== true) await allow.click();
  await settings.close();

  await installFromServer(context);
  await warmUp(context, worker);
  if (signedIn) {
    const state = JSON.parse(readFileSync(REVIEWER_STATE, 'utf8')) as { cookies: Parameters<BrowserContext['addCookies']>[0] };
    await context.addCookies(state.cookies);
  }
  // Leave no install or settings tabs behind (Violentmonkey's confirm tab looks stuck once it has installed).
  const blank = headed ? await context.newPage() : null;
  for (const page of context.pages()) if (page !== blank) await page.close();
  return context;
}

/** Serves the built script on 127.0.0.1 and clicks Install on Violentmonkey's confirm page, as a person would. */
async function installFromServer(context: BrowserContext): Promise<void> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
    response.end(readFileSync(USERSCRIPT));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const confirm = context.waitForEvent('page', { predicate: (page) => page.url().includes('/confirm/'), timeout: 20_000 }).catch(() => null);
    const opener = await context.newPage();
    await opener.goto('http://127.0.0.1:' + String(port) + '/github-tweaks.user.js').catch(() => undefined);
    const page = (await confirm) ?? context.pages().find((candidate) => candidate.url().includes('/confirm/'));
    if (page === undefined) throw new Error('Violentmonkey did not open its install page');
    // Its buttons have no accessible role tree Playwright can see on the extension page: match the text.
    await page.locator('button').filter({ hasText: /^\s*Install\s*$/ }).first().click();
    // The confirm page closes itself once the script is saved; warmUp checks that it really runs.
    await page.waitForEvent('close', { timeout: 5000 }).catch(() => undefined);
  } finally {
    server.close();
  }
}

/**
 * Violentmonkey registers its scripts with chrome.userScripts lazily, on the first matching navigation, so the first
 * github.com page after an install runs without the script. Load pages until the script really runs on one.
 */
async function warmUp(context: BrowserContext, worker: Worker): Promise<void> {
  const page = await context.newPage();
  try {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await page.goto('https://github.com/' + TEST_REPO + '/pull/1/files');
      const registered = await worker.evaluate(async () => {
        const api = (globalThis as unknown as { chrome: { userScripts: { getScripts(): Promise<unknown[]> } } }).chrome;
        return (await api.userScripts.getScripts()).length;
      });
      const ran = await page
        .waitForFunction(() => document.documentElement.hasAttribute('data-ght-split'), undefined, { timeout: 5000 })
        .then(() => true, () => false);
      if (registered > 0 && ran) return;
    }
    throw new Error('the script never ran under Violentmonkey');
  } finally {
    await page.close();
  }
}
