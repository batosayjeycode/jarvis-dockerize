#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkForNewCommits, findPrsByJiraKey, getPr, hasCredentials } from './bitbucket.mjs';
import { loadConfig, missingClones } from './config.mjs';
import { parseLink } from './lib.mjs';
import { codeVersion } from './rules.mjs';
import { listSkills } from './skills.mjs';
import { TaskManager } from './tasks.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const HOME = os.homedir();
const PORT = Number(process.env.REVIEW_DASHBOARD_PORT) || 4747;
const MAX_LIMIT = 6;
const expand = (p) => p.replace(/^~(?=\/)/, HOME);

// Config and instructions are read once, so a later git pull only takes full effect after a restart.
const loadedCode = await codeVersion(HERE);

let config;
try {
	config = loadConfig(HERE, ROOT, HOME);
} catch (error) {
	console.error(error.message);
	process.exit(1);
}
const reviewNames = new Set(Object.values(config.repos).map((r) => r.skill));

const manager = new TaskManager({
	// Outside the repo, so worktrees never show up in git status, nodemon or Docker mounts.
	// Another port gets its own folder, because two servers must never manage the same tasks.
	dataDir: expand(process.env.REVIEW_DASHBOARD_DATA || `~/.cache/jarvis-review-dashboard${PORT === 4747 ? '' : `-${PORT}`}`),
	projectRoot: ROOT,
	memoryDir: path.join(HOME, '.claude/projects', ROOT.replace(/[^a-zA-Z0-9]/g, '-'), 'memory'),
	// Everything that decides how a PR is judged.
	rulePaths: [...[...reviewNames].map((name) => `.claude/skills/${name}`), 'review-dashboard/config.json', 'review-dashboard/tasks.mjs'],
	needsRestart: async () => (await codeVersion(HERE)) !== loadedCode,
	repos: config.repos,
	model: config.model,
	effort: config.effort,
	limit: 3,
	claudeBin: process.env.CLAUDE_BIN || 'claude',
});

class BadRequest extends Error {}

/** Creates tasks for every link in `input`. Jira tickets with several PRs come back as choices. */
async function submit({ skill: requested, input }) {
	if (typeof input !== 'string' || !input.trim() || input.length > 10_000) throw new BadRequest('Paste at least one link.');
	const skills = await listSkills(ROOT, HOME, reviewNames);
	const result = { created: [], choices: [], errors: [] };

	const picked = requested === 'auto' ? null : skills.find((s) => s.name === requested);
	if (requested !== 'auto' && !picked) throw new BadRequest('That skill is no longer installed.');
	if (picked && !picked.review) {
		// Other skills take their input as it is, and have no PR to prepare.
		result.created.push(await manager.create({ skill: picked, input: input.trim().replace(/\s+/g, ' ') }));
		return result;
	}

	const queue = async (pr) => {
		const expected = config.repos[pr.repo]?.skill;
		if (!picked && !expected) throw new Error(`No skill is mapped to ${pr.repo}. Pick one, or add the repo to config.json.`);
		if (picked && expected && reviewNames.has(picked.name) && expected !== picked.name) {
			throw new Error(`${pr.repo} is reviewed with ${expected}. Pick that skill or Auto.`);
		}
		const skill = picked || skills.find((s) => s.name === expected);
		if (!skill) throw new Error(`The ${expected} skill is not installed.`);
		if (manager.findActive(skill.name, pr.url)) throw new Error('This PR is already queued or running.');
		result.created.push(await manager.create({ skill, pr, input: pr.url }));
	};

	for (const token of new Set(input.split(/[\s,]+/).filter(Boolean))) {
		try {
			const link = parseLink(token);
			if (!link) throw new Error('Not a Bitbucket PR link, Jira link or Jira key.');
			if (link.type === 'pr') {
				if (link.workspace.toLowerCase() !== config.workspace.toLowerCase()) throw new Error(`Only PRs in ${config.workspace} are supported.`);
				await queue(await getPr({ ...link, workspace: config.workspace }));
				continue;
			}
			const repos = Object.keys(config.repos).filter((r) => !picked || !reviewNames.has(picked.name) || config.repos[r].skill === picked.name);
			const prs = await findPrsByJiraKey(config.workspace, repos, link.key);
			if (!prs.length) throw new Error(`No PR mentions ${link.key} in ${repos.join(', ')}.`);
			if (prs.length === 1 && prs[0].state === 'OPEN') await queue(prs[0]);
			else result.choices.push({ key: link.key, prs });
		} catch (error) {
			result.errors.push({ token, message: error.message });
		}
	}
	return result;
}

const streams = new Set();
manager.on('event', (event) => {
	const data = `data: ${JSON.stringify(event)}\n\n`;
	for (const res of streams) res.write(data);
});
setInterval(() => streams.forEach((res) => res.write(': ping\n\n')), 25_000).unref();

const STATIC = {
	'/': ['index.html', 'text/html'],
	'/app.js': ['app.js', 'text/javascript'],
	'/markdown.js': ['markdown.js', 'text/javascript'],
	'/share.js': ['share.js', 'text/javascript'],
	'/style.css': ['style.css', 'text/css'],
};

