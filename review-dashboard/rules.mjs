// Keeps reviews on the team's shared rules: isolates runs from personal setup, and tells which rules were used.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { git, serialized } from './worktrees.mjs';

/**
 * CLI arguments that leave out personal settings, skills, plugins and hooks.
 * `project` also covers every folder above the run, and runs live under the home folder, so
 * ~/.claude/CLAUDE.md would still load as a project file unless it is excluded by path.
 */
export function isolationArgs(dataDir) {
	const claudeMdExcludes = [];
	for (const start of new Set([path.resolve(dataDir), realpathSync(dataDir)])) {
		for (let dir = start; ; dir = path.dirname(dir)) {
			for (const file of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', '.claude/CLAUDE.md', '.claude/rules/**']) claudeMdExcludes.push(path.join(dir, file));
			if (dir === path.dirname(dir)) break;
		}
	}
	return ['--setting-sources', 'project', '--settings', JSON.stringify({ claudeMdExcludes })];
}

/** A short id for the skill's files plus `extra`. The same rules give the same id on every machine. */
export async function rulesVersion(skillDir, extra) {
	const hash = createHash('sha256').update(JSON.stringify(extra));
	const files = (await readdir(skillDir, { recursive: true, withFileTypes: true }))
		.filter((f) => f.isFile() && !f.name.startsWith('.'))
		.map((f) => path.join(f.parentPath, f.name));
	const entries = files.map((file) => [path.relative(skillDir, file).split(path.sep).join('/'), file]).sort(([a], [b]) => (a < b ? -1 : 1));
	for (const [name, file] of entries) hash.update(`\0${name}\0`).update(await readFile(file));
	return hash.digest('hex').slice(0, 8);
}

/** Identifies the dashboard code and config on disk. It differs from the value at startup when a restart is needed. */
export async function codeVersion(dir) {
	const hash = createHash('sha256');
	const files = (await readdir(dir)).filter((f) => f === 'config.json' || (f.endsWith('.mjs') && f !== 'test.mjs')).sort();
	for (const name of files) hash.update(`\0${name}\0`).update(await readFile(path.join(dir, name)));
	return hash.digest('hex');
}

const QUICK = { timeout: 20_000 };
const runner = (root) => async (...args) => (await git(root, args, QUICK)).stdout.trim();
const reason = (error) => (error.stderr || error.message).trim().split('\n')[0];

/** The newest commit on the branch this checkout tracks. It is fetched if needed, without changing any refs. */
async function remoteCommit(run) {
	const branch = await run('symbolic-ref', '--short', 'HEAD').catch(() => { throw new Error('no branch is checked out'); });
	const [remote, ref] = await Promise.all(['remote', 'merge'].map((key) => run('config', `branch.${branch}.${key}`)))
		.catch(() => { throw new Error(`the branch ${branch} does not track a remote branch`); });
	const [commit] = (await run('ls-remote', '--exit-code', remote, ref)).split(/\s/);
	const present = await run('cat-file', '-e', `${commit}^{commit}`).then(() => true, () => false);
	if (!present) await run('fetch', '--no-tags', '--no-auto-gc', '--no-write-fetch-head', '--refmap=', remote, ref);
	return commit;
}

/**
 * Fast-forwards this checkout to the branch it tracks. Does nothing if that could touch someone's work:
 * uncommitted changes, or local commits that the remote does not have alongside newer remote ones.
 */
export function updateProject(root) {
	return serialized(root, async () => {
		const run = runner(root);
		try {
			const commit = await remoteCommit(run);
			const log = await run('log', '--format=%h %s', `HEAD..${commit}`);
			if (!log) return { commits: [] };
			if (await run('status', '--porcelain', '--untracked-files=no')) return { skipped: 'it has uncommitted changes. Commit or stash them, then run git pull.' };
			if (Number(await run('rev-list', '--count', `${commit}..HEAD`))) return { skipped: 'it has local commits as well as newer ones on the remote. Run git pull yourself.' };
			await run('merge', '--ff-only', '--no-autostash', '--quiet', commit);
			return { commits: log.split('\n') };
		} catch (error) {
			return { skipped: reason(error) };
		}
	});
}

/**
 * Compares the rules in `paths` with the branch this checkout tracks, without changing any refs.
 * `behind` counts newer commits to them on the remote; `edited` means they have local changes that are not pushed.
 */
export function checkRules(root, paths) {
	return serialized(root, async () => {
		const run = runner(root);
		try {
			const commit = await remoteCommit(run);
			const behind = Number(await run('rev-list', '--count', `HEAD..${commit}`, '--', ...paths));
			const base = await run('merge-base', 'HEAD', commit);
			const changed = await run('diff', '--name-only', base, '--', ...paths);
			const untracked = await run('ls-files', '--others', '--exclude-standard', '--', ...paths);
			return { behind, edited: Boolean(changed || untracked) };
		} catch (error) {
			return { error: reason(error) };
		}
	});
}
