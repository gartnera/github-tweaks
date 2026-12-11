import { readFileSync } from 'node:fs';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { test } from '@playwright/test';
import type { Settings } from '../src/core/settings.ts';
import { DEFAULT_SETTINGS } from '../src/core/settings.ts';
import { USERSCRIPT } from './env.ts';

/**
 * The built userscript as an init script, with a stand-in for the userscript manager's GM_* API (values in
 * localStorage, styles as <style>, menu commands on window.__ghtMenu). Init scripts are injected over CDP, so GitHub's
 * CSP does not apply, and they run in the page's own world, as a userscript's fetch does in Chrome.
 */
export function userscriptSource(settings: Partial<Settings> = {}): string {
  const bundle = readFileSync(USERSCRIPT, 'utf8');
  return [
    '(() => {',
    'if (window.top !== window) return;',
    "const KEY = '__ght_gm__';",
    'const preset = ' + JSON.stringify(settings) + ';',
    "const store = JSON.parse(localStorage.getItem(KEY) || '{}');",
    'if (Object.keys(preset).length > 0) store.settings = { ...(store.settings || {}), ...preset };',
    'window.GM_getValue = (key, fallback) => (key in store ? store[key] : fallback);',
    'window.GM_setValue = (key, value) => { store[key] = value; localStorage.setItem(KEY, JSON.stringify(store)); };',
    "window.GM_addStyle = (css) => { const style = document.createElement('style'); style.textContent = css; (document.head || document.documentElement).append(style); return style; };",
    'window.GM_registerMenuCommand = (name, fn) => { (window.__ghtMenu = window.__ghtMenu || {})[name] = fn; return name; };',
    'const run = () => {',
    bundle,
    '};',
    "if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true }); else run();",
    '})();',
  ].join('\n');
}

/**
 * Puts the userscript in the page: injected, or, in the Violentmonkey projects, already installed there (a preset needs
 * the injected stand-in, so such a test is skipped under Violentmonkey; its settings go through the script's dialog).
 */
export async function installUserscript(target: BrowserContext | Page, settings: Partial<Settings> = {}): Promise<void> {
  if ((test.info().project.use as { manager?: string }).manager === 'violentmonkey') {
    const differs = Object.entries(settings).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(DEFAULT_SETTINGS[key as keyof Settings]));
    test.skip(differs, 'settings other than the defaults need the injected harness');
    return;
  }
  await target.addInitScript({ content: userscriptSource(settings) });
}

/**
 * Resolves once the page has gone `quietMs` without DOM insertions or removals outside the userscript's own UI. GitHub's
 * new Files changed view redraws its whole diff list once shortly after load; a click landing in that redraw is lost.
 */
export async function waitForQuiet(page: Page, quietMs = 1000, maxMs = 15_000): Promise<void> {
  await page.evaluate(
    ([quiet, max]) =>
      new Promise<void>((resolve) => {
        let timer = window.setTimeout(done, quiet);
        const cap = window.setTimeout(done, max);
        const observer = new MutationObserver((mutations) => {
          const foreign = mutations.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => !(n instanceof Element && n.closest('[data-ght-ui]')) && !(n.parentElement?.closest('[data-ght-ui]'))));
          if (!foreign) return;
          window.clearTimeout(timer);
          timer = window.setTimeout(done, quiet);
        });
        observer.observe(document.body, { childList: true, subtree: true });
        function done(): void {
          observer.disconnect();
          window.clearTimeout(timer);
          window.clearTimeout(cap);
          resolve();
        }
      }),
    [quietMs, maxMs] as const,
  );
}

/** The userscript's summary of its last pass: `<view>:<tests>/<total>`, or null when it split nothing. */
export async function splitSummary(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.getAttribute('data-ght-split'));
}

/** A click with ⌘ (Ctrl off a Mac) held from before, as a person does: the 🚀 is enabled only while the key is down. */
export async function instantClick(page: Page, target: Locator): Promise<void> {
  await page.keyboard.down('ControlOrMeta');
  try {
    await target.click({ modifiers: ['ControlOrMeta'] });
  } finally {
    await page.keyboard.up('ControlOrMeta');
  }
}