async function readBody(req) {
	if (!req.headers['content-type']?.startsWith('application/json')) throw new BadRequest('Expected JSON.');
	let body = '';
	for await (const chunk of req) {
		body += chunk;
		if (body.length > 100_000) throw new BadRequest('Request is too large.');
	}
	try {
		return JSON.parse(body) ?? {};
	} catch {
		throw new BadRequest('Invalid JSON.');
	}
}

const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);

async function handle(req, res) {
	const send = (status, value) => {
		res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
		res.end(JSON.stringify(value));
	};
	// Blocks DNS rebinding and requests made by other websites open in the browser.
	const origin = req.headers.origin;
	if (!ALLOWED_HOSTS.has(req.headers.host) || (origin && !ALLOWED_HOSTS.has(origin.replace(/^http:\/\//, '')))) {
		return send(403, { error: 'Forbidden' });
	}
	const { pathname } = new URL(req.url, 'http://localhost');
	const route = `${req.method} ${pathname}`;

	if (req.method === 'GET' && Object.hasOwn(STATIC, pathname)) {
		const [file, type] = STATIC[pathname];
		res.writeHead(200, {
			'Content-Type': `${type}; charset=utf-8`,
			'Cache-Control': 'no-cache',
			'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
		});
		return res.end(await readFile(path.join(HERE, 'public', file)));
	}
	if (route === 'GET /api/state') {
		const skills = await listSkills(ROOT, HOME, reviewNames);
		return send(200, {
			tasks: manager.list(),
			skills: skills.map(({ name, description, scope, review }) => ({ name, description, scope, review })),
			limit: manager.limit,
			maxLimit: MAX_LIMIT,
			credentials: hasCredentials(),
		});
	}
	if (route === 'GET /api/rules') return send(200, await manager.rulesStatus());
	if (route === 'GET /api/events') {
		res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
		res.write(': connected\n\n');
		streams.add(res);
		req.on('close', () => streams.delete(res));
		return;
	}
	if (route === 'POST /api/tasks') return send(200, await submit(await readBody(req)));
	if (route === 'POST /api/limit') {
		const { limit } = await readBody(req);
		if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new BadRequest(`Choose 1 to ${MAX_LIMIT}.`);
		manager.setLimit(limit);
		return send(200, { limit });
	}

	const [, id, action] = pathname.match(/^\/api\/tasks\/([\w-]+)(?:\/(cancel|retry|latest))?$/) || [];
	const task = id && manager.get(id);
	if (!task) return send(404, { error: 'Not found' });
	if (req.method === 'GET' && !action) return send(200, { task, log: manager.log(id), report: await manager.report(id) });
	if (req.method === 'GET' && action === 'latest' && task.pr?.commit) {
		return send(200, await checkForNewCommits(task.pr).catch((error) => ({ error: error.message })));
	}
	if (req.method === 'POST' && (action === 'cancel' || action === 'retry')) {
		await readBody(req);
		if (action === 'cancel') {
			await manager.cancel(id);
			return send(200, {});
		}
		if (task.pr && manager.findActive(task.skill, task.pr.url)) throw new BadRequest('This PR is already queued or running.');
		// Looked up again, because an older task may point at a personal copy of a shared skill.
		const skill = (await listSkills(ROOT, HOME, reviewNames)).find((s) => s.name === task.skill);
		if (!skill) throw new BadRequest('That skill is no longer installed.');
		return send(200, await manager.create({ skill, pr: task.pr, input: task.input }));
	}
	if (req.method === 'DELETE' && !action) {
		await manager.remove(id);
		return send(200, {});
	}
	return send(405, { error: 'Method not allowed' });
}

const server = http.createServer((req, res) => {
	handle(req, res).catch((error) => {
		const bad = error instanceof BadRequest;
		if (!bad) console.error(error);
		if (!res.headersSent) res.writeHead(bad ? 400 : 500, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: bad ? error.message : 'Something went wrong. Check the dashboard terminal.' }));
	});
});
server.on('error', (error) => {
	console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Is the dashboard already running? Set REVIEW_DASHBOARD_PORT to use another.` : error);
	process.exit(1);
});

// Bind first: a second copy must exit before load() marks the first copy's running tasks as interrupted.
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
await manager.load();
console.log(`Review dashboard: http://localhost:${PORT}`);
if (!hasCredentials()) console.warn('BITBUCKET_EMAIL and BITBUCKET_API_TOKEN are not set, so PRs cannot be fetched.');

for (const [repo, { clone }] of missingClones(config)) {
	console.warn(`No clone of ${repo} at ${clone}, so its reviews will only see the diff. Set the path in review-dashboard/config.local.json.`);
}

const rules = await manager.rulesStatus();
if (rules.error) console.warn(`Could not check for newer review rules: ${rules.error}`);
if (rules.behind) console.warn('Your review rules are out of date. Run git pull in this project before reviewing.');
if (rules.edited) console.warn('Your review rules have local changes that are not pushed, so results may differ from your team.');

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, async () => {
		if (stopping) return;
		stopping = true;
		console.log('\nStopping reviews and removing worktrees...');
		await manager.close();
		process.exit(0);
	});
}
