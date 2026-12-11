import type { BrowserContext, Locator, Page } from '@playwright/test';
import { TEST_REPO } from './env.ts';

/** GitHub's feature previews behind "the new PR UI", by their name in the Feature preview dialog. */
export const PR_UI_PREVIEWS = ['New Pull Requests Overview', 'New Files Changed Experience'] as const;

export type PrUi = 'classic' | 'new';

/** The toggle of the preview the dialog shows, once the dialog shows `name` (its heading names the toggle). */
async function toggleFor(page: Page, dialog: Locator, name: string): Promise<Locator> {
  await dialog.getByText(name, { exact: true }).click();
  const toggle = dialog.locator('button[aria-pressed]').first();
  await page.waitForFunction(
    (wanted) => {
      const button = document.querySelector('[role="dialog"] button[aria-pressed]');
      const heading = button?.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => document.getElementById(id)?.textContent?.trim()).join(' ') ?? '';
      return heading.includes(wanted);
    },
    name,
  );
  return toggle;
}

async function openDialog(page: Page): Promise<Locator> {
  await page.goto('https://github.com/' + TEST_REPO);
  await page.getByRole('button', { name: /user navigation/i }).first().click();
  await page.getByText(/^Feature preview/).first().click();
  return page.getByRole('dialog', { name: 'Feature Preview' });
}

/** Reads the reviewer's previews, by name. */
export async function readPrUi(context: BrowserContext): Promise<Record<string, boolean>> {
  const page = await context.newPage();
  try {
    const dialog = await openDialog(page);
    const out: Record<string, boolean> = {};
    for (const name of PR_UI_PREVIEWS) out[name] = (await (await toggleFor(page, dialog, name)).getAttribute('aria-pressed')) === 'true';
    return out;
  } finally {
    await page.close();
  }
}

/**
 * Turns the reviewer account's previews on or off through the Feature preview dialog (avatar menu), then reads them
 * back in a fresh page. They are account settings, so projects needing different ones run one after the other.
 */
export async function setPrUi(context: BrowserContext, ui: PrUi): Promise<void> {
  const page = await context.newPage();
  try {
    const dialog = await openDialog(page);
    for (const name of PR_UI_PREVIEWS) {
      const toggle = await toggleFor(page, dialog, name);
      if (((await toggle.getAttribute('aria-pressed')) === 'true') !== (ui === 'new')) {
        // The switch flips before GitHub has saved it: wait for the write, or moving on can lose it.
        const saved = page.waitForResponse((response) => response.request().method() !== 'GET', { timeout: 10_000 }).catch(() => null);
        await toggle.click();
        await page.waitForFunction((want) => document.querySelector('[role="dialog"] button[aria-pressed]')?.getAttribute('aria-pressed') === want, String(ui === 'new'));
        await saved;
        await page.waitForTimeout(500);
      }
    }
  } finally {
    await page.close();
  }
  const state = await readPrUi(context);
  const wrong = PR_UI_PREVIEWS.filter((name) => state[name] !== (ui === 'new'));
  if (wrong.length > 0) throw new Error('feature previews did not stick for ' + ui + ': ' + wrong.join(', '));
}
