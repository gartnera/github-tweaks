import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import type { PageSignature } from '../src/testing/signature.ts';
import type { PageId, Variant } from '../test/fixtures/matrix.ts';
import { PROJECT_VARIANT, isDiffPage, pagePath } from '../test/fixtures/matrix.ts';
import { FIXTURE_DIR, SIGNATURE_BUNDLE, TEST_REPO, ensureDir } from './env.ts';
import type { FixturePull } from './github.ts';
import { waitForQuiet } from './userscript.ts';

export interface Manifest {
  readonly variant: Variant;
  readonly page: PageId;
  readonly url: string;
  readonly capturedAt: string;
  readonly files: FixturePull['files'];
  readonly signature: PageSignature;
}

export function variantOf(info: TestInfo): Variant {
  const variant = PROJECT_VARIANT[info.project.name];
  if (variant === undefined) throw new Error('no snapshot variant for project ' + info.project.name);
  return variant;
}

export function snapshotFiles(variant: Variant, page: PageId): { readonly html: string; readonly json: string } {
  const dir = join(FIXTURE_DIR, variant);
  return { html: join(dir, page + '.html'), json: join(dir, page + '.json') };
}

export function readManifest(variant: Variant, page: PageId): Manifest | null {
  const { json } = snapshotFiles(variant, page);
  return existsSync(json) ? (JSON.parse(readFileSync(json, 'utf8')) as Manifest) : null;
}

/** Signature code before load, then the page, settled. */
export async function openForSnapshot(page: Page, id: PageId, pull: FixturePull): Promise<string> {
  // Init scripts run inside a function, so the IIFE's `var GhtSignature` has to be put on window by hand.
  await page.addInitScript({ content: readFileSync(SIGNATURE_BUNDLE, 'utf8') + '\n;window.GhtSignature = GhtSignature;' });
  const url = 'https://github.com' + pagePath(id, TEST_REPO, pull);
  await page.goto(url);
  if (isDiffPage(id)) await page.locator('[role="region"] h3 a[href^="#diff-"], .file[data-tagsearch-path]').nth(pull.files.length - 1).waitFor();
  else await page.locator('[data-component="PageHeader"], .gh-header').first().waitFor();
  await waitForQuiet(page);
  return url;
}

export async function signatureOf(page: Page): Promise<PageSignature> {
  return page.evaluate(() => (window as unknown as { GhtSignature: { pageSignature(): PageSignature } }).GhtSignature.pageSignature());
}

/**
 * The page's DOM without anything session-bound or executable: scripts, styles, frames, metadata (but the viewer's
 * login), hidden inputs, token- and analytics-like attributes, and e-mail addresses. test/dom checks none is left.
 */
export async function scrubbedHtml(page: Page): Promise<string> {
  return page.evaluate(() => {
    const doc = document.documentElement.cloneNode(true) as HTMLElement;
    for (const el of doc.querySelectorAll('script, style, link, noscript, iframe, template, input[type="hidden"]')) el.remove();
    for (const meta of doc.querySelectorAll('meta')) if (meta.getAttribute('name') !== 'user-login') meta.remove();
    for (const svg of doc.querySelectorAll('svg')) svg.replaceChildren();
    const risky = /csrf|token|nonce|authenticity|session|secret|hydro|octolytics|analytics|visitor|request-id/i;
    const email = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
    const hasEmail = (text: string): boolean => /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.test(text);
    for (const el of [doc, ...doc.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) {
        if (risky.test(attr.name) || risky.test(attr.value)) el.removeAttribute(attr.name);
        else if (hasEmail(attr.value)) el.setAttribute(attr.name, attr.value.replace(email, 'redacted@example.com'));
      }
    }
    const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.nodeValue !== null && hasEmail(node.nodeValue)) node.nodeValue = node.nodeValue.replace(email, 'redacted@example.com');
    }
    return '<!doctype html>\n' + doc.outerHTML;
  });
}

export function writeSnapshot(variant: Variant, id: PageId, html: string, manifest: Manifest): void {
  const files = snapshotFiles(variant, id);
  ensureDir(join(FIXTURE_DIR, variant));
  writeFileSync(files.html, html);
  writeFileSync(files.json, JSON.stringify(manifest, null, 2) + '\n');
}
