import { expect, test } from './fixtures.ts';
import type { FixturePull } from './github.ts';
import { sharedFixturePull } from './github.ts';
import { splitSummary, waitForQuiet } from './userscript.ts';

/** Violentmonkey projects only: what the injected harness fakes, done for real. */
test.skip(({ manager, signedIn }) => manager !== 'violentmonkey' || !signedIn, 'Violentmonkey projects only');

let pull: FixturePull;
test.beforeAll(async () => {
  pull = await sharedFixturePull('split');
});

test('settings saved in the dialog persist through GM storage and apply', async ({ page }) => {
  await page.goto('https://github.com' + pull.path);
  await expect(page.locator('.ght-review')).toBeVisible();
  const setTestSplit = async (on: boolean): Promise<void> => {
    // The settings are a click away in the review box's footer (and in the manager's menu).
    await page.locator('.ght-review [data-ght-action="comment"]').click();
    await page.locator('.ght-panel').getByRole('button', { name: 'github-tweaks settings' }).click();
    const box = page.locator('dialog.ght-settings input[name="testSplit"]');
    await box.setChecked(on);
    await page.locator('dialog.ght-settings').getByRole('button', { name: 'Save' }).click();
  };
  try {
    await setTestSplit(false);
    await page.goto('https://github.com' + pull.path + '/files');
    await page.locator('[role="region"] h3, .file-header').first().waitFor();
    await waitForQuiet(page);
    expect(await splitSummary(page), 'test split still on after switching it off').toBeNull();
  } finally {
    await page.goto('https://github.com' + pull.path);
    await expect(page.locator('.ght-review')).toBeVisible();
    await setTestSplit(true);
  }
  await page.goto('https://github.com' + pull.path + '/files');
  await expect.poll(() => splitSummary(page)).toMatch(/:\d+\/\d+$/);
});
