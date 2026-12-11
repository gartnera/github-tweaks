import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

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
      },
      build: {
        fileName: 'github-tweaks.user.js',
      },
    }),
  ],
});
