/**
 * One-time: seeds the testing repository's main branch, gives the reviewer account (TEST_USER in the credentials file)
 * write access, so it can merge, and sets up the auto-merge and merge queue base branches with their rulesets. Run: pnpm e2e:setup
 */
import { loadCredentials } from './env.ts';
import { ensureAutoMergeBase, ensureBase, ensureQueueBases, ensureReviewerAccess } from './github.ts';

const reviewer = loadCredentials().username;
const base = await ensureBase();
console.log('[e2e:setup] main at ' + base.slice(0, 7));
console.log('[e2e:setup] reviewer write access: ' + (await ensureReviewerAccess(reviewer)));
console.log('[e2e:setup] auto-merge base and its ruleset: ' + (await ensureAutoMergeBase()));
console.log('[e2e:setup] merge queue bases and their rulesets: ' + (await ensureQueueBases()));
