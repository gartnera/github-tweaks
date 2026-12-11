# github-tweaks

A userscript for github.com, a small cut of [Geld](https://github.com/brandonmcconnell/geld):

- **Test files out of the way**: in pull request, commit and compare diffs, test files move to the bottom, hidden behind one row you can open. The file tree dims them.
- **Approve** a pull request in one click.
- **Approve and merge** in one click: approves, waits for GitHub to count the approval, then merges with the repository's default method and GitHub's prefilled commit message. No confirmation, unless you switch one on in settings. Merge queues and stacked pull requests are left to GitHub's own merge box.

Every tweak can be switched off. Test matching works like Geld's: built-in pattern groups you can switch off, your own gitignore-style patterns (`!path` keeps a file visible, `[owner/repo]` scopes lines to repositories), repository rules for where the tweaks run, and a path tester. Open settings from your userscript manager's menu or the ⚙ in the pull request bar.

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
