import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { hasReviewerSession } from './env.ts';
import type { FixturePull } from './github.ts';
import { AUTO_MERGE_BASE, QUEUE_BASE, QUEUE_HELD_BASE, authorLogin, autoMergeMethod, cleanUp, createFixturePull, enableAutoMergeAsAuthor, ensureAutoMergeBase, ensureQueueBases, markReadyAsAuthor, mergeGroupHeads, pullState, queueState, reviews, setHoldCheck } from './github.ts';
import { installUserscript, instantClick, waitForQuiet } from './userscript.ts';

/**
 * Signed in as the reviewer account (pnpm e2e:login), on fresh pull requests the gh CLI's account opens, since GitHub
 * refuses an author's own approval. Merging needs the reviewer to have write access to the testing repository.
 */
test.skip(!hasReviewerSession(), 'no reviewer session: run pnpm e2e:login first');
test.skip(({ signedIn }) => !signedIn, 'reviewer projects only');

let author: string;
test.beforeAll(async () => {
  author = await authorLogin();
});

async function openAsReviewer(page: Page, pull: FixturePull): Promise<string> {
  await page.goto('https://github.com' + pull.path);
  const viewer = await page.evaluate(() => document.querySelector('meta[name="user-login"]')?.getAttribute('content') ?? '');
  expect(viewer, 'the reviewer session has expired: run pnpm e2e:login').not.toBe('');
  expect(viewer.toLowerCase(), 'the reviewer must not be the gh CLI account that opens the fixtures').not.toBe(author.toLowerCase());
  return viewer;
}

const approvedBy = async (pull: FixturePull, viewer: string): Promise<boolean> =>
  (await reviews(pull.number)).some((review) => review.login.toLowerCase() === viewer.toLowerCase() && review.state === 'APPROVED' && review.commit === pull.headSha);

const segment = (page: Page, action: string) => page.locator('.ght-review [data-ght-action="' + action + '"]');

test('the review group stands in for GitHub review button', async ({ page }) => {
  const pull = await createFixturePull('group');
  try {
    await installUserscript(page);
    await openAsReviewer(page, pull);
    await expect(page.locator('.ght-review')).toBeVisible();
    for (const action of ['approve', 'request changes', 'comment', 'merge']) await expect(segment(page, action)).toBeVisible();
    // ✓ green, ✗ red: GitHub's own button styles must not mute them.
    const glyphColor = (action: string) => segment(page, action).locator('.ght-review__glyph:first-child svg').evaluate((svg) => getComputedStyle(svg).color);
    const muted = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.color = 'var(--fgColor-muted)';
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    const [check, cross] = [await glyphColor('approve'), await glyphColor('request changes')];
    expect(new Set([check, cross, muted]).size, 'glyph colours ' + check + ', ' + cross + ' (muted ' + muted + ')').toBe(3);
    // GitHub's own review button is hidden wherever it is.
    for (const github of await page.locator('[class*="ReviewMenuButton"], .js-reviews-toggle').all()) await expect(github).toBeHidden();

    // Stable: sampled every frame while the page scrolls and GitHub re-renders its headers, GitHub's button never shows
    // and the group is never missing.
    await waitForQuiet(page);
    const sampling = page.evaluate(
      () =>
        new Promise<{ frames: number; github: number; missing: number }>((resolve) => {
          const tally = { frames: 0, github: 0, missing: 0 };
          const end = performance.now() + 5000;
          const frame = (): void => {
            tally.frames += 1;
            if ([...document.querySelectorAll('[class*="ReviewMenuButton"], .js-reviews-toggle')].some((el) => el.getClientRects().length > 0)) tally.github += 1;
            if (document.querySelector('.ght-review')?.getClientRects().length !== 1) tally.missing += 1;
            if (performance.now() < end) requestAnimationFrame(frame);
            else resolve(tally);
          };
          requestAnimationFrame(frame);
        }),
    );
    for (let step = 0; step < 6; step += 1) {
      await page.mouse.wheel(0, step % 2 === 0 ? 1500 : -1500);
      await page.waitForTimeout(500);
    }
    const tally = await sampling;
    expect(tally.frames).toBeGreaterThan(30);
    expect({ github: tally.github, missing: tally.missing }, JSON.stringify(tally)).toEqual({ github: 0, missing: 0 });
  } finally {
    await cleanUp(pull);
  }
});

