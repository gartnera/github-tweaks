/**
 * Records the README's GIFs and screenshot (docs/media) on real github.com, headless. Opens a demo pull request in the
 * testing repository as the author (a small rate limiter with tests, docs, a lockfile, tool and agent config), views it as
 * the reviewer with the script injected (e2e/userscript.ts) in GitHub's new PR UI, and records each clip from
 * Chromium's screencast at 2x, with a drawn cursor (headless has none) and a ⌘ badge while the key is held. ffmpeg crops
 * the frames and makes the GIFs. The review clip approves the demo pull request and the merge clip approves and merges a
 * second one; both are then closed and their branches deleted.
 *
 *   pnpm media [--only split,tree,...] [--encode-only]
 *
 * --encode-only remakes the GIFs from the frames of the last capture (.e2e/media), without github.com.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { chromium } from '@playwright/test';
import type { Settings } from '../src/core/settings.ts';
import { REVIEWER_STATE, ROOT, TEST_REPO, WORK, ensureDir, hasReviewerSession } from './env.ts';
import type { FixturePull } from './github.ts';
import { cleanUp, ensureBase, gh, pullState } from './github.ts';
import { readPrUi, setPrUi } from './previews.ts';
import { userscriptSource, waitForQuiet } from './inject.ts';

const OUT = join(ROOT, 'docs', 'media');
const FRAMES = join(WORK, 'media');
const VIEWPORT = { width: 1280, height: 820 };
const SCALE = 2;

const logFile = join(ensureDir(FRAMES), 'media.log');
const log = (message: string): void => {
  const line = new Date().toISOString() + ' ' + message;
  console.log(line);
  appendFileSync(logFile, line + '\n');
};

const arg = (name: string): string | null => {
  const at = process.argv.indexOf(name);
  return at > 0 ? (process.argv[at + 1] ?? null) : null;
};
const ONLY = arg('--only')?.split(',') ?? null;
const ENCODE_ONLY = process.argv.includes('--encode-only');
const wanted = (clip: string): boolean => ONLY === null || ONLY.includes(clip);

// ---------------------------------------------------------------------------------------------------------------
// The demo pull requests

type Pull = FixturePull;

const LIMITER = `export interface LimiterOptions {
  /** Tokens added per second. */
  readonly rate: number;
  /** Most tokens the bucket holds: the largest burst allowed. */
  readonly burst: number;
  readonly now?: () => number;
}

/** A token bucket: take() spends a token if one is left; tokens refill at rate per second, up to burst. */
export class RateLimiter {
  private tokens: number;
  private last: number;
  private readonly now: () => number;

  constructor(private readonly options: LimiterOptions) {
    if (options.rate <= 0) throw new RangeError('rate must be positive');
    if (options.burst < 1) throw new RangeError('burst must be at least 1');
    this.now = options.now ?? Date.now;
    this.tokens = options.burst;
    this.last = this.now();
  }

  take(cost = 1): boolean {
    this.refill();
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }

  /** Milliseconds until cost tokens are available. */
  waitTime(cost = 1): number {
    this.refill();
    const missing = cost - this.tokens;
    return missing <= 0 ? 0 : Math.ceil((missing / this.options.rate) * 1000);
  }

  private refill(): void {
    const now = this.now();
    this.tokens = Math.min(this.options.burst, this.tokens + ((now - this.last) / 1000) * this.options.rate);
    this.last = now;
  }
}
`;

const MIDDLEWARE = `import { RateLimiter, type LimiterOptions } from './limiter';

export type Handler = (request: Request) => Promise<Response>;

/** Answers 429, with Retry-After, once a client has used up its burst. */
export function rateLimit(handler: Handler, options: LimiterOptions = { rate: 5, burst: 20 }): Handler {
  const limiters = new Map<string, RateLimiter>();
  return async (request) => {
    const client = request.headers.get('x-forwarded-for') ?? 'local';
    let limiter = limiters.get(client);
    if (limiter === undefined) {
      limiter = new RateLimiter(options);
      limiters.set(client, limiter);
    }
    if (!limiter.take()) {
      const seconds = Math.ceil(limiter.waitTime() / 1000);
      return new Response('Too many requests', { status: 429, headers: { 'Retry-After': String(seconds) } });
    }
    return handler(request);
  };
}
`;

const LIMITER_TEST = `import { describe, expect, it } from 'vitest';
import { RateLimiter } from './limiter';

