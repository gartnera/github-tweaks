# github-tweaks

A userscript (Tampermonkey / Violentmonkey) for github.com, cut down from [Geld](https://github.com/brandonmcconnell/geld) (AGPL-3.0-only, so this is too). Each tweak has its own switch in settings:

- **Test split**: test files move to their own section at the bottom of a diff (PR Files changed, commit, compare), under a "N test files · Hide test files" row; shown by default. In the file tree they are hidden and listed again in a "Test files" section of ours below it.
- **Header counts**: the header's line and file counts (PR, commit, compare) leave out test files, with a gray "N tests" label (shown even at 0) whose hover (`#ght-counts-tip`, a Primer-overlay box like Geld's) breaks them down: Essential, Tests, Total. On a pull request with the review group, the line counts stand as a chip in the group after its buttons ("6 tests +52 −0"), as in Geld, and GitHub's own are hidden; elsewhere (commit, compare, signed out) GitHub's are rewritten in place.
- **Review group**: Geld-style icon group [✓ | ✗ | 💬 | 🚀] in place of GitHub's review button, left of GitHub's Merge status. Click opens a comment box with that verdict; ⌘/Ctrl-click on ✓ or ✗ sends at once. Each button has an instant tooltip of ours (`.ght-tip`) naming the key.
- **Hidden categories**: Tests is on by default; Generated, Vendored, Agent config, Docs, Tooling & CI and Fixtures (Geld's path categories, `src/core/categories.ts`) can join it. A file goes to the first category that claims it. All share the one section, row and tree section: with one category on everything is worded in its nouns ("6 tests", "Hide test files"), with several as hidden files ("9 hidden", "9 files · 6 tests · 2 generated", a hover row per category). "Test" in names below (`data-ght-test`, `ght-tests-row`) means any hidden file.
- **Large diffs**: "Load diff" is clicked on files GitHub collapsed for size (not generated ones, not ours while hidden). On by default.
- **Hide whitespace**: off by default. Diff pages without `w` are replaced by their `?w=1` form, Files changed links get `?w=1`; a `?w=0` records an opt-out for that page (GM value `whitespaceOptOuts`). The classic view's diff-settings form is submitted instead when present (GitHub persists it).
- **Approve and merge** (🚀): live only while ⌘/Ctrl is held. Approve, wait for GitHub to count it, merge with the repository's default method and GitHub's prefilled commit. No confirmation unless switched on in settings (off by default).

Matching is configurable like Geld's: each category's built-in pattern groups (`src/core/categories.ts` and `test-patterns.ts`, copied from Geld; stored off as `category/group`) can be switched off, extra gitignore-style patterns per category with `!rescue` (that category only) and `[owner/repo]` scopes, repository rules (`acme`, `!acme/widgets`, last match wins), and a path tester. Settings: the userscript menu command, or the ⚙ in the review box.

## Commands

- `pnpm dev`: `vite build --watch`. Install `dist/github-tweaks.user.js` in the userscript manager with local-file tracking. The plugin's dev server (`vite`) does **not** work on github.com: it injects a `<script src=127.0.0.1>`, which GitHub's CSP blocks.
- `pnpm build`: typecheck and build. `pnpm typecheck`, `pnpm test` (vitest: unit tests and DOM tests on captured pages).
- End-to-end (real github.com, `gartnera/github-tweaks-testing`): see Testing.

## Layout

- `src/core/`: no DOM. `glob.ts`, `repo-rules.ts`, `test-patterns.ts` and the patterns in `categories.ts` are copied from Geld `packages/core` (keep them in step rather than diverging); `matcher.ts` is Geld's matcher without custom and change-kind categories; `words.ts` words labels by how many categories are on; `settings.ts` is the stored shape and its normaliser (it reads the pre-category shape: bare test group ids, one extra-patterns string).
- `src/github/diff-view.ts`: reads changed files from GitHub's React diff view (`[role=region] h3 a[href^="#diff-"]`, `button[data-file-path]`) and the classic one (`#files .file[data-tagsearch-path]`). Class names are hashed: never select on them.
- `src/github/test-split.ts`: never moves GitHub's DOM (React breaks). Container gets `data-ght-container` (flex column), test roots `data-ght-test` (`order: 20`, hidden unless `data-ght-expanded`), chunk wrappers `data-ght-wrap` (`display: contents`). Idempotent; `main.ts` reruns it from a debounced MutationObserver that ignores our own `[data-ght-ui]` nodes. React's virtualised mode is left alone.
- `src/github/api.ts`: GitHub's internal same-origin `page_data` endpoints with the page session and `meta[name=fetch-nonce]`: `PUT …/page_data/submit_review`, `GET …/page_data/merge_box?merge_method=…`, `POST …/page_data/merge`. Undocumented, shapes from Geld (verified Oct 2026). Merge queue and stacked PRs are refused, never bypassed.
- `src/github/review-group.ts`: the review group. Stands left of GitHub's Merge status (`[data-telemetry-action="pull_requests.merge.view_status"]`), else where GitHub's review control is (`[class*="ReviewMenuButton"]`, classic `.js-reviews-container` holding `.js-reviews-toggle`), else before the header's line counts. GitHub's control is hidden out of band, by a stylesheet rule keyed on `<html data-ght-review>` (never mark GitHub's element: React renders it again and the mark is lost, which flashed the button back). Its own MutationObserver re-places the group before paint when a render drops it. Mounts once `document.readyState === 'complete'` (React hydration); hides GitHub's control from the first pass meanwhile.
- `src/github/header-counts.ts`: port of Geld's `header-stats.ts` without its stand-ins, narrow-screen mirror and `.diff` fetching. Finds the classic `#diffstat` + `#files_tab_counter`, the compare `.toc-diff-stats` sentence, and React headers by their `sr-only` "Lines changed:" outside diff entries. Per-file numbers come from the page's diff when it holds every file (as many as the header's file count), else, for a pull request's own header, from `/pull/N/changes?_json=1` (`diffSummaries`; asked again when GitHub's totals change). That JSON is given signed in and with the new Files changed view only: with the classic one it redirects to `/files` and answers 406, and a same-origin `.diff` fetch fails (CORS, patch-diff host), so the classic conversation tab keeps GitHub's numbers. With neither source, GitHub's numbers stay. Text is changed in place (React's lone text node when there is one) with the original in `data-ght-original`; if GitHub writes something else, that becomes the original. Waits for `readyState === 'complete'` (hydration). The chip lives in `reviewCountsSlot()` (`.ght-counts` inside the review group's root, so it moves with the group); `main.ts` syncs the review group before the counts. GitHub's header counts are hidden by a stylesheet rule keyed on `html:has(.ght-review .ght-counts:not(:empty))` (`#diffstat`, `[class*="diffStat"]` in the page header, the tab row's counts), never by marking GitHub's element; their numbers stay GitHub's, while the Files changed counter is still rewritten. Sets `data-ght-counts="<tests>:+<add>-<del>"` on `<html>` for the e2e tests. `src/core/format.ts` and `diff-summaries.ts` are from Geld's core.
- Tree section (`test-split.ts`): GitHub's test rows are hidden and copied (scrubbed of ids and behaviours) into a tree of ours below GitHub's, with directories and levels like GitHub's own; a copied file row clicks GitHub's own hidden row (showing the tests first if hidden), so GitHub's navigation does the scrolling.
- `src/github/large-diffs.ts`, `src/github/whitespace.ts`: ports of Geld's `large-diffs.ts` and the whitespace half of `whitespace-viewed.ts`.
- `main.ts` sets `data-ght-split="<view>:<hidden>/<total>"` on `<html>` after each pass; the e2e tests read it.
- Console logs use the `[github-tweaks]` prefix.

## Testing

See [TESTING.md](TESTING.md) for every flow and its caveats. In short, run the narrowest that covers a change first:

1. `pnpm test`: unit tests and DOM tests on the snapshot matrix in `test/fixtures/<variant>/<page>` (`test/fixtures/matrix.ts`: variants `signed-out`/`classic`/`new`, the diff reader each page must reach, and the signature each must match). Runs in CI.
2. `pnpm e2e:capture`: recaptures the matrix from the shared fixture PR (#1). Run it when GitHub's markup changes.
3. `pnpm e2e`: Playwright on real github.com (`gartnera/github-tweaks-testing`). Projects `public` (signed out), `reviewer-classic`/`reviewer-new` (script injected with a GM_* shim, `e2e/userscript.ts`) and `violentmonkey` (new UI, script installed in a real Violentmonkey MV3, `e2e/violentmonkey.ts`). The signed-in projects really approve and merge fresh fixture PRs, then close them and delete their branches.
4. `pnpm try [--ui classic|new]`: a visible browser with Violentmonkey, the script and a fresh fixture PR, for trying it by hand.

Setup, once: `pnpm e2e:install` (Chromium and Violentmonkey into `.e2e`), `pnpm e2e:setup` (seeds `main`, grants the reviewer write access), `pnpm e2e:login` when the session expires (reads `.env`: `TEST_USER`, `TEST_PASSWORD`, optional `TEST_TOTP_SECRET`; never print them; `--headed` for a device-verification prompt).

Accounts: fixture PRs are opened through the REST API as the repository owner (author); the browser signs in as `TEST_USER` (reviewer), since GitHub refuses an author's own approval. `reviewer-classic`, `reviewer-new` and `violentmonkey` flip the reviewer's GitHub feature previews, which are account-wide: run projects one at a time.

For agents:

- Keep browsers headless. Only `pnpm try` (or `--headed`) opens a window, and only when the user asks: it takes their focus.
- Inside Claude's sandbox a nested `gh` cannot read its config, so pass tokens in: `GHT_AUTHOR_TOKEN=$(gh auth token --user gartnera) pnpm e2e`. Commands are cut off after about two minutes, so run `pnpm e2e` in the background with output redirected to `.e2e/runs/<name>.log`, and poll the log.
- Reports, traces, screenshots: `.e2e/{report,results}`. Signed-in projects record no traces (they would hold session cookies).

## Conventions

- AGPL-3.0-only. Code taken from Geld says so in a header comment.
- Releases: push a `vX.Y.Z` tag on `main` (or `gh release create vX.Y.Z --generate-notes`). `.github/workflows/release.yml` builds with `GHT_VERSION` from the tag and attaches `github-tweaks.user.js` and `.meta.js` to the release. Only then does the header carry `@downloadURL`/`@updateURL` (`releases/latest/download/…`), so a local or `pnpm dev` install never updates itself from a release. The tag is the version; `package.json`'s `version` is only the local build's. Tags must keep rising: managers only update to a higher `@version`. A suffixed tag (`v0.3.0-rc.1`) is a pre-release, which `latest` skips.
- `.env` and `.e2e/` are git-ignored; never commit credentials, sessions or tokens.
