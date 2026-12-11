/**
 * One-time: seeds the testing repository's main branch and gives the reviewer account (TEST_USER in the credentials
 * file) write access, so it can merge. Run: pnpm e2e:setup
 */
import { loadCredentials } from './env.ts';
import { ensureBase, ensureReviewerAccess } from './github.ts';

const reviewer = loadCredentials().username;
const base = await ensureBase();
console.log('[e2e:setup] main at ' + base.slice(0, 7));
console.log('[e2e:setup] reviewer write access: ' + (await ensureReviewerAccess(reviewer)));
