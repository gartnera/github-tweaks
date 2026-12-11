import { test } from './fixtures.ts';
import { sharedFixturePull } from './github.ts';
import { EXPECTED, MATRIX } from '../test/fixtures/matrix.ts';
import { expect } from './fixtures.ts';
import { openForSnapshot, scrubbedHtml, signatureOf, variantOf, writeSnapshot } from './snapshot-pages.ts';

/**
 * GHT_CAPTURE=1 only (pnpm e2e:capture): stores every page of the snapshot matrix for this project's UI variant
 * (signed out, signed-in classic, signed-in new), without the userscript, scrubbed of session data, with the signature
 * the code reads off it. The DOM tests run on these; e2e/snapshots.spec.ts compares them with the live pages.
 */
test.skip(process.env.GHT_CAPTURE !== '1', 'set GHT_CAPTURE=1 to capture snapshots');

const ALL_PAGES = [...new Set(Object.values(MATRIX).flat())];

for (const id of ALL_PAGES) {
  test('capture ' + id, async ({ page }) => {
    const variant = variantOf(test.info());
    test.skip(!MATRIX[variant].includes(id), id + ' is not in the ' + variant + ' matrix');
    const pull = await sharedFixturePull('split');
    const url = await openForSnapshot(page, id, pull);
    const signature = await signatureOf(page);
    expect(signature.diff?.kind ?? null, variant + '/' + id + ' is not the UI this variant stands for: check the feature previews').toBe(EXPECTED[variant][id]);
    writeSnapshot(variant, id, await scrubbedHtml(page), { variant, page: id, url, capturedAt: new Date().toISOString(), files: pull.files, signature });
  });
}
