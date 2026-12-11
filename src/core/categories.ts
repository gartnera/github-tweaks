// The categories and their pattern groups are Geld's packages/core/src/categories.ts (AGPL-3.0-only), less its
// catalog, its custom categories and the categories decided by what changed rather than by path (Trivial, Large).
// Keep the patterns in step with Geld's.
import { TEST_PATTERN_GROUPS } from './test-patterns';

/** In matching order: a path belongs to the first category that claims it. */
export type CategoryId = 'tests' | 'generated' | 'vendored' | 'agents' | 'docs' | 'tooling' | 'stories';

export type CategoryIcon = 'beaker' | 'package-dependencies' | 'package' | 'copilot' | 'book' | 'tools' | 'stack';

export interface PatternGroup {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly patterns: readonly string[];
}

export interface Category {
  readonly id: CategoryId;
  /** Human title, for the tooltip and settings ("Tests"). */
  readonly title: string;
  readonly description: string;
  readonly icon: CategoryIcon;
  /** Long nouns for sentences: "test file" / "test files". */
  readonly noun: string;
  readonly nounPlural: string;
  /** Compact nouns for count labels: "test" / "tests". */
  readonly shortNoun: string;
  readonly shortNounPlural: string;
  readonly groups: readonly PatternGroup[];
}