test('Approve opens a box whose Approve approves the head commit with the comment', async ({ page }) => {
  const pull = await createFixturePull('approve-box');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    await waitForQuiet(page);
    await segment(page, 'approve').click();
    const panel = page.locator('.ght-panel');
    await expect(panel).toBeVisible();
    await panel.locator('textarea').fill('Looks good (github-tweaks e2e)');
    await panel.getByRole('button', { name: 'Approve' }).click();
    await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('Cmd/Ctrl-click on Approve approves at once', async ({ page }) => {
  const pull = await createFixturePull('approve');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    await expect(segment(page, 'approve')).toBeVisible();
    await waitForQuiet(page);
    await page.evaluate(() => Object.assign(window, { ghtMarker: 1 }));
    await instantClick(page, segment(page, 'approve'));
    await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
    // No reload: the group reads GitHub's merge box again, GitHub shows the review itself.
    await expect(segment(page, 'approve')).toHaveAttribute('data-current', '', { timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { ghtMarker?: number }).ghtMarker), 'the page was reloaded').toBe(1);
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('the rocket does nothing on a plain click, and approves and merges with Cmd/Ctrl held', async ({ page }) => {
  const pull = await createFixturePull('merge');
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    const rocket = segment(page, 'merge');
    await expect(rocket).toHaveAttribute('aria-disabled', 'true');
    await waitForQuiet(page);
    // Disabled: a forced plain click sends nothing.
    await rocket.click({ force: true });
    await page.waitForTimeout(2000);
    expect(await reviews(pull.number)).toEqual([]);

    let asked = '';
    page.once('dialog', (dialog) => {
      asked = dialog.message();
      void dialog.accept();
    });
    await instantClick(page, rocket);
    await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
    expect(asked, 'asked for confirmation by default').toBe('');
    expect(await approvedBy(pull, viewer)).toBe(true);
  } finally {
    await cleanUp(pull);
  }
});

test('on a draft, the rocket marks it ready for review, approves and merges', async ({ page }) => {
  const pull = await createFixturePull('draft', 'main', true);
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    const rocket = segment(page, 'merge');
    await expect(rocket).toBeVisible();
    await waitForQuiet(page);
    await instantClick(page, rocket);
    await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
    expect(await approvedBy(pull, viewer)).toBe(true);
  } finally {
    await cleanUp(pull);
  }
});

test('a draft marked ready after the page loaded: the rocket approves and merges', async ({ page }) => {
  const pull = await createFixturePull('ready-later', 'main', true);
  try {
    await installUserscript(page);
    const viewer = await openAsReviewer(page, pull);
    const rocket = segment(page, 'merge');
    await expect(rocket).toBeVisible();
    await waitForQuiet(page);
    await markReadyAsAuthor(pull.number);
    await instantClick(page, rocket);
    await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
    expect(await approvedBy(pull, viewer)).toBe(true);
  } finally {
    await cleanUp(pull);
  }
});

test('with returnToPull, an approval from Files changed goes to the main page (in-app in the new UI)', async ({ page, prUi }) => {
  const pull = await createFixturePull('return');
  try {
    await installUserscript(page, { returnToPull: true });
    const viewer = await openAsReviewer(page, pull);
    await page.goto('https://github.com' + pull.path + (prUi === 'classic' ? '/files' : '/changes'));
    await expect(segment(page, 'approve')).toBeVisible();
    await waitForQuiet(page);
    await page.evaluate(() => Object.assign(window, { ghtMarker: 1 }));
    await instantClick(page, segment(page, 'approve'));
    await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
    await page.waitForURL((url) => url.pathname === pull.path, { timeout: 15_000 });
    // The new UI's tab link is an in-app navigation; the classic one loads the page (GitHub's choice, Dec 2026).
    if (prUi !== 'classic') expect(await page.evaluate(() => (window as unknown as { ghtMarker?: number }).ghtMarker), 'GitHub own link was not used').toBe(1);
  } finally {
    await cleanUp(pull);
  }
});

test('Approve and merge sends nothing when its optional confirmation is declined', async ({ page }) => {
  const pull = await createFixturePull('decline');
  try {
    await installUserscript(page, { confirmMerge: true });
    await openAsReviewer(page, pull);
    await expect(segment(page, 'merge')).toBeVisible();
    await waitForQuiet(page);
    page.once('dialog', (dialog) => void dialog.dismiss());
    await instantClick(page, segment(page, 'merge'));
    await page.waitForTimeout(3000);
    expect(await reviews(pull.number)).toEqual([]);
    expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
  } finally {
    await cleanUp(pull);
  }
});

test('the group and the rocket follow their switches', async ({ page }) => {
  const pull = await createFixturePull('switches');
  try {
    await installUserscript(page, { approveMerge: false });
    await openAsReviewer(page, pull);
    await expect(segment(page, 'approve')).toBeVisible();
    expect(await segment(page, 'merge').count()).toBe(0);

    const fresh = await page.context().newPage();
    await installUserscript(fresh, { approve: false });
    await fresh.goto('https://github.com' + pull.path);
    await fresh.waitForLoadState('load');
    await fresh.waitForTimeout(2000);
    expect(await fresh.locator('.ght-review, [data-ght-replaced]').count()).toBe(0);
    await fresh.close();
  } finally {
    await cleanUp(pull);
  }
});

test.describe('auto-merge', () => {
  test.beforeAll(async () => {
    await ensureAutoMergeBase();
  });

  /** A fixture against the auto-merge base, its required check held pending. */
  async function heldPull(label: string): Promise<FixturePull> {
    const pull = await createFixturePull(label, AUTO_MERGE_BASE);
    await setHoldCheck(pull.headSha, 'pending');
    return pull;
  }

  test('with a required check pending, the rocket approves and turns auto-merge on, which merges once it passes', async ({ page }) => {
    const pull = await heldPull('automerge-on');
    try {
      await installUserscript(page);
      const viewer = await openAsReviewer(page, pull);
      const rocket = segment(page, 'merge');
      await expect(rocket).toBeVisible();
      await expect(rocket).toHaveAttribute('data-tip', /Turns on auto-merge if GitHub will not merge yet/);
      await waitForQuiet(page);
      await instantClick(page, rocket);
      // On with GitHub's default method for the viewer.
      await expect.poll(() => autoMergeMethod(pull.number), { timeout: 60_000 }).not.toBeNull();
      expect(await approvedBy(pull, viewer)).toBe(true);
      expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
      await expect(page.locator('.ght-panel__error')).toHaveCount(0);
      await setHoldCheck(pull.headSha, 'success');
      await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
    } finally {
      await cleanUp(pull);
    }
  });

  test('with auto-merge already on, the rocket only approves and leaves the merge to GitHub', async ({ page }) => {
    const pull = await heldPull('automerge-already');
    try {
      await enableAutoMergeAsAuthor(pull.number);
      await installUserscript(page);
      const viewer = await openAsReviewer(page, pull);
      const rocket = segment(page, 'merge');
      await expect(rocket).toHaveAttribute('data-tip', /approve for auto-merge[\s\S]*Auto-merge is on/i);
      await waitForQuiet(page);
      await instantClick(page, rocket);
      await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
      // Reloaded once done, with no failure shown: then the rocket stands blocked, since the approval is all it could add.
      await page.waitForLoadState('load');
      await expect(rocket).toHaveAttribute('data-tip', /Auto-merge is already on/);
      expect(await pullState(pull.number)).toEqual({ state: 'open', merged: false });
      expect(await autoMergeMethod(pull.number)).toBe('squash');
      await setHoldCheck(pull.headSha, 'success');
      await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 60_000 }).toBe(true);
    } finally {
      await cleanUp(pull);
    }
  });
});

