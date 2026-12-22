# Testing github-tweaks

Five flows, from the cheapest to the slowest, and the README's GIFs. Run the narrowest one that covers your change first.

| Flow | Command | Runs where | Touches github.com |
| --- | --- | --- | --- |
| Unit and snapshot DOM tests | `pnpm test` | CI and locally | no |
| Recapture snapshots | `pnpm e2e:capture` | locally | reads only |
| Live end-to-end | `pnpm e2e [--project …]` | locally | yes: opens, approves, merges and closes pull requests |
| Try it by hand | `pnpm try [--ui classic\|new]` | locally, visible browser | yes: one pull request |
| One-time setup | `pnpm e2e:install`, `pnpm e2e:setup`, `pnpm e2e:login` | locally | setup and login only |
| README GIFs | `pnpm media` | locally, headless | yes: opens, approves, merges and closes pull requests |

Everything local writes under `.e2e/`, which git ignores: browsers, the Violentmonkey build, sessions, reports, logs.

## One-time setup

1. `.env` in the repository root (git-ignored) with the reviewer account: `TEST_USER`, `TEST_PASSWORD`, optionally `TEST_TOTP_SECRET`. The scripts only ever type these into GitHub's login form; they are never printed or logged.
2. `pnpm e2e:install`: Chromium into `.e2e/browsers`, and the official Violentmonkey MV3 release (pinned, currently 2.50.0) unpacked into `.e2e/extensions`.
3. `pnpm e2e:setup`: seeds `main` in the testing repository (`gh-tweaks/github-tweaks-testing`, override with `GHT_TEST_REPO`; it belongs to an organization because merge queues exist only there), gives the reviewer write access, turns on Allow auto-merge, and makes the base branches that carry their own rulesets: `e2e-automerge` (requires the `ght-e2e/hold` status, which the tests set), `e2e-queue` (merge queue) and `e2e-queue-held` (merge queue and `ght-e2e/hold`). `main` has no rules. Idempotent.
4. `pnpm e2e:login`: signs the reviewer in and saves only the session cookies (GitHub's session lasts about two weeks; every run and `pnpm try` reuses it, so nothing else logs in, and a run stops up front when it has expired) to `.e2e/auth/reviewer.json` (mode 600). Run it again when the session expires. If GitHub asks for device verification, add `--headed` and finish it by hand.

Two accounts take part, because GitHub refuses an author's approval of their own pull request:

- **Author**: `gartnera` (`GHT_AUTHOR`), an admin of the testing repository's organization. Opens fixture pull requests through the REST API and sets the `ght-e2e/hold` status.
- **Reviewer**: `TEST_USER`. Drives the browser.

Tokens come from `GHT_AUTHOR_TOKEN` / `GHT_REVIEWER_TOKEN`, else from `gh auth token --user <login>`.

## 1. Unit and snapshot DOM tests: `pnpm test`

Runs in CI on every push. No network.

- Unit tests (`src/**/*.test.ts`): globbing, repository rules, matching, the API request builders and response parsers.
- Snapshot DOM tests (`test/dom/snapshots.test.ts`): the real diff reader and test split, run on scrubbed captures of real GitHub pages in `test/fixtures/<variant>/<page>.html`, under happy-dom.

The snapshots form a required matrix (`test/fixtures/matrix.ts`):

- **Variants**: `signed-out`, `classic` (reviewer, GitHub's new PR previews off), `new` (reviewer, the previews on).
- **Pages**: pull request conversation, `/files`, `/changes`, commit, compare.

The tests fail when:

- a matrix entry has no snapshot;
- a snapshot reads differently from when it was captured (the page's *signature*: diff kind, file paths, tree entries, viewer, author);
- a page doesn't reach the diff reader its variant is declared to use (`EXPECTED` in the matrix); this is what catches a "new" snapshot captured with the classic UI;
- the two diff readers (React and classic) aren't both exercised somewhere;
- a snapshot holds anything session-like (tokens, nonces, scripts, hidden inputs, real email addresses).

Each diff snapshot also checks: every file is read, test files are marked and shown by default, Hide/Show works, clicks on our row don't leak to the page, the file tree's test section lists exactly the test files (and opening one shows hidden tests again), and turning the split off leaves no trace, and a second category (Docs, the fixture's README) joins the tests in the row, the tree section and the header label and hover. `test/dom/large-diffs.test.ts` and `whitespace.test.ts` cover those tweaks on made-up markup. Each signed-in pull request snapshot checks where the review group lands (before GitHub's review control, or the header's line counts on the classic Conversation tab) and that 🚀 starts disabled.

## 2. Recapture snapshots: `pnpm e2e:capture`

Run it when GitHub changes its markup and a snapshot or live test says so. It visits every matrix page against the shared fixture pull request (#1 in the testing repository) for each variant, scrubs the HTML and writes the snapshot plus a JSON manifest. Review the diff before committing: a changed signature means our reader now sees something different.

If GitHub moves a page to the other diff view on purpose, update `EXPECTED` in `test/fixtures/matrix.ts` along with the recapture.

## 3. Live end-to-end: `pnpm e2e`

Playwright against real github.com. Projects:

| Project | Signed in | PR UI | How the script gets in |
| --- | --- | --- | --- |
| `public` | no | default | injected by the harness |
| `reviewer-classic` | reviewer | previews off | injected |
| `reviewer-new` | reviewer | previews on | injected |
| `violentmonkey` | reviewer | previews on | installed in Violentmonkey |

Specs:

- `split.spec.ts`: test files shown last by default, hidden and shown again on `/files` and `/changes`; the file tree's test section, opening a file from it with the tests hidden; opening files from the tree adds no history, and Back leaves the diff; a commit; the tweak and repository rules switched off; extra patterns, rescues and switched-off groups.
- `review.spec.ts`: the review group replaces GitHub's button; ✓'s box approves with a comment; ⌘/Ctrl-click on ✓ approves at once, without a page load; with `returnToPull`, an approval from Files changed goes to the main page (in-app in the new UI); 🚀 does nothing on a plain click and approves and merges with ⌘/Ctrl held (no dialog); on a draft, 🚀 marks it ready for review, then approves and merges; with the optional confirmation switched on, declining it sends nothing; the group and 🚀 follow their switches. Auto-merge (`e2e-automerge`): with the required check pending, 🚀 approves and turns auto-merge on, which merges once the check passes; with auto-merge already on, 🚀 only approves and GitHub merges. Merge queue: 🚀 approves and adds to the queue, which merges (`e2e-queue`); with the check pending it is set to join once ready, then the test passes the check on the pull request and on the merge group (`e2e-queue-held`). Uses fresh fixture pull requests, really merges some, then closes them and deletes their branches.
- `navigation.spec.ts`: ⌘/Ctrl-click Approve, and 🚀, on a pull request's Conversation tab reached from its Commits tab by a navigation inside GitHub's app (the test fails if it was a page load), so the script has to follow the page.
- `snapshots.spec.ts`: drift check. Each live page must still have its snapshot's signature, otherwise recapture.
- `manager.spec.ts` (Violentmonkey only): a setting saved in the script's dialog persists through the manager's real storage and applies.

`pnpm e2e --project violentmonkey` runs one project; `pnpm e2e:public` runs the signed-out one alone.

**Injected vs installed.** The injected projects add the built script with `addInitScript` and a small stand-in for the `GM_*` API. That runs the script in the page's own JavaScript world, which is not how a userscript manager runs it. The `violentmonkey` project installs the same file through Violentmonkey's install page and switch on Chrome's "Allow User Scripts" for it, so the script runs in Violentmonkey's isolated world with the real `GM_*` storage. Tests that preset settings through the stand-in are skipped there.

Results, traces and screenshots go to `.e2e/{report,results}`. The signed-in projects record no traces, because traces would contain session cookies.

## 4. Try it by hand: `pnpm try`

Builds the script, opens a fresh fixture pull request that requests the reviewer's review, and opens a **visible** Chromium with Violentmonkey and the script installed, signed in as the reviewer. One window, two tabs: the pull request and its files; the setup (extension settings, install, first page load) runs in that window's first tab, which is never closed, so the window opens once. About 5 seconds from window to ready; the steps and their times are logged. `--ui classic` or `--ui new` picks the PR UI (default `new`).

Use it as you would GitHub. The browser is driven by Playwright, so a JavaScript dialog (the optional merge confirmation) can't be answered by hand: it is accepted automatically and logged. When you close the browser, the pull request is closed and its branch deleted. Stopping `pnpm try` does the same, closing the browser first: Ctrl-C, SIGTERM or SIGHUP, or pnpm being killed outright (a stopped background task), which the script notices as its parent going away. A second signal exits at once, without the clean-up. Log: `.e2e/try.log`.

## 5. README GIFs: `pnpm media`

Remakes `docs/media/` (`e2e/media.ts`): opens a demo pull request (a small rate limiter with tests, docs, a lockfile, tool and agent config), views it as the reviewer with the script injected in the new PR UI, records each clip from Chromium's screencast at 2x with a drawn cursor and ⌘ badge (headless has neither), and turns the frames into GIFs with ffmpeg (must be on PATH). The review clip approves the demo pull request; the merge clip opens a second one under `fixtures/` and really approves and merges it. Both are closed and their branches deleted at the end; a run that is stopped leaves the demo pull request open, and the next run reuses it.

`--only split,tree,categories,counts,review,merge,settings` records some clips; `--encode-only` remakes the GIFs from the last frames in `.e2e/media` without github.com (`GHT_MEDIA_FPS`, `GHT_MEDIA_COLORS`, `GHT_MEDIA_WIDTH` tune them). Run it after a visible change, look at the GIFs, and commit them with the change.

## Caveats

- **Feature previews are account settings.** The `reviewer-classic`, `reviewer-new` and `violentmonkey` projects switch the reviewer's GitHub feature previews ("New Pull Requests Overview", "New Files Changed Experience"), then read them back. The account stays in whichever UI ran last, and projects must run one after another (`workers: 1`). "New Files Changed Perf Experiment" is left as it is.
- **Feature previews have to be saved.** Clicking a preview switch flips it before GitHub has saved it. `setPrUi` waits for the save and reads the previews back, and `EXPECTED` in the matrix makes a capture or drift check fail if a page reaches the wrong diff reader for its variant. With the previews on, `/files` and `/changes` use the React view; with them off and signed out, they use the classic one. Commit pages are React and compare pages classic in every variant.
- **Only Chromium with Violentmonkey is covered.** Tampermonkey and Firefox are not tested. Violentmonkey is pinned; bumping it means changing the version in `package.json` (`e2e:install`) and `e2e/env.ts`.
- **"Allow User Scripts" is switched on through `chrome://extensions`.** That depends on the Chromium settings page's markup, and a Chromium update can move it.
- **Merges are real.** Approve-and-merge tests merge into the testing repository's `main` and the rule-carrying base branches, so `fixtures/` there keeps growing. Fixture pull requests that aren't merged are closed and their branches deleted, unless a run is killed mid-test.
- **Undocumented endpoints.** Approve and merge use GitHub's internal `page_data` endpoints (see `src/github/api.ts`). When GitHub changes them, `review.spec.ts` is the first thing to fail.
- **Virtualised diffs are left alone.** Very large pull requests that GitHub renders virtualised are not split, and no snapshot covers them.
- **Signed-out pages differ.** The signed-out variant gets no review group and its own markup, which is why it is a variant of its own.
- **Long runs and sandboxes.** A full `pnpm e2e` takes several minutes. In a sandbox that cuts commands off, run it in the background and redirect the output to a log.
