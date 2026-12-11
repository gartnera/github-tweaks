import { readDiffView } from '../github/diff-view';
import { authorLogin, pullPathOf, viewerLogin } from '../github/page';

/**
 * What the userscript reads off a page, in a form that stays the same while the page keeps working for it: which diff
 * reader matched and what it found, and the action bar's inputs. Computed on stored snapshots (test/dom) and on live
 * pages (e2e/snapshots.spec.ts); a difference means GitHub changed the page and the snapshot needs recapturing.
 * Not part of the userscript bundle.
 */
export interface PageSignature {
  readonly diff: {
    readonly kind: 'react' | 'legacy';
    readonly virtualized: boolean;
    readonly paths: readonly string[];
    readonly tree: readonly string[];
  } | null;
  readonly pullPath: string | null;
  readonly viewer: string | null;
  readonly author: string | null;
}

export function pageSignature(): PageSignature {
  const view = readDiffView();
  return {
    diff:
      view === null
        ? null
        : {
            kind: view.kind,
            virtualized: view.virtualized,
            paths: view.entries.map((entry) => entry.path).sort(),
            tree: view.tree.map((file) => file.path).sort(),
          },
    pullPath: pullPathOf(window.location.pathname),
    viewer: viewerLogin(),
    author: authorLogin(),
  };
}
