// Read-only Bitbucket client. The credentials stay in this process and are never given to an agent.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mentionsKey } from './lib.mjs';

const API = 'https://api.bitbucket.org/2.0/repositories';

export const hasCredentials = () => Boolean(process.env.BITBUCKET_EMAIL && process.env.BITBUCKET_API_TOKEN);

async function get(url) {
	if (!hasCredentials()) throw new Error('BITBUCKET_EMAIL and BITBUCKET_API_TOKEN must be exported before starting the dashboard.');
	if (new URL(url).origin !== 'https://api.bitbucket.org') throw new Error('Unexpected Bitbucket URL.');
	const auth = Buffer.from(`${process.env.BITBUCKET_EMAIL}:${process.env.BITBUCKET_API_TOKEN}`).toString('base64');
	const res = await fetch(url, { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(60_000) });
	if (res.ok) return res;
	const hint = { 401: 'check your API token', 403: 'no access', 404: 'not found, or no access' }[res.status] || 'request failed';
	throw new Error(`Bitbucket returned ${res.status} (${hint}).`);
}

async function getAll(url) {
	const values = [];
	for (let next = url; next; ) {
		const page = await (await get(next)).json();
		values.push(...page.values);
		next = page.next;
	}
	return values;
}

const toPr = (workspace, repo, d) => ({
	workspace,
	repo,
	id: d.id,
	url: `https://bitbucket.org/${workspace}/${repo}/pull-requests/${d.id}`,
	title: d.title,
	author: d.author?.display_name || 'Unknown',
	state: d.state,
	source: d.source.branch.name,
	dest: d.destination.branch.name,
	commit: d.source.commit?.hash || null,
});

const sameCommit = (a, b) => Boolean(a && b) && (a.startsWith(b) || b.startsWith(a));

/**
 * The newest commit of a PR. For an open PR this is the head of its branch, because Bitbucket can
 * take a while to add a pushed commit to the PR itself. `pinned` is true when it came from the branch.
 */
async function newestCommit(workspace, repo, d) {
	const base = `${API}/${workspace}/${repo}`;
	const inRepo = d.source.repository?.full_name?.toLowerCase() === `${workspace}/${repo}`.toLowerCase();
	if (d.state === 'OPEN' && inRepo) {
		const branch = await get(`${base}/refs/branches/${encodeURIComponent(d.source.branch.name)}`).then((r) => r.json()).catch(() => null);
		if (branch?.target?.hash) return { commit: branch.target.hash.slice(0, 12), commitDate: branch.target.date, pinned: true };
	}
	const commit = d.source.commit?.hash || null;
	return { commit, commitDate: commit && (await commitDate(workspace, repo, commit)), pinned: false };
}

const commitDate = (workspace, repo, commit) =>
	get(`${API}/${workspace}/${repo}/commit/${commit}`).then((r) => r.json()).then((c) => c.date, () => null);

/** Compares the commit a review covered with the newest one on the PR. */
export async function checkForNewCommits({ workspace, repo, id, commit, commitDate: known }) {
	const d = await (await get(`${API}/${workspace}/${repo}/pullrequests/${id}`)).json();
	const newest = await newestCommit(workspace, repo, d);
	const changed = Boolean(newest.commit) && !sameCommit(newest.commit, commit);
	return {
		changed,
		commit: newest.commit,
		commitDate: newest.commitDate,
		// Reviews saved by older versions have no date.
		reviewedDate: known || (changed ? await commitDate(workspace, repo, commit) : newest.commitDate),
	};
}

export async function getPr({ workspace, repo, id }) {
	return toPr(workspace, repo, await (await get(`${API}/${workspace}/${repo}/pullrequests/${id}`)).json());
}

export async function findPrsByJiraKey(workspace, repos, key) {
	const q = encodeURIComponent(`(source.branch.name ~ "${key}" OR title ~ "${key}")`);
	const states = ['OPEN', 'MERGED', 'DECLINED'].map((s) => `state=${s}`).join('&');
	const perRepo = await Promise.all(
		repos.map(async (repo) => {
			const values = await getAll(`${API}/${workspace}/${repo}/pullrequests?pagelen=50&${states}&q=${q}`);
			return values.map((d) => toPr(workspace, repo, d));
		}),
	);
	return perRepo
		.flat()
		.filter((pr) => mentionsKey(pr.source, key) || mentionsKey(pr.title, key))
		.sort((a, b) => (b.state === 'OPEN') - (a.state === 'OPEN') || b.id - a.id);
}

/** Writes the same four files the skills' own `bb.sh fetch` produces. */
export async function downloadPr({ workspace, repo, id }, outDir) {
	const base = `${API}/${workspace}/${repo}/pullrequests/${id}`;
	const pr = await (await get(base)).json();
	const { commit, commitDate, pinned } = await newestCommit(workspace, repo, pr);
	// Asking for this exact commit keeps the diff and the checked-out source on the same version.
	const spec = pinned && pr.destination.commit?.hash && `${commit}..${pr.destination.commit.hash}`;
	const repoUrl = `${API}/${workspace}/${repo}`;
	const [diff, diffstat, comments] = await Promise.all([
		get(spec ? `${repoUrl}/diff/${spec}?topic=true` : `${base}/diff`).then((r) => r.text()),
		getAll(spec ? `${repoUrl}/diffstat/${spec}?topic=true&pagelen=100` : `${base}/diffstat?pagelen=100`),
		getAll(`${base}/comments?pagelen=100`),
	]);
	const listed = pr.source.commit?.hash;
	const ahead = Boolean(listed) && !sameCommit(commit, listed);
	if (ahead) pr.source.commit = { type: 'commit', hash: commit };
	const json = (value) => JSON.stringify(value, null, 2);
	await Promise.all([
		writeFile(path.join(outDir, 'pr.json'), json(pr)),
		writeFile(path.join(outDir, 'diff.patch'), diff),
		writeFile(path.join(outDir, 'diffstat.json'), json(diffstat)),
		writeFile(path.join(outDir, 'comments.json'), json(comments)),
	]);
	return { pr: { ...toPr(workspace, repo, pr), commit, commitDate }, replaced: ahead ? listed : null };
}
