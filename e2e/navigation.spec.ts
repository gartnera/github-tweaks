import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { hasReviewerSession, loadCredentials } from './env.ts';
import type { FixturePull } from './github.ts';
import { cleanUp, createFixturePull, pullState, reviews } from './github.ts';
import { installUserscript, instantClick, waitForQuiet } from './userscript.ts';

/**
 * Reaching a pull request page by a navigation inside GitHub's app rather than a page load: the userscript runs once on
 * the pull request's Commits tab and has to follow the page to its Conversation (Overview) tab. (Not from the
 * repository's pull request list: GitHub serves it from a search index, which lists a just-opened pull request late.)
 */
test.skip(!hasReviewerSession(), 'no reviewer session: run pnpm e2e:login first');
test.skip(({ signedIn }) => !signedIn, 'reviewer projects only');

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

/** From the pull request's Commits tab to its Conversation tab, by clicking the tab: must not load a new document. */
async function openFromAnotherPage(page: Page, pull: FixturePull): Promise<void> {
  await page.goto('https://github.com' + pull.path + '/commits');
  await waitForQuiet(page);
  await page.evaluate(() => {
    (window as unknown as { __ghtDocument: boolean }).__ghtDocument = true;
  });
  await page.locator('nav a[href="' + pull.path + '"]').first().click();
  await page.waitForURL((url) => url.pathname === pull.path);
  const same = await page.evaluate(() => (window as unknown as { __ghtDocument?: boolean }).__ghtDocument === true);
  expect(same, 'the pull request opened with a page load, not a navigation inside GitHub app').toBe(true);
}

test('Approve works on a pull request reached without a page load', async ({ page }) => {
  const reviewer = loadCredentials().username;
  const pull = await createFixturePull('nav');
  const lines = record(page);
  try {
    await installUserscript(page);
    await openFromAnotherPage(page, pull);
    const button = page.locator('.ght-review [data-ght-action="approve"]');
    await expect(button).toBeVisible();
    await waitForQuiet(page);
    await instantClick(page, button);
    await expect
      .poll(async () => (await reviews(pull.number)).some((review) => review.login.toLowerCase() === reviewer.toLowerCase() && review.state === 'APPROVED'), { timeout: 30_000 })
      .toBe(true);
  } finally {
    await test.info().attach('github-tweaks log', { body: lines.join('\n'), contentType: 'text/plain' });
    await cleanUp(pull);
  }
});

test('Approve and merge works on a pull request reached without a page load', async ({ page }) => {
  const pull = await createFixturePull('nav-merge');
  const lines = record(page);
  try {
    await installUserscript(page);
    await openFromAnotherPage(page, pull);
    const button = page.locator('.ght-review [data-ght-action="merge"]');
    await expect(button).toBeVisible();
    await waitForQuiet(page);
    await instantClick(page, button);
    await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
  } finally {
    await test.info().attach('github-tweaks log', { body: lines.join('\n'), contentType: 'text/plain' });
    await cleanUp(pull);
  }
});
