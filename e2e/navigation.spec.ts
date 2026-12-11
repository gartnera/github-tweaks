import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { REVIEWER_STATE, hasReviewerSession, loadCredentials } from './env.ts';
import type { FixturePull } from './github.ts';
import { cleanUp, createFixturePull, pullState, requestReview, reviews } from './github.ts';
import { installUserscript, waitForQuiet } from './userscript.ts';

/**
 * Reaching a pull request the way people do: from the notifications inbox, a soft navigation in GitHub's app, so the
 * userscript runs once on /notifications and has to follow the page to the pull request.
 */
test.skip(!hasReviewerSession(), 'no reviewer session: run pnpm e2e:login first');
test.skip(({ signedIn }) => !signedIn, 'reviewer projects only');

/** Review requests only reach the inbox with web notifications on for "Participating": turned on once if off. */
test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ storageState: REVIEWER_STATE });
  const page = await context.newPage();
  await page.goto('https://github.com/settings/notifications');
  const participating = page.locator('button:has-text("Notify me")').nth(1);
  await participating.waitFor();
  if (!/On GitHub/i.test((await participating.textContent()) ?? '')) {
    await participating.click();
    // Primer's select list: an option with aria-selected, not a real checkbox.
    const option = page.getByRole('option', { name: 'On GitHub' });
    if ((await option.getAttribute('aria-selected')) !== 'true') await option.click();
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(participating).toContainText(/on GitHub/i);
  }
  await context.close();
});

/** The script's console lines and GitHub's answers to its writes, attached to the report. */
function record(page: Page): string[] {
  const lines: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('[github-tweaks]')) lines.push('console ' + message.type() + ': ' + message.text());
  });
  page.on('pageerror', (error) => lines.push('pageerror: ' + error.message));
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) lines.push('navigated: ' + frame.url());
  });
  page.on('response', (response) => {
    if (!/page_data\/(submit_review|merge)\b/.test(response.url())) return;
    void response.text().then(
      (body) => lines.push('response ' + String(response.status()) + ' ' + new URL(response.url()).pathname + ': ' + body.slice(0, 400)),
      () => lines.push('response ' + String(response.status()) + ' ' + response.url()),
    );
  });
  return lines;
}

async function openFromNotifications(page: Page, pull: FixturePull): Promise<'soft' | 'full'> {
  const link = page.locator('a[href*="' + pull.path + '"]').first();
  // The notification lands a few seconds after the review request.
  await expect(async () => {
    await page.goto('https://github.com/notifications?query=repo%3A' + encodeURIComponent(pull.path.split('/').slice(1, 3).join('/')));
    await expect(link).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 90_000, intervals: [2000, 5000] });
  const documentsBefore = await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + String(performance.timeOrigin));
  await link.click();
  await page.waitForURL((url) => url.pathname.startsWith(pull.path));
  const documentsAfter = await page.evaluate(() => performance.getEntriesByType('navigation').length + ':' + String(performance.timeOrigin));
  const kind = documentsBefore === documentsAfter ? 'soft' : 'full';
  test.info().annotations.push({ type: 'navigation', description: kind });
  console.log('[e2e] ' + test.info().project.name + ': notifications to pull request was a ' + kind + ' navigation');
  return kind;
}

test('Approve works on a pull request opened from notifications', async ({ page }) => {
  const reviewer = loadCredentials().username;
  const pull = await createFixturePull('notify');
  const lines = record(page);
  try {
    await requestReview(pull.number, reviewer);
    await installUserscript(page);
    await openFromNotifications(page, pull);
    const button = page.locator('.ght-bar [data-ght-action="approve"]');
    await expect(button).toBeEnabled();
    await waitForQuiet(page);
    await button.click();
    await expect
      .poll(async () => (await reviews(pull.number)).some((review) => review.login.toLowerCase() === reviewer.toLowerCase() && review.state === 'APPROVED'), { timeout: 30_000 })
      .toBe(true);
  } finally {
    await test.info().attach('github-tweaks log', { body: lines.join('\n'), contentType: 'text/plain' });
    console.log(lines.join('\n'));
    await cleanUp(pull);
  }
});

test('Approve and merge works on a pull request opened from notifications', async ({ page }) => {
  const reviewer = loadCredentials().username;
  const pull = await createFixturePull('notify-merge');
  const lines = record(page);
  try {
    await requestReview(pull.number, reviewer);
    await installUserscript(page, { confirmMerge: true });
    await openFromNotifications(page, pull);
    const button = page.locator('.ght-bar [data-ght-action="approve-merge"]');
    await expect(button).toBeEnabled();
    await waitForQuiet(page);
    page.once('dialog', (dialog) => void dialog.accept());
    await button.click();
    await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
  } finally {
    await test.info().attach('github-tweaks log', { body: lines.join('\n'), contentType: 'text/plain' });
    console.log(lines.join('\n'));
    await cleanUp(pull);
  }
});