export const CATEGORIES: readonly Category[] = [
  {
    id: 'tests',
    title: 'Tests',
    description: 'Unit, integration and end-to-end tests, snapshots and test tooling.',
    icon: 'beaker',
    noun: 'test file',
    nounPlural: 'test files',
    shortNoun: 'test',
    shortNounPlural: 'tests',
    groups: TEST_PATTERN_GROUPS,
  },
  {
    id: 'generated',
    title: 'Generated',
    description: 'Lockfiles, build output and code produced by generators.',
    icon: 'package-dependencies',
    noun: 'generated file',
    nounPlural: 'generated files',
    shortNoun: 'generated',
    shortNounPlural: 'generated',
    groups: [
      {
        id: 'lockfiles',
        label: 'Lockfiles',
        description: 'Dependency lockfiles.',
        patterns: [
          'package-lock.json',
          'npm-shrinkwrap.json',
          'pnpm-lock.yaml',
          'yarn.lock',
          'bun.lock',
          'bun.lockb',
          'deno.lock',
          'Cargo.lock',
          'Gemfile.lock',
          'poetry.lock',
          'Pipfile.lock',
          'uv.lock',
          'pdm.lock',
          'composer.lock',
          'go.sum',
          'mix.lock',
          'pubspec.lock',
          'Podfile.lock',
          'Package.resolved',
          'packages.lock.json',
          'flake.lock',
          'gradle.lockfile',
        ],
      },
      {
        id: 'generated-code',
        label: 'Generated code & build output',
        description: 'Files a tool writes for you.',
        patterns: [
          '*.generated.*',
          '*.gen.*',
          '*.g.dart',
          '*.freezed.dart',
          '*.pb.go',
          '*.pb.*',
          '*_pb2.py',
          '*_pb2_grpc.py',
          '*.pb.cc',
          '*.pb.h',
          '*.min.js',
          '*.min.css',
          '*.map',
          '*.bundle.js',
          '*.d.ts.map',
          '__generated__/',
          'generated/',
          '.generated/',
          'dist/',
          'build/',
          'out/',
          '*.snap.js',
          'schema.graphql.json',
          'graphql.schema.json',
          '*.tsbuildinfo',
        ],
      },
      {
        id: 'migration-snapshots',
        label: 'Migration snapshots',
        description: 'Schema snapshots and journals Drizzle writes next to your migrations. The migrations stay visible.',
        patterns: [
          '**/meta/_journal.json',
          '**/meta/[0-9][0-9][0-9][0-9]_snapshot.json',
          '**/meta/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_snapshot.json',
          '**/meta/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_snapshot.json',
          '**/meta/_snapshot.json',
          '**/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]_*/snapshot.json',
        ],
      },
    ],
  },
  {
    id: 'vendored',
    title: 'Vendored',
    description: 'Third-party code copied into the repository.',
    icon: 'package',
    noun: 'vendored file',
    nounPlural: 'vendored files',
    shortNoun: 'vendored',
    shortNounPlural: 'vendored',
    groups: [
      {
        id: 'vendored',
        label: 'Vendored directories',
        description: 'Checked-in dependencies.',
        patterns: ['vendor/', 'vendors/', 'node_modules/', 'third_party/', 'third-party/', 'thirdparty/', 'Pods/', 'Carthage/', 'bower_components/', 'jspm_packages/', '.yarn/'],
      },
    ],
  },
  {
    id: 'agents',
    title: 'Agent config',
    description: 'Instructions and configuration for AI coding agents.',
    icon: 'copilot',
    noun: 'agent config file',
    nounPlural: 'agent config files',
    shortNoun: 'agent',
    shortNounPlural: 'agent',
    groups: [
      {
        id: 'agents',
        label: 'AI agent files',
        description: 'Cursor, Claude, Codex, Copilot, Windsurf, Cline, Aider, ...',
        patterns: [
          '.cursor/',
          '.cursorrules',
          '.cursorignore',
          '.cursorindexingignore',
          'CLAUDE.md',
          'CLAUDE.local.md',
          '.claude/',
          'AGENTS.md',
          'AGENT.md',
          'GEMINI.md',
          '.gemini/',
          '.codex/',
          '.windsurfrules',
          '.windsurf/',
          '.clinerules',
          '.clinerules/',
          '.roo/',
          '.roomodes',
          '.aider*',
          '.github/copilot-instructions.md',
          '.github/instructions/',
          '.github/prompts/',
          '.continue/',
          '.junie/',
          '.kiro/',
          '.mcp.json',
          'mcp.json',
          'llms.txt',
          'llms-full.txt',
        ],
      },
    ],
  },
  {
    id: 'docs',
    title: 'Docs',
    description: 'Markdown, documentation folders and changelogs.',
    icon: 'book',
    noun: 'documentation file',
    nounPlural: 'documentation files',
    shortNoun: 'doc',
    shortNounPlural: 'docs',
    groups: [
      {
        id: 'docs',
        label: 'Documentation',
        description: 'Prose and changelogs.',
        patterns: ['*.md', '*.mdx', '*.markdown', '*.rst', '*.adoc', '*.txt', 'docs/', 'doc/', 'CHANGELOG*', 'CHANGES*', 'HISTORY*', 'RELEASE_NOTES*', '.changeset/', '.changes/', 'LICENSE*', 'LICENCE*', 'NOTICE*', 'AUTHORS*', 'CONTRIBUTORS*'],
      },
    ],
  },
  {
    id: 'tooling',
    title: 'Tooling & CI',
    description: 'CI workflows, linters, formatters and build configuration.',
    icon: 'tools',
    noun: 'tooling file',
    nounPlural: 'tooling files',
    shortNoun: 'tooling',
    shortNounPlural: 'tooling',
    groups: [
      {
        id: 'ci',
        label: 'CI & automation',
        description: 'Workflow and bot configuration.',
        patterns: ['.github/workflows/', '.github/actions/', '.github/dependabot.yml', '.github/renovate.json*', 'renovate.json*', '.renovaterc*', '.gitlab-ci.yml', '.circleci/', '.travis.yml', 'azure-pipelines*.yml', 'Jenkinsfile*', 'bitbucket-pipelines.yml', '.buildkite/', 'cloudbuild.yaml', '.drone.yml', 'appveyor.yml', 'codecov.yml', '.codecov.yml', '.pre-commit-config.yaml', '.husky/', 'lefthook.yml', 'CODEOWNERS', '.github/CODEOWNERS', '.github/ISSUE_TEMPLATE/', '.github/PULL_REQUEST_TEMPLATE*', '.github/FUNDING.yml'],
      },
      {
        id: 'lint-format',
        label: 'Linters, formatters & editor config',
        description: 'Style tooling.',
        patterns: ['.eslintrc*', 'eslint.config.*', '.eslintignore', '.prettierrc*', 'prettier.config.*', '.prettierignore', 'biome.json*', '.stylelintrc*', 'stylelint.config.*', '.editorconfig', '.oxlintrc*', 'oxlint.config.*', '.markdownlint*', 'cspell.*', '.cspell*', '.commitlintrc*', 'commitlint.config.*', '.npmrc', '.nvmrc', '.node-version', '.tool-versions', '.ruby-version', '.python-version', 'mise.toml', '.mise.toml', '.gitattributes', '.gitignore', '.dockerignore', '.vscode/', '.idea/', '.devcontainer/'],
      },
      {
        id: 'build-config',
        label: 'Build & compiler configuration',
        description: 'Bundler, TypeScript and container configuration.',
        patterns: ['tsconfig*.json', 'jsconfig*.json', 'babel.config.*', '.babelrc*', 'webpack.config.*', 'webpack.*.js', 'rollup.config.*', 'vite.config.*', 'rolldown.config.*', 'rspack.config.*', 'esbuild.config.*', 'tsup.config.*', 'tsdown.config.*', 'turbo.json', 'nx.json', 'lerna.json', 'pnpm-workspace.yaml', '.swcrc', 'postcss.config.*', 'tailwind.config.*', 'Dockerfile*', 'docker-compose*.yml', 'docker-compose*.yaml', 'compose.yml', 'compose.yaml', 'Makefile', 'Procfile', 'netlify.toml', 'vercel.json', 'wrangler.toml', 'fly.toml', 'app.yaml', 'nixpacks.toml', 'Taskfile.yml', 'justfile'],
      },
    ],
  },
  {
    id: 'stories',
    title: 'Fixtures',
    description: 'Storybook stories, test fixtures, mock data and translation catalogues.',
    icon: 'stack',
    noun: 'story or fixture file',
    nounPlural: 'stories, fixtures & i18n files',
    shortNoun: 'fixture',
    shortNounPlural: 'fixtures',
    groups: [
      {
        id: 'stories',
        label: 'Storybook stories',
        description: 'Component stories and Storybook configuration.',
        patterns: ['*.stories.*', '*.story.*', '.storybook/', '__stories__/', 'stories/'],
      },
      {
        id: 'fixtures',
        label: 'Fixtures & mock data',
        description: 'Static data used by tests and demos.',
        patterns: ['__fixtures__/', 'fixtures/', 'fixture/', '__mocks__/', 'mocks/', '__data__/', 'testdata/', 'seeds/', 'seed/'],
      },
      {
        id: 'i18n',
        label: 'Translations',
        description: 'Localisation catalogues.',
        patterns: ['locales/', 'locale/', 'i18n/', 'translations/', 'lang/', '*.po', '*.pot', '*.mo', '*.xlf', '*.xliff', '*.arb', '*.strings', '*.stringsdict', 'messages.*.xlf', 'intl/'],
      },
    ],
  },
];