describe('RateLimiter', () => {
  it('allows a burst, then refuses', () => {
    const limiter = new RateLimiter({ rate: 1, burst: 3, now: () => 0 });
    expect([limiter.take(), limiter.take(), limiter.take(), limiter.take()]).toEqual([true, true, true, false]);
  });

  it('refills at its rate', () => {
    let now = 0;
    const limiter = new RateLimiter({ rate: 2, burst: 1, now: () => now });
    expect(limiter.take()).toBe(true);
    expect(limiter.waitTime()).toBe(500);
    now = 500;
    expect(limiter.take()).toBe(true);
  });

  it('rejects a rate of zero', () => {
    expect(() => new RateLimiter({ rate: 0, burst: 1 })).toThrow(RangeError);
  });
});
`;

const MIDDLEWARE_TEST = `import { expect, it } from 'vitest';
import { rateLimit } from './middleware';

it('answers 429 with Retry-After past the burst', async () => {
  const handler = rateLimit(async () => new Response('ok'), { rate: 1, burst: 1 });
  const request = new Request('http://localhost/');
  expect((await handler(request)).status).toBe(200);
  const refused = await handler(request);
  expect(refused.status).toBe(429);
  expect(Object.fromEntries(refused.headers)).toMatchSnapshot();
});
`;

const SNAPSHOT = `// Vitest Snapshot v1, https://vitest.dev/guide/snapshot.html

