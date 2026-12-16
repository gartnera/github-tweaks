import type { BrowserContext, Locator, Page } from '@playwright/test';
import { test } from '@playwright/test';
import type { Settings } from '../src/core/settings.ts';
import { DEFAULT_SETTINGS } from '../src/core/settings.ts';
import { userscriptSource } from './inject.ts';

export { userscriptSource, waitForQuiet } from './inject.ts';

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
