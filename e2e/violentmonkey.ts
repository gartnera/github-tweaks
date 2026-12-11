/**
 * The userscript as people run it: installed through Violentmonkey's own install page into Playwright's Chromium
 * (headless, persistent profile), with Chrome's per-extension "Allow User Scripts" switched on, which its MV3 build
 * needs for chrome.userScripts. The extension is the official MV3 release, fetched once by `pnpm e2e:install`.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import { chromium } from '@playwright/test';
import { REVIEWER_STATE, TEST_REPO, USERSCRIPT, VIOLENTMONKEY_DIR, WORK, ensureDir } from './env.ts';

export interface LaunchOptions {
  /** A visible window: one window, its tabs reused, for `pnpm try`. */
  readonly headed?: boolean;
  /** A github.com page the script runs on (a diff page: the script marks it): warmed up in the tab that is kept. */
  readonly warmUrl?: string;
  /** Progress, with the time since launch. */
  readonly log?: (message: string) => void;
  /**
   * Playwright's own SIGINT/SIGTERM/SIGHUP handling, which kills the browser and exits at once (default on). Off for
   * `pnpm try`, which handles them itself so the browser closes and the pull request is cleaned up first.
   */
  readonly handleSignals?: boolean;
}

export interface Launched {
  readonly context: BrowserContext;
  /** The one tab left open, on `warmUrl` with the script running. */
  readonly page: Page;
}

export async function launchWithViolentmonkey(profileName: string, signedIn: boolean, options: LaunchOptions = {}): Promise<Launched> {
  if (!existsSync(join(VIOLENTMONKEY_DIR, 'manifest.json'))) throw new Error('Violentmonkey is not unpacked at ' + VIOLENTMONKEY_DIR + ': run pnpm e2e:install');
  const started = Date.now();
  const step = (message: string): void => options.log?.(message + ' (' + String(Date.now() - started) + ' ms)');
  const profile = join(ensureDir(join(WORK, 'profiles')), profileName);
  rmSync(profile, { recursive: true, force: true });
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: options.headed !== true,
    viewport: { width: 1440, height: 1000 },
    handleSIGINT: options.handleSignals !== false,
    handleSIGTERM: options.handleSignals !== false,
    handleSIGHUP: options.handleSignals !== false,
    args: ['--disable-extensions-except=' + VIOLENTMONKEY_DIR, '--load-extension=' + VIOLENTMONKEY_DIR],
  });
  // The window's first tab does every step and is never closed: closing a window's last tab closes the window.
  const page = context.pages()[0] ?? (await context.newPage());
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const id = new URL(worker.url()).host;
  step('browser up');

  await page.goto('chrome://extensions/?id=' + id);
  const allow = page.locator('#allow-user-scripts');
  if ((await allow.evaluate((el) => (el as unknown as { checked?: boolean }).checked)) !== true) await allow.click();
  step('user scripts allowed');

  await installFromServer(context, worker);
  step('script installed');
  if (signedIn) {
    const state = JSON.parse(readFileSync(REVIEWER_STATE, 'utf8')) as { cookies: Parameters<BrowserContext['addCookies']>[0] };
    await context.addCookies(state.cookies);
  }
  await warmUp(page, worker, options.warmUrl ?? 'https://github.com/' + TEST_REPO + '/pull/1/files');
  step('script running');
  // Leave no install or settings tabs behind (Violentmonkey's confirm tab looks stuck once it has installed).
  for (const other of context.pages()) if (other !== page) await other.close();
  return { context, page };
}

/** Serves the built script on 127.0.0.1 and clicks Install on Violentmonkey's confirm page the moment it shows. */
/** Whether Violentmonkey has a script saved (its MV3 build keeps them in chrome.storage.local under `scr:<id>`). */
async function scriptSaved(worker: Worker): Promise<boolean> {
  return worker.evaluate(async () => {
    const api = (globalThis as unknown as { chrome: { storage: { local: { get(keys: null): Promise<Record<string, unknown>> } } } }).chrome;
    return Object.keys(await api.storage.local.get(null)).some((key) => key.startsWith('scr:'));
  });
}

async function installFromServer(context: BrowserContext, worker: Worker): Promise<void> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
    response.end(readFileSync(USERSCRIPT));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as AddressInfo).port;
    const isConfirm = (candidate: Page): boolean => candidate.url().includes('/confirm/');
    // A tab of its own: Violentmonkey turns it into its confirm tab and closes it after the install. Not awaited:
    // Violentmonkey takes the navigation over, so it never finishes loading.
    const opener = await context.newPage();
    void opener.goto('http://127.0.0.1:' + String(port) + '/github-tweaks.user.js', { waitUntil: 'commit' }).catch(() => undefined);
    // Polled: Playwright reports the new tab while it is still about:blank, before it has the confirm page's URL.
    let found: Page | undefined;
    for (let waited = 0; found === undefined && waited < 20_000; waited += 50) {
      found = context.pages().find(isConfirm);
      if (found === undefined) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (found === undefined) throw new Error('Violentmonkey did not open its install page');
    // Its buttons have no accessible role tree Playwright can see on the extension page: match the text.
    await found.locator('button').filter({ hasText: /^\s*Install\s*$/ }).first().click();
    // The confirm page looks the same before and after: ask Violentmonkey's storage when the script is saved, then close
    // the tab (it never closes itself in this build). warmUp checks that the script really runs.
    for (let waited = 0; waited < 5000 && !(await scriptSaved(worker)); waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!found.isClosed()) await found.close();
  } finally {
    server.close();
  }
}

/**
 * Violentmonkey registers its scripts with chrome.userScripts lazily, on the first matching navigation, so the first
 * github.com page after an install runs without the script. Load the page until the script really runs on it.
 */
async function warmUp(page: Page, worker: Worker, url: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await page.goto(url);
    const registered = await worker.evaluate(async () => {
      const api = (globalThis as unknown as { chrome: { userScripts: { getScripts(): Promise<unknown[]> } } }).chrome;
      return (await api.userScripts.getScripts()).length;
    });
    const ran = await page
      .waitForFunction(() => document.documentElement.hasAttribute('data-ght-split'), undefined, { timeout: registered > 0 ? 5000 : 500 })
      .then(() => true, () => false);
    if (registered > 0 && ran) return;
  }
  throw new Error('the script never ran under Violentmonkey');
}
