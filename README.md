# github-tweaks

A userscript for github.com, a small cut of [Geld](https://github.com/brandonmcconnell/geld):

- **Test files in their own section**: in pull request, commit and compare diffs, test files move to a section at the bottom, under a row that can hide them. The file tree lists them in a section of their own below the other files.
- **Header counts without tests**: the `+N −M` and file counts in pull request, commit and compare headers leave out test files, with a gray "N tests" label. On a pull request they stand right after the review buttons, as in Geld ("6 tests +52 −0"). Hover for the breakdown: Essential, Tests, Total. On a pull request's conversation tab this needs you signed in with GitHub's new Files changed view (the numbers come from its files-tab data); otherwise that tab keeps GitHub's numbers.
- **Review buttons** in place of GitHub's review button, Geld style: one icon group [✓ | ✗ | 💬 | 🚀]. A click on ✓, ✗ or 💬 opens a small box for a comment with that verdict; ⌘-click (Ctrl-click off a Mac) on ✓ approves at once, on ✗ requests changes at once.
- **Approve and merge** with 🚀, live only while ⌘ / Ctrl is held: approves, waits for GitHub to count the approval, then merges with the repository's default method and GitHub's prefilled commit message. No confirmation, unless you switch one on in settings. Merge queues and stacked pull requests are left to GitHub's own merge box.

Every tweak can be switched off. Test matching works like Geld's: built-in pattern groups you can switch off, your own gitignore-style patterns (`!path` keeps a file visible, `[owner/repo]` scopes lines to repositories), repository rules for where the tweaks run, and a path tester. Open settings from your userscript manager's menu or the ⚙ in the review box.

## Install

```sh
pnpm install
pnpm build
```

Install `dist/github-tweaks.user.js` in Tampermonkey or Violentmonkey. For development, run `pnpm dev` (rebuilds on change) and install the file with local-file tracking.

To try it by hand in a throwaway browser with Violentmonkey and a test pull request, see `pnpm try` in [TESTING.md](TESTING.md).

See [CLAUDE.md](CLAUDE.md) for how it works and [TESTING.md](TESTING.md) for how it is tested, including what isn't.

## License

[GNU AGPL v3.0](LICENSE). Parts are taken from Geld, Copyright © 2026 Brandon McConnell, under the same license.