test.describe('merge queue', () => {
  test.beforeAll(async () => {
    await ensureQueueBases();
  });

  test('the rocket approves and adds the pull request to the merge queue, which merges it', async ({ page }) => {
    const pull = await createFixturePull('queue', QUEUE_BASE);
    try {
      await installUserscript(page);
      const viewer = await openAsReviewer(page, pull);
      const rocket = segment(page, 'merge');
      await expect(rocket).toHaveAttribute('data-tip', /approve and add to the merge queue/i);
      await waitForQuiet(page);
      await instantClick(page, rocket);
      await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
      await expect.poll(async () => (await pullState(pull.number)).merged, { timeout: 120_000 }).toBe(true);
      expect((await queueState(pull.number)).added, 'merged through the queue').toBeGreaterThan(0);
    } finally {
      await cleanUp(pull);
    }
  });

  test('with a required check pending, the rocket sets it to join the queue once ready', async ({ page }) => {
    test.setTimeout(240_000);
    const pull = await createFixturePull('queue-held', QUEUE_HELD_BASE);
    try {
      await setHoldCheck(pull.headSha, 'pending');
      await installUserscript(page);
      const viewer = await openAsReviewer(page, pull);
      const rocket = segment(page, 'merge');
      await expect(rocket).toHaveAttribute('data-tip', /approve and add to the merge queue/i);
      await waitForQuiet(page);
      await instantClick(page, rocket);
      await expect.poll(async () => (await queueState(pull.number)).autoMerge, { timeout: 60_000 }).toBe(true);
      await expect.poll(() => approvedBy(pull, viewer), { timeout: 30_000 }).toBe(true);
      expect((await queueState(pull.number)).inQueue).toBe(false);
      // Ready: it joins the queue, whose merge group waits on the same check, then merges.
      await setHoldCheck(pull.headSha, 'success');
      await expect.poll(async () => (await queueState(pull.number)).added, { timeout: 90_000 }).toBeGreaterThan(0);
      expect((await queueState(pull.number)).added).toBe(1);
      await expect
        .poll(
          async () => {
            for (const sha of await mergeGroupHeads(QUEUE_HELD_BASE)) await setHoldCheck(sha, 'success');
            return (await pullState(pull.number)).merged;
          },
          { timeout: 120_000, intervals: [5_000] },
        )
        .toBe(true);
    } finally {
      await cleanUp(pull);
    }
  });
});
