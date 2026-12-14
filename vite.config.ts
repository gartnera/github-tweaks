import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

// Release builds (.github/workflows/release.yml, on a vX.Y.Z tag) set GHT_VERSION to the tag's version and point the
// userscript manager at the latest GitHub release for updates. Local builds keep package.json's version and carry no
// update URLs, so a development install is never replaced by a release.
const releaseVersion = process.env.GHT_VERSION;
const latest = 'https://github.com/gartnera/github-tweaks/releases/latest/download/';

export default defineConfig({
  plugins: [
    // Must stay the last plugin: it rewrites the bundle in generateBundle.
    monkey({
      entry: 'src/main.ts',
      userscript: {
        name: 'github-tweaks',
        namespace: 'https://github.com/gartnera/github-tweaks',
        description: 'Test files split from pull request diffs, one-click approve, one-click approve and merge.',
        license: 'AGPL-3.0-only',
        match: ['https://github.com/*'],
        noframes: true,
        'run-at': 'document-end',
        ...(releaseVersion === undefined || releaseVersion === ''
          ? {}
          : {
              version: releaseVersion,
              homepageURL: 'https://github.com/gartnera/github-tweaks',
              downloadURL: latest + 'github-tweaks.user.js',
              updateURL: latest + 'github-tweaks.meta.js',
            }),
      },
      build: {
        fileName: 'github-tweaks.user.js',
        // The header alone, which the manager fetches from updateURL to see whether there is a new version.
        metaFileName: true,
      },
    }),
  ],
});
