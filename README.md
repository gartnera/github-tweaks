# github-tweaks

A userscript for github.com, a small cut of [Geld](https://github.com/brandonmcconnell/geld).

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/split.gif" alt="Files changed with the test files after the code, hidden and shown again from the row between them">
      <p><b>Test files last.</b> In pull request, commit and compare diffs, test files move below the code, under a row that hides them.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/tree.gif" alt="The file tree with a Test files section; clicking a test file there shows the hidden tests and scrolls to it">
      <p><b>A file tree section of their own.</b> Open a test file from it even while the tests are hidden.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/counts.gif" alt="The header reads 4 tests +91 −0; hovering it shows Essential, Tests and Total">
      <p><b>Counts without the tests.</b> The header’s line counts leave test files out. Hover for the breakdown.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/categories.gif" alt="With more categories on, the row reads 8 files · 4 tests · 1 generated · 1 agent · 1 doc · 1 tooling, and the hover lists each">
      <p><b>More than tests.</b> Generated files, docs, tooling, agent config and more can be set aside with them.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/media/review.gif" alt="Hovering ✓, ✗ and 💬 shows their tips; ✓ opens a comment box that approves">
      <p><b>Review buttons.</b> ✓ ✗ 💬 open a box for that verdict; ⌘-click sends it at once.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/media/merge.gif" alt="Holding ⌘ wakes the 🚀 button; one click approves and merges, and the pull request shows Merged">
      <p><b>Approve and merge.</b> Hold ⌘ and click 🚀: approved and merged, or queued, in one click.</p>
    </td>
  </tr>
</table>

The GIFs are recorded on real github.com by `pnpm media` (see [TESTING.md](TESTING.md)).

## What it does

- **Test files in their own section**: in pull request, commit and compare diffs, test files move to a section at the bottom, under a row that can hide them. The file tree lists them in a section of their own below the other files. Other categories can join them, off by default, as in Geld: Generated (lockfiles, `*.pb.go`, `*.min.js`, `dist/` …), Vendored, Agent config (`CLAUDE.md`, `.claude/`, `.cursor/` …), Docs, Tooling & CI, and Fixtures (stories, fixtures, translations). With several on, the row reads "9 files · 6 tests · 2 generated · 1 doc" and the label "9 hidden".
- **Header counts without tests**: the `+N −M` and file counts in pull request, commit and compare headers leave out test files, with a gray "N tests" label. On a pull request they stand right after the review buttons, as in Geld ("6 tests +52 −0"). Hover for the breakdown: Essential, Tests, Total. On a pull request's conversation tab this needs you signed in with GitHub's new Files changed view (the numbers come from its files-tab data); otherwise that tab keeps GitHub's numbers.
- **Review buttons** in place of GitHub's review button, Geld style: one icon group [✓ | ✗ | 💬 | 🚀]. A click on ✓, ✗ or 💬 opens a small box for a comment with that verdict; ⌘-click (Ctrl-click off a Mac) on ✓ approves at once, on ✗ requests changes at once, on 💬 submits your pending review comments at once (with none pending, the box opens with GitHub's reason). The page is not reloaded afterwards: GitHub shows the review or merge on its own. An option in settings takes you to the pull request's main page instead, when you sent it from another tab (Files changed, Commits).
- **Large diffs loaded**: files GitHub collapses as too large to render are loaded ("Load diff" clicked) as the page shows them; files GitHub collapses as generated, and files set aside behind the row while it is closed, are left alone. On by default.
- **No history entry per file**: opening files from the file tree replaces the page's history entry instead of adding one for each, so Back leaves the diff. On by default; needs a browser with the Navigation API.
- **Hide whitespace** (off by default): diff pages open with GitHub's "Hide whitespace" (`?w=1`). Turn it off in GitHub's diff settings on a page and that page is remembered and left alone.
- **Approve and merge** with 🚀, live only while ⌘ / Ctrl is held: approves, waits for GitHub to count the approval, then merges with the repository's default method and GitHub's prefilled commit message. In a repository with a merge queue it approves and adds the pull request to the queue instead (GitHub's "Merge when ready"), which merges it once checks pass. Where checks are still pending and the repository allows auto-merge, it turns auto-merge on instead of failing; with auto-merge already on it only approves. A draft is marked ready for review first. No confirmation, unless you switch one on in settings. Stacked pull requests are left to GitHub's own merge box.

Every tweak can be switched off. Matching works like Geld's: a file goes to the first category that claims it, each category has built-in pattern groups you can switch off and your own gitignore-style patterns (`!path` keeps a file out of that category, `[owner/repo]` scopes lines to repositories), repository rules for where the tweaks run, and a path tester. Open settings from your userscript manager's menu or the ⚙ in the review box.

<details>
<summary>Settings</summary>

<img src="docs/media/settings.png" alt="The settings dialog: a switch per tweak, the hidden-file categories with their patterns, repository rules and a path tester" width="560">

</details>

## Install

With Tampermonkey or Violentmonkey installed, open [github-tweaks.user.js from the latest release](https://github.com/gartnera/github-tweaks/releases/latest/download/github-tweaks.user.js) and confirm. The manager checks the latest release for updates.

To build it yourself:

```sh
pnpm install
pnpm build
```

Then install `dist/github-tweaks.user.js`. A local build has no update URL, so the manager leaves it alone. For development, run `pnpm dev` (rebuilds on change) and install the file with local-file tracking.

To try it by hand in a throwaway browser with Violentmonkey and a test pull request, see `pnpm try` in [TESTING.md](TESTING.md).

See [CLAUDE.md](CLAUDE.md) for how it works and [TESTING.md](TESTING.md) for how it is tested, including what isn't.

## License

[GNU AGPL v3.0](LICENSE). Parts are taken from Geld, Copyright © 2026 Brandon McConnell, under the same license.