exports[\`answers 429 with Retry-After past the burst 1\`] = \`
{
  "content-type": "text/plain;charset=UTF-8",
  "retry-after": "1",
}
\`;
`;

const E2E = `import { expect, test } from '@playwright/test';

test('a client past its burst is told when to retry', async ({ request }) => {
  const answers = await Promise.all(Array.from({ length: 25 }, () => request.get('/api/health')));
  const refused = answers.filter((answer) => answer.status() === 429);
  expect(refused.length).toBeGreaterThan(0);
  expect(Number(refused[0]?.headers()['retry-after'])).toBeGreaterThan(0);
});
`;

const DOCS = `# Rate limits

Every client may send 20 requests at once and 5 a second after that. Past that, the API answers
429 Too Many Requests with a Retry-After header giving the seconds to wait.

Clients are told apart by X-Forwarded-For. Change the limits with the options of rateLimit().
`;

const LOCKFILE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    devDependencies:
      vitest:
        specifier: ^3.2.4
        version: 3.2.4
`;

const BIOME = `{
  "$schema": "https://biomejs.dev/schemas/2.0.0/schema.json",
  "formatter": { "indentStyle": "space", "lineWidth": 120 },
  "linter": { "rules": { "recommended": true } }
}
`;

const AGENTS = `# Agent notes

- The rate limiter lives in src/limiter.ts; the HTTP middleware in src/middleware.ts.
- Run pnpm test before committing.
`;

const BACKOFF = `const MAX_DELAY_MS = 30_000;

/** Exponential backoff with full jitter, capped at 30 seconds. */
export function backoff(attempt: number, base = 250): number {
  const ceiling = Math.min(MAX_DELAY_MS, base * 2 ** attempt);
  return Math.round(Math.random() * ceiling);
}
`;

const BACKOFF_TEST = `import { expect, it } from 'vitest';
import { backoff } from './backoff';

it('never waits longer than 30 seconds', () => {
  for (let attempt = 0; attempt < 40; attempt += 1) expect(backoff(attempt)).toBeLessThanOrEqual(30_000);
});
`;

function stamp(): string {
  return new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
}

async function openPull(title: string, branch: string, files: Record<string, string>, body: string): Promise<Pull> {
  const base = await ensureBase();
  const baseTree = ((await gh('GET', 'repos/' + TEST_REPO + '/git/commits/' + base)) as { tree: { sha: string } }).tree.sha;
  const tree = ((await gh('POST', 'repos/' + TEST_REPO + '/git/trees', { base_tree: baseTree, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })) as { sha: string }).sha;
  const commit = ((await gh('POST', 'repos/' + TEST_REPO + '/git/commits', { message: title, tree, parents: [base] })) as { sha: string }).sha;
  await gh('POST', 'repos/' + TEST_REPO + '/git/refs', { ref: 'refs/heads/' + branch, sha: commit });
  const number = ((await gh('POST', 'repos/' + TEST_REPO + '/pulls', { title, head: branch, base: 'main', body })) as { number: number }).number;
  log('opened #' + String(number) + ' ' + title);
  return { number, path: '/' + TEST_REPO + '/pull/' + String(number), branch, headSha: commit, files: [] };
}

const BODY = 'Made by github-tweaks (e2e/media.ts) for the README. Safe to close.';

/** The open demo pull request a stopped run left behind, else a new one. */
async function demoPull(): Promise<Pull> {
  const open = (await gh('GET', 'repos/' + TEST_REPO + '/pulls?state=open&per_page=100')) as Array<{ number: number; head: { ref: string; sha: string } }>;
  const found = open.find((pull) => pull.head.ref.startsWith('demo/rate-limiter-'));
  if (found !== undefined) {
    log('reusing #' + String(found.number));
    return { number: found.number, path: '/' + TEST_REPO + '/pull/' + String(found.number), branch: found.head.ref, headSha: found.head.sha, files: [] };
  }
  return openPull(
    'Add a token-bucket rate limiter',
    'demo/rate-limiter-' + stamp(),
    {
      'src/limiter.ts': LIMITER,
      'src/middleware.ts': MIDDLEWARE,
      'docs/rate-limits.md': DOCS,
      'pnpm-lock.yaml': LOCKFILE,
      'biome.json': BIOME,
      'CLAUDE.md': AGENTS,
      'src/limiter.test.ts': LIMITER_TEST,
      'src/middleware.test.ts': MIDDLEWARE_TEST,
      'src/__snapshots__/middleware.test.ts.snap': SNAPSHOT,
      'e2e/rate-limit.spec.ts': E2E,
    },
    BODY,
  );
}

function mergePull(): Promise<Pull> {
  const id = stamp();
  // Merged into main: under fixtures/, like the e2e fixtures, so it never conflicts with the next one.
  return openPull('Cap retry backoff at 30 seconds', 'demo/backoff-' + id, { ['fixtures/demo-' + id + '/src/backoff.ts']: BACKOFF, ['fixtures/demo-' + id + '/src/backoff.test.ts']: BACKOFF_TEST }, BODY);
}

// ---------------------------------------------------------------------------------------------------------------
// The browser: a drawn cursor, and a recorder of the page's screencast

/** A cursor that follows the mouse (with a ring on each press) and a ⌘ badge while Meta or Control is down. */
const CURSOR = String.raw`(() => {
  if (window.top !== window) return;
  const install = () => {
    const root = document.createElement('div');
    root.setAttribute('data-ght-ui', '');
    root.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;transform:translate(-200px,-200px);';
    root.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" style="position:absolute;left:-4px;top:-2px;filter:drop-shadow(0 1px 1px rgba(0,0,0,.35))"><path d="M4 2 L4 19.5 L8.6 15.2 L11.7 22 L14.6 20.7 L11.5 14 L18 14 Z" fill="#1f2328" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>' +
      '<div id="ght-media-key" style="display:none;position:absolute;left:-40px;top:2px;padding:1px 7px;border-radius:6px;background:#1f2328;color:#fff;font:600 13px/20px -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.3)">⌘</div>';
    document.documentElement.append(root);
    const key = root.querySelector('#ght-media-key');
    addEventListener('mousemove', (e) => { root.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
    addEventListener('mousedown', (e) => {
      const ring = document.createElement('div');
      ring.setAttribute('data-ght-ui', '');
      ring.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;background:rgba(9,105,218,.35);left:' + e.clientX + 'px;top:' + e.clientY + 'px;transition:transform .35s ease-out,opacity .35s ease-out;';
      document.documentElement.append(ring);
      requestAnimationFrame(() => { ring.style.transform = 'scale(1.6)'; ring.style.opacity = '0'; });
      setTimeout(() => ring.remove(), 450);
    }, true);
    const held = (e) => { key.style.display = e.metaKey || e.ctrlKey ? 'block' : 'none'; };
    addEventListener('keydown', held, true);
    addEventListener('keyup', held, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true }); else install();
})();`;

interface Frame {
  readonly file: string;
  readonly at: number;
}

/** Chromium's screencast of one page: a frame each time the page paints something new, with its time. */
class Recorder {
  private frames: Frame[] = [];
  private running = false;
  private readonly page: Page;
  private readonly dir: string;
  constructor(page: Page, dir: string) {
    this.page = page;
    this.dir = dir;
  }

  async start(): Promise<void> {
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    const cdp = await this.page.context().newCDPSession(this.page);
    cdp.on('Page.screencastFrame', (frame) => {
      if (this.running) {
        const file = join(this.dir, 'f' + String(this.frames.length).padStart(5, '0') + '.jpg');
        writeFileSync(file, Buffer.from(frame.data, 'base64'));
        this.frames.push({ file, at: frame.metadata.timestamp ?? Date.now() / 1000 });
      }
      void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined);
    });
    this.running = true;
    const size = this.page.viewportSize() ?? VIEWPORT;
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1, maxWidth: size.width * SCALE, maxHeight: size.height * SCALE });
    this.stopCdp = async () => {
      this.running = false;
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      await cdp.detach().catch(() => undefined);
    };
    // A first frame now, whatever the page does next.
    await nudge(this.page);
  }

  private stopCdp: () => Promise<void> = async () => undefined;

  async stop(): Promise<readonly Frame[]> {
    await this.page.waitForTimeout(150);
    await this.stopCdp();
    return this.frames;
  }
}

/** The mouse, moved and clicked as a person would, so the drawn cursor glides. */
class Hand {
  x = VIEWPORT.width / 2;
  y = VIEWPORT.height / 2;
  private readonly page: Page;
  constructor(page: Page) {
    this.page = page;
  }

  async to(target: Locator | { x: number; y: number }, ms = 550): Promise<void> {
    const centre = async (locator: Locator): Promise<{ x: number; y: number }> => {
      const box = await locator.boundingBox({ timeout: 15_000 });
      if (box === null) throw new Error('nothing to move to: ' + String(locator));
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    await this.glide('boundingBox' in target ? await centre(target) : target, ms);
    // GitHub's sticky headers can move the target on the way: aim again.
    if ('boundingBox' in target) {
      const again = await centre(target);
      if (Math.hypot(again.x - this.x, again.y - this.y) > 2) await this.glide(again, 150);
    }
  }

  private async glide(point: { x: number; y: number }, ms: number): Promise<void> {
    const from = { x: this.x, y: this.y };
    const steps = Math.max(6, Math.round(ms / 16));
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const ease = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      await this.page.mouse.move(from.x + (point.x - from.x) * ease, from.y + (point.y - from.y) * ease);
      await this.page.waitForTimeout(16);
    }
    this.x = point.x;
    this.y = point.y;
  }

  async click(target?: Locator): Promise<void> {
    if (target !== undefined) await this.to(target);
    await this.page.mouse.down();
    await this.page.waitForTimeout(90);
    await this.page.mouse.up();
  }

  /** Puts the drawn cursor back after a page load. */
  async restore(): Promise<void> {
    await this.page.mouse.move(this.x + 1, this.y);
    await this.page.mouse.move(this.x, this.y);
  }

  /** Scrolls until `target`'s top stands at `y` in the viewport (GitHub can grow the page while it scrolls). */
  async scrollTo(target: Locator, y: number, ms = 900): Promise<void> {
    for (let pass = 0; pass < 4; pass += 1) {
      const box = await target.boundingBox({ timeout: 15_000 });
      if (box === null) throw new Error('nothing to scroll to: ' + String(target));
      const dy = box.y - y;
      if (Math.abs(dy) < 8) return;
      await this.scrollBy(dy, pass === 0 ? ms : 250);
      await this.page.waitForTimeout(250);
    }
  }

  async scrollBy(dy: number, ms = 900): Promise<void> {
    const steps = Math.max(10, Math.round(ms / 20));
    let done = 0;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const target = dy * (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
      await this.page.mouse.wheel(0, target - done);
      done = target;
      await this.page.waitForTimeout(20);
    }
  }
}

async function nudge(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the encoder needs: the frames, and the part of the viewport to keep (CSS pixels). */
interface Clip {
  readonly frames: readonly Frame[];
  readonly crop: Box;
  /** Width of the GIF, in pixels. */
  readonly width: number;
}

function union(boxes: ReadonlyArray<Box | null>, pad: number): Box {
  const real = boxes.filter((box): box is Box => box !== null);
  const x = Math.max(0, Math.min(...real.map((b) => b.x)) - pad);
  const y = Math.max(0, Math.min(...real.map((b) => b.y)) - pad);
  const right = Math.min(VIEWPORT.width, Math.max(...real.map((b) => b.x + b.width)) + pad);
  const bottom = Math.min(VIEWPORT.height, Math.max(...real.map((b) => b.y + b.height)) + pad);
  return { x, y, width: right - x, height: bottom - y };
}

const FULL: Box = { x: 0, y: 0, ...VIEWPORT };

async function newPage(browser: Browser, settings: Partial<Settings> = {}): Promise<{ context: BrowserContext; page: Page; hand: Hand }> {
  const context = await browser.newContext({ storageState: REVIEWER_STATE, viewport: VIEWPORT, deviceScaleFactor: SCALE, colorScheme: 'light', reducedMotion: 'no-preference' });
  await context.addInitScript({ content: userscriptSource(settings) });
  await context.addInitScript({ content: CURSOR });
  const page = await context.newPage();
  return { context, page, hand: new Hand(page) };
}

async function ready(page: Page, url: string, selector: string): Promise<void> {
  await page.goto(url);
  await page.locator(selector).first().waitFor({ timeout: 30_000 });
  await waitForQuiet(page, 1200);
  await page.waitForTimeout(500);
}

const segment = (page: Page, action: string): Locator => page.locator('.ght-review [data-ght-action="' + action + '"]');

// ---------------------------------------------------------------------------------------------------------------
// The clips

type Capture = (browser: Browser, pull: Pull) => Promise<Clip>;

/** Files changed: the test files after the code, hidden, then shown again. */
const split: Capture = async (browser, pull) => {
  const { context, page, hand } = await newPage(browser);
  try {
    await ready(page, 'https://github.com' + pull.path + '/files', '.ght-tests-row');
    // The last code file above, the test files below: scrolling there would make most of the GIF's size.
    const row = page.locator('.ght-tests-row');
    await hand.to({ x: 820, y: 520 }, 1);
    await hand.scrollTo(row, 430, 300);
    await page.waitForTimeout(800);
    const recorder = new Recorder(page, join(FRAMES, 'split'));
    await recorder.start();
    await page.waitForTimeout(900);
    await hand.click(row.getByRole('button', { name: /^Hide / }));
    await page.waitForTimeout(1600);
    await hand.click(row.getByRole('button', { name: /^Show / }));
    await page.waitForTimeout(1800);
    return { frames: await recorder.stop(), crop: FULL, width: PAGE_WIDTH };
  } finally {
    await context.close();
  }
};

/** The file tree's test section: with the tests hidden, a test file opened from it. */
const tree: Capture = async (browser, pull) => {
  const { context, page, hand } = await newPage(browser);
  try {
    await ready(page, 'https://github.com' + pull.path + '/files', '.ght-tree-tests');
    await page.locator('.ght-tests-row').getByRole('button', { name: /^Hide / }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
    const recorder = new Recorder(page, join(FRAMES, 'tree'));
    await hand.to({ x: 700, y: 450 }, 1);
    await recorder.start();
    await page.waitForTimeout(800);
    const section = page.locator('.ght-tree-tests');
    const file = section.locator('[data-path$="rate-limit.spec.ts"]').first();
    await hand.click(file);
    await page.waitForTimeout(2200);
    return { frames: await recorder.stop(), crop: FULL, width: PAGE_WIDTH };
  } finally {
    await context.close();
  }
};

/** The header's counts: GitHub's hidden, ours after the review group, the hover's breakdown. */
const counts: Capture = async (browser, pull) => {
  const { context, page, hand } = await newPage(browser);
  try {
    await ready(page, 'https://github.com' + pull.path, '.ght-review .ght-tests-count');
    const recorder = new Recorder(page, join(FRAMES, 'counts'));
    const chip = page.locator('.ght-review .ght-tests-count').first();
    const chipBox = await chip.boundingBox();
    if (chipBox === null) throw new Error('no counts chip');
    await hand.to({ x: chipBox.x - 120, y: chipBox.y + 90 }, 1);
    await recorder.start();
    await page.waitForTimeout(800);
    await hand.to(chip, 700);
    await page.locator('#ght-counts-tip').waitFor();
    await page.waitForTimeout(2600);
    const crop = union([await page.locator('.ght-review').boundingBox(), await page.locator('#ght-counts-tip').boundingBox(), await page.locator('[data-telemetry-action="pull_requests.merge.view_status"]').first().boundingBox().catch(() => null)], 28);
    await hand.to({ x: chipBox.x - 120, y: chipBox.y + 90 }, 500);
    await page.waitForTimeout(700);
    return { frames: await recorder.stop(), crop: widen(crop, 760), width: 760 * 1.25 };
  } finally {
    await context.close();
  }
};

/** The review group: each button's tip, then ✓'s box approving with a comment. */
const review: Capture = async (browser, pull) => {
  const { context, page, hand } = await newPage(browser);
  try {
    await ready(page, 'https://github.com' + pull.path, '.ght-review');
    const recorder = new Recorder(page, join(FRAMES, 'review'));
    const group = await page.locator('.ght-review').boundingBox();
    if (group === null) throw new Error('no review group');
    await hand.to({ x: group.x - 80, y: group.y + 120 }, 1);
    await recorder.start();
    await page.waitForTimeout(700);
    for (const action of ['approve', 'request-changes', 'comment']) {
      const button = segment(page, action);
      if ((await button.count()) === 0) continue;
      await hand.to(button, 420);
      await page.waitForTimeout(750);
    }
    await hand.click(segment(page, 'approve'));
    const panel = page.locator('.ght-panel');
    await panel.waitFor();
    await page.waitForTimeout(400);
    await panel.locator('textarea').focus();
    await page.keyboard.type('Looks good, nice tests.', { delay: 55 });
    await page.waitForTimeout(500);
    const crop = union([group, await panel.boundingBox()], 28);
    await hand.click(panel.getByRole('button', { name: 'Approve' }));
    await panel.waitFor({ state: 'hidden', timeout: 30_000 }).catch(() => undefined);
    await page.waitForTimeout(4000);
    log('after approving, counts chip: ' + String(await page.locator('.ght-review .ght-tests-count').count()));
    await hand.restore();
    await page.waitForTimeout(600);
    return { frames: await recorder.stop(), crop: widen(crop, 760), width: 760 * 1.25 };
  } finally {
    await context.close();
  }
};

/** 🚀: dead on a plain hover, live with ⌘ held; one click approves and merges. */
const merge: Capture = async (browser) => {
  const pull = await mergePull();
  const { context, page, hand } = await newPage(browser);
  try {
    await ready(page, 'https://github.com' + pull.path, '.ght-review [data-ght-action="merge"]');
    const recorder = new Recorder(page, join(FRAMES, 'merge'));
    const rocket = segment(page, 'merge');
    const box = await rocket.boundingBox();
    if (box === null) throw new Error('no rocket');
    await hand.to({ x: box.x - 160, y: box.y + 110 }, 1);
    await recorder.start();
    await page.waitForTimeout(700);
    await hand.to(rocket, 650);
    await page.waitForTimeout(1300);
    await page.keyboard.down('ControlOrMeta');
    await page.waitForTimeout(1300);
    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(90);
    await page.mouse.up({ button: 'left' });
    await page.waitForTimeout(250);
    await page.keyboard.up('ControlOrMeta');
    const deadline = Date.now() + 90_000;
    while (!(await pullState(pull.number)).merged) {
      if (Date.now() > deadline) throw new Error('#' + String(pull.number) + ' was not merged');
      await page.waitForTimeout(1000);
    }
    log('#' + String(pull.number) + ' merged');
    // GitHub shows the merge on its own; give it time, and the cursor back after a reload.
    await page.getByText(/^Merged$/).first().waitFor({ timeout: 30_000 }).catch(() => log('no Merged badge seen'));
    await hand.restore();
    await page.waitForTimeout(2500);
    const title = await page.locator('h1').first().boundingBox();
    const top = Math.max(0, (title?.y ?? 150) - 70);
    return { frames: await recorder.stop(), crop: { x: 0, y: top, width: VIEWPORT.width, height: 230 }, width: PAGE_WIDTH };
  } finally {
    await context.close();
    await cleanUp(pull).catch((error: unknown) => log('clean-up of #' + String(pull.number) + ' failed: ' + String(error)));
  }
};

const ALL_CATEGORIES: Settings['categories'] = ['tests', 'generated', 'agents', 'docs', 'tooling', 'vendored', 'stories'];

/** Several categories hidden: the row and the tree section, and the hover's rows. */
const categories: Capture = async (browser, pull) => {
  const { context, page, hand } = await newPage(browser, { categories: ALL_CATEGORIES });
  try {
    await ready(page, 'https://github.com' + pull.path + '/files', '.ght-tests-row');
    await hand.to({ x: 820, y: 520 }, 1);
    await hand.scrollTo(page.locator('.ght-tests-row'), 430, 300);
    await page.waitForTimeout(800);
    const recorder = new Recorder(page, join(FRAMES, 'categories'));
    await recorder.start();
    await page.waitForTimeout(1200);
    await hand.to(page.locator('.ght-review .ght-tests-count').first(), 800);
    await page.locator('#ght-counts-tip').waitFor();
    await page.waitForTimeout(3000);
    await hand.to({ x: 820, y: 520 }, 600);
    await page.waitForTimeout(1200);
    return { frames: await recorder.stop(), crop: FULL, width: PAGE_WIDTH };
  } finally {
    await context.close();
  }
};

/** The settings dialog, as a still. */
async function settingsShot(browser: Browser, pull: Pull): Promise<void> {
  const { context, page } = await newPage(browser);
  try {
    await page.setViewportSize({ width: VIEWPORT.width, height: 1100 });
    await ready(page, 'https://github.com' + pull.path + '/files', '.ght-tests-row');
    await page.evaluate(() => (window as unknown as { __ghtMenu: Record<string, () => void> }).__ghtMenu['Settings']?.());
    const dialog = page.locator('.ght-settings').first();
    await dialog.waitFor();
    // No focus ring on the first switch.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.waitForTimeout(500);
    await dialog.screenshot({ path: join(OUT, 'settings.png') });
    log('wrote docs/media/settings.png');
  } finally {
    await context.close();
  }
}

/** Keeps the crop at least `width` wide (CSS pixels), around its middle, inside the viewport. */
function widen(box: Box, width: number): Box {
  if (box.width >= width) return box;
  const x = Math.min(Math.max(0, box.x + box.width / 2 - width / 2), VIEWPORT.width - width);
  return { ...box, x, width };
}

// ---------------------------------------------------------------------------------------------------------------
// Encoding

/** Longest a single frame is held: waits on the network are cut short. */
const MAX_HOLD = 1.6;
const TAIL = 1.2;
const FPS = Number(process.env.GHT_MEDIA_FPS ?? 12);
const COLORS = Number(process.env.GHT_MEDIA_COLORS ?? 128);
/** GIF width for clips of the whole viewport. */
const PAGE_WIDTH = Number(process.env.GHT_MEDIA_WIDTH ?? 960);

function encode(name: string, clip: Clip): void {
  const dir = join(FRAMES, name);
  if (clip.frames.length === 0) throw new Error(name + ': no frames');
  const lines: string[] = [];
  clip.frames.forEach((frame, i) => {
    const next = clip.frames[i + 1];
    const hold = next === undefined ? TAIL : Math.min(MAX_HOLD, Math.max(0.001, next.at - frame.at));
    lines.push("file '" + frame.file + "'", 'duration ' + hold.toFixed(3));
  });
  lines.push("file '" + clip.frames[clip.frames.length - 1]!.file + "'");
  const list = join(dir, 'frames.txt');
  writeFileSync(list, lines.join('\n') + '\n');
  const c = clip.crop;
  const crop = [c.width, c.height, c.x, c.y].map((n) => String(Math.round(n * SCALE))).join(':');
  const width = Math.round(clip.width / 2) * 2;
  // GitHub's flat colours need few: no dithering, which would flicker from frame to frame and swell the file.
  const filter = 'crop=' + crop + ',fps=' + String(FPS) + ',scale=' + String(width) + ':-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=' + String(COLORS) + ':stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle';
  const out = join(OUT, name + '.gif');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', filter, '-loop', '0', out]);
  const size = readFileSync(out).length;
  log('wrote docs/media/' + name + '.gif (' + String(Math.round(size / 1024)) + ' KiB, ' + String(clip.frames.length) + ' frames)');
}

// ---------------------------------------------------------------------------------------------------------------

const CLIPS: Record<string, Capture> = { split, tree, categories, counts, review, merge };

ensureDir(OUT);
if (ENCODE_ONLY) {
  for (const name of Object.keys(CLIPS).filter(wanted)) {
    const saved = join(FRAMES, name, 'clip.json');
    if (!existsSync(saved)) continue;
    const clip = JSON.parse(readFileSync(saved, 'utf8')) as Clip;
    encode(name, clip.crop === FULL || (clip.crop.width === FULL.width && clip.crop.height === FULL.height) ? { ...clip, width: PAGE_WIDTH } : clip);
  }
  process.exit(0);
}

if (!hasReviewerSession()) throw new Error('no reviewer session: run pnpm e2e:login');
// Headless screencast frames are in CSS pixels unless the browser itself renders at 2x.
const browser = await chromium.launch({ args: ['--force-device-scale-factor=' + String(SCALE)] });
let pull: Pull | null = null;
try {
  {
    const context = await browser.newContext({ storageState: REVIEWER_STATE });
    const previews = await readPrUi(context);
    if (Object.values(previews).some((on) => !on)) {
      log('switching the reviewer to the new PR UI');
      await setPrUi(context, 'new');
    }
    await context.close();
  }
  pull = await demoPull();
  // The review clip approves the demo pull request: it goes last.
  for (const name of Object.keys(CLIPS).filter(wanted)) {
    log('capturing ' + name);
    const clip = await CLIPS[name]!(browser, pull);
    writeFileSync(join(FRAMES, name, 'clip.json'), JSON.stringify(clip));
    encode(name, clip);
  }
  if (wanted('settings')) await settingsShot(browser, pull);
} finally {
  await browser.close();
  if (pull !== null) {
    const state = await pullState(pull.number).catch(() => null);
    if (state?.merged !== true) await cleanUp(pull).catch((error: unknown) => log('clean-up failed: ' + String(error)));
    log('closed #' + String(pull.number));
  }
}
