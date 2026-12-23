// Git access. All operations on one clone run one at a time, so parallel reviews never race on its locks.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const queues = new Map();

export function serialized(clone, job) {
	const result = (queues.get(clone) || Promise.resolve()).then(job);
	queues.set(clone, result.catch(() => {}));
	return result;
}

export const git = (clone, args, { timeout = 180_000 } = {}) =>
	run('git', ['-C', clone, ...args], {
		timeout,
		maxBuffer: 16 * 1024 * 1024,
		env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
	});

/**
 * Checks out `commit` in a detached worktree. The empty refmap and --no-write-fetch-head mean the
 * clone's branches, remote-tracking refs and FETCH_HEAD are all left exactly as they were.
 */
export function addWorktree(clone, dir, { source, commit }) {
	return serialized(clone, async () => {
		const present = await git(clone, ['cat-file', '-e', `${commit}^{commit}`]).then(() => true, () => false);
		if (!present) {
			await git(clone, ['fetch', '--no-tags', '--no-auto-gc', '--no-write-fetch-head', '--refmap=', 'origin', `refs/heads/${source}`]);
		}
		// Hooks are disabled so that a clone's post-checkout hook cannot run here.
		await git(clone, ['-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '--detach', dir, commit]);
	});
}

export function removeWorktree(clone, dir) {
	return serialized(clone, () => git(clone, ['worktree', 'remove', '--force', dir]));
}