export const CATEGORY_IDS: readonly CategoryId[] = CATEGORIES.map((category) => category.id);

/** Switched on when nothing is stored: Tests alone, as in Geld. */
export const DEFAULT_CATEGORY_IDS: readonly CategoryId[] = ['tests'];

export function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && CATEGORY_IDS.some((id) => id === value);
}

export function categoryById(id: CategoryId): Category {
  const category = CATEGORIES.find((candidate) => candidate.id === id);
  if (category === undefined) throw new Error('[github-tweaks] unknown category ' + id);
  return category;
}

/** A built-in pattern group inside its category (`tests/unit`, `generated/lockfiles`): group ids are unique only within one. */
export type GroupKey = `${CategoryId}/${string}`;

export function groupKey(category: CategoryId, group: string): GroupKey {
  return `${category}/${group}`;
}

/** Whether `value` names a group this build knows. */
export function isGroupKey(value: unknown): value is GroupKey {
  if (typeof value !== 'string') return false;
  const slash = value.indexOf('/');
  const category = value.slice(0, slash);
  return slash !== -1 && isCategoryId(category) && categoryById(category).groups.some((group) => group.id === value.slice(slash + 1));
}

/** Every group key, in category order. */
export const GROUP_KEYS: readonly GroupKey[] = CATEGORIES.flatMap((category) => category.groups.map((group) => groupKey(category.id, group.id)));
