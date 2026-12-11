import { expect, test } from './fixtures.ts';
import { sharedFixturePull } from './github.ts';
import { EXPECTED, MATRIX } from '../test/fixtures/matrix.ts';
import { openForSnapshot, readManifest, signatureOf, variantOf } from './snapshot-pages.ts';

/**
 * The stored snapshots still look like the live pages: the same signature (diff reader, files, tree, viewer, author)
 * read off each page of this project's UI variant. A failure means GitHub (or a feature flag) changed the page: rerun
 * `pnpm e2e:capture`, then `pnpm test` shows whether the userscript still copes.
 */
const ALL_PAGES = [...new Set(Object.values(MATRIX).flat())];

for (const id of ALL_PAGES) {
  test('snapshot of ' + id + ' matches the live page', async ({ page }) => {
    const variant = variantOf(test.info());
    test.skip(!MATRIX[variant].includes(id), id + ' is not in the ' + variant + ' matrix');
    const stored = readManifest(variant, id);
    expect(stored, 'no ' + variant + '/' + id + ' snapshot: run pnpm e2e:capture').not.toBeNull();
    const pull = await sharedFixturePull('split');
    await openForSnapshot(page, id, pull);
    const live = await signatureOf(page);
    expect(live.diff?.kind ?? null, variant + '/' + id + ' is not the UI this variant stands for: check the feature previews').toBe(EXPECTED[variant][id]);
    expect(live, 'GitHub changed ' + variant + '/' + id + ' since ' + String(stored?.capturedAt) + ': recapture with pnpm e2e:capture').toEqual(stored?.signature);
  });
}
