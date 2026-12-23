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
	const [pr, diff, diffstat, comments] = await Promise.all([
		get(base).then((r) => r.json()),
		get(`${base}/diff`).then((r) => r.text()),
		getAll(`${base}/diffstat?pagelen=100`),
		getAll(`${base}/comments?pagelen=100`),
	]);
	const json = (value) => JSON.stringify(value, null, 2);
	await Promise.all([
		writeFile(path.join(outDir, 'pr.json'), json(pr)),
		writeFile(path.join(outDir, 'diff.patch'), diff),
		writeFile(path.join(outDir, 'diffstat.json'), json(diffstat)),
		writeFile(path.join(outDir, 'comments.json'), json(comments)),
	]);
	return toPr(workspace, repo, pr);
}
