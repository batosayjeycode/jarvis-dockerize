import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkForNewCommits, downloadPr } from './bitbucket.mjs';
import { loadConfig, missingClones } from './config.mjs';
import { mentionsKey, parseLink, parseSkill, summarizeReport } from './lib.mjs';
import { parse } from './public/markdown.js';
import { extractComments, extractKnowledge, shareText } from './public/share.js';
import { checkRules, codeVersion, isolationArgs, rulesVersion, updateProject } from './rules.mjs';
import { installSkill, listSkills } from './skills.mjs';
import { addWorktree, removeWorktree } from './worktrees.mjs';

test('parseLink recognises PRs, Jira links and keys', () => {
	assert.deepEqual(parseLink('https://bitbucket.org/Sociolla/jarvis-api/pull-requests/5348/diff#x'), { type: 'pr', workspace: 'Sociolla', repo: 'jarvis-api', id: 5348 });
	const jira = { type: 'jira', key: 'DE-12386' };
	assert.deepEqual(parseLink('https://new-sociolla.atlassian.net/browse/DE-12386?focusedId=1'), jira);
	assert.deepEqual(parseLink('https://new-sociolla.atlassian.net/jira/software/projects/DE/boards/1?selectedIssue=DE-12386'), jira);
	assert.deepEqual(parseLink('de-12386'), jira);
	for (const bad of ['hello', 'https://evil.com/browse/DE-1', 'https://bitbucket.org.evil.com/a/b/pull-requests/1', '--flag']) assert.equal(parseLink(bad), null);
});

test('mentionsKey does not match a longer ticket number', () => {
	assert.ok(mentionsKey('users/andy/DE-123-uat', 'DE-123'));
	assert.ok(!mentionsKey('users/andy/DE-1234-uat', 'DE-123'));
	assert.ok(!mentionsKey('CODE-123', 'DE-123'));
});

test('parseSkill reads frontmatter and falls back to the file name', () => {
	assert.deepEqual(parseSkill('---\nname: x\ndescription: "Does: things"\n---\nbody', 'f'), { name: 'x', description: 'Does: things' });
	assert.deepEqual(parseSkill('no frontmatter', 'f'), { name: 'f', description: '' });
});

test('summarizeReport counts findings, not every emoji', () => {
	const report = '🔴 1. `a.js:1` broken\n**🟡 2. x**\n### 🟡 3. y\nNo 🔴 here\n**Suggested verdict:** Approve after fixes (see 1)';
	assert.deepEqual(summarizeReport(report), { blockers: 1, warnings: 2, nits: 0, verdict: 'Approve after fixes' });
});

test('extractComments reads both comment styles and drops the internal analysis', () => {
	const report = [
		'🟡 1. `a.js:1` and `b.js:2` — claim', '', '**Why:**', '- secret analysis', '', '**Comment:**', '> First line', '> ', '> second "line"', '', 'Internal note.', '',
		'🔵 2. `c.js:3`: the `x` claim', '   **Why:** more analysis', '   **Comment:** "nit: use this:', '   ```js', '   if (x) {', '       y();', '   }', '   ```"', '',
		'### 🔴 3. `d.js:4` — claim', 'Why: no comment here', '',
		'**Looks good:**', '- "nice"', 'Suggested verdict: Approve',
	].join('\n');
	const { findings, comments } = extractComments(report);
	assert.equal(findings, 3);
	assert.deepEqual(comments, [
		{ severity: '🟡', location: '`a.js:1` and `b.js:2`', text: 'First line\n\nsecond "line"' },
		{ severity: '🔵', location: '`c.js:3`', text: 'nit: use this:\n```js\nif (x) {\n    y();\n}\n```' },
	]);
	const text = shareText({ repo: 'r', id: 7, title: 't', url: 'u' }, comments);
	assert.ok(text.startsWith('r PR #7: t\nu\n\n1. 🟡 `a.js:1`'));
	assert.ok(!/analysis|Internal|nice/.test(text));
});

test('markdown keeps HTML as text and only links http(s)', () => {
	const tree = JSON.stringify(parse('<img src=x onerror=alert(1)> [a](javascript:alert(1))'));
	assert.ok(!/"tag":"(img|a)"/.test(tree));
});

test('markdown always terminates and handles nesting', () => {
	const [list, pre] = parse('1. one\n   - nested\n\n   ```js\n   a\n   ```\n2. two\n\n```\nunclosed');
	assert.equal(list.children.length, 2);
	assert.equal(pre.tag, 'pre');
	for (const odd of ['|', '- ', '  - a\n- b', '>', '# ', '```', '1.\n2.', '| a |\n|---|', '\t- x\n\n\t\ty']) parse(odd);
});

test('project skills and commands are found, installed for a run, and overridden by personal ones', async () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const add = (...parts) => {
		const file = path.join(root, ...parts);
		mkdirSync(path.dirname(file), { recursive: true });
		writeFileSync(file, 'body');
	};
	try {
		add('project/.claude/skills/review-pr-a/SKILL.md');
		add('project/.claude/skills/review-pr-a/references/list.md');
		add('project/.claude/skills/review-pr-b/SKILL.md');
		add('project/.claude/commands/other.md');
		add('home/.claude/skills/review-pr-b/SKILL.md');
		const skills = await listSkills(path.join(root, 'project'), path.join(root, 'home'), new Set());
		assert.deepEqual(skills.map((s) => [s.name, s.scope, s.review]), [['review-pr-a', 'project', true], ['review-pr-b', 'user', true], ['other', 'project', false]]);
		const shared = await listSkills(path.join(root, 'project'), path.join(root, 'home'), new Set(['review-pr-b']));
		assert.equal(shared.find((s) => s.name === 'review-pr-b').scope, 'project');
		await installSkill(skills[0], path.join(root, 'run'));
		await installSkill(skills[2], path.join(root, 'run'));
		for (const file of ['skills/review-pr-a/SKILL.md', 'skills/review-pr-a/references/list.md', 'commands/other.md']) assert.ok(existsSync(path.join(root, 'run/.claude', file)));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('config.local.json overrides clone paths only, and mistakes are explained', () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const write = (name, value) => writeFileSync(path.join(root, name), typeof value === 'string' ? value : JSON.stringify(value));
	const load = () => loadConfig(root, '/work/project', '/home/me');
	try {
		write('config.json', { model: 'shared', effort: 'high', repos: { a: { skill: 's', clone: 'backend' }, b: { skill: 's', clone: '../other/b' }, c: { skill: 's', clone: 'c' } } });
		const clones = () => Object.values(load().repos).map((r) => r.clone);
		assert.deepEqual(clones(), ['/work/project/backend', '/work/other/b', '/work/project/c']);
		write('config.local.json', { model: 'mine', clones: { b: '~/b', c: root } });
		assert.deepEqual(clones(), ['/work/project/backend', '/home/me/b', root]);
		assert.equal(load().model, 'shared');
		mkdirSync(path.join(root, '.git'));
		assert.deepEqual(missingClones(load()).map(([repo]) => repo), ['a', 'b']);
		write('config.local.json', { clones: { typo: '/x' } });
		assert.throws(load, /Unknown repo "typo".*a, b, c/);
		write('config.local.json', '{ bad');
		assert.throws(load, /Could not read config\.local\.json/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('reviews use the branch head when the PR is behind, and later commits are noticed', async () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const { fetch } = globalThis;
	const env = { ...process.env };
	Object.assign(process.env, { BITBUCKET_EMAIL: 'e', BITBUCKET_API_TOKEN: 't' });
	const OLD = 'aaaaaaaaaaaa';
	const NEW = 'bbbbbbbbbbbb';
	let state = 'OPEN';
	let head = `${NEW}${'0'.repeat(28)}`;
	let urls = [];
	globalThis.fetch = async (url) => {
		const p = url.replace('https://api.bitbucket.org/2.0/repositories/W/r', '');
		urls.push(p);
		if (p === '/pullrequests/1') {
			return Response.json({ id: 1, title: 't', state, source: { branch: { name: 'f/x' }, commit: { hash: OLD }, repository: { full_name: 'W/r' } }, destination: { branch: { name: 'uat' }, commit: { hash: 'dddddddddddd' } } });
		}
		if (p === '/refs/branches/f%2Fx') return head ? Response.json({ target: { hash: head, date: 'new-date' } }) : new Response('', { status: 404 });
		if (p.startsWith('/commit/')) return Response.json({ date: 'old-date' });
		return /\/diff(\/|$)/.test(p.split('?')[0]) ? new Response('diff') : Response.json({ values: [] });
	};
	const pr = { workspace: 'W', repo: 'r', id: 1 };
	try {
		const ahead = await downloadPr(pr, root);
		assert.deepEqual([ahead.pr.commit, ahead.pr.commitDate, ahead.replaced], [NEW, 'new-date', OLD]);
		assert.ok(urls.includes(`/diff/${NEW}..dddddddddddd?topic=true`));
		assert.equal(JSON.parse(readFileSync(path.join(root, 'pr.json'), 'utf8')).source.commit.hash, NEW);

		assert.deepEqual(await checkForNewCommits({ ...pr, commit: OLD }), { changed: true, commit: NEW, commitDate: 'new-date', reviewedDate: 'old-date' });
		assert.equal((await checkForNewCommits({ ...pr, commit: NEW })).changed, false);

		// A merged PR ignores its branch, and a missing branch falls back to the PR's own commit.
		for (const setup of [() => { state = 'MERGED'; }, () => { state = 'OPEN'; head = null; }]) {
			setup();
			urls = [];
			const plain = await downloadPr(pr, root);
			assert.deepEqual([plain.pr.commit, plain.pr.commitDate, plain.replaced], [OLD, 'old-date', null]);
			assert.ok(urls.includes('/pullrequests/1/diff'));
		}
	} finally {
		globalThis.fetch = fetch;
		process.env = env;
		rmSync(root, { recursive: true, force: true });
	}
});

test('parallel worktrees on one clone all succeed and leave its refs alone', async () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
	try {
		const origin = path.join(root, 'origin');
		const clone = path.join(root, 'clone');
		execFileSync('git', ['init', '-q', '-b', 'uat', origin]);
		git(origin, 'commit', '-q', '--allow-empty', '-m', 'base');
		execFileSync('git', ['clone', '-q', origin, clone]);
		const prs = Array.from({ length: 5 }, (_, i) => {
			git(origin, 'checkout', '-q', '-b', `pr-${i}`, 'uat');
			writeFileSync(path.join(origin, 'file.txt'), String(i));
			git(origin, 'add', '.');
			git(origin, 'commit', '-q', '-m', `pr ${i}`);
			return { source: `pr-${i}`, commit: git(origin, 'rev-parse', '--short=12', 'HEAD') };
		});
		const snapshot = () => [git(clone, 'for-each-ref'), git(clone, 'status', '--porcelain'), existsSync(path.join(clone, '.git/FETCH_HEAD'))].join('\n');
		const before = snapshot();
		const dirs = prs.map((_, i) => path.join(root, `task-${i}`, 'src'));
		await Promise.all(prs.map((pr, i) => addWorktree(clone, dirs[i], pr)));
		dirs.forEach((dir, i) => assert.ok(git(dir, 'rev-parse', 'HEAD').startsWith(prs[i].commit)));
		await Promise.all(dirs.map((dir) => removeWorktree(clone, dir)));
		assert.equal(git(clone, 'worktree', 'list').split('\n').length, 1);
		assert.equal(snapshot(), before);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('the rules version depends on content only, not on the machine', async () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const write = (name, text) => {
		mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		writeFileSync(path.join(root, name), text);
	};
	try {
		for (const dir of ['a', 'b']) {
			write(`${dir}/SKILL.md`, 'x');
			write(`${dir}/references/list.md`, 'y');
		}
		write('b/.DS_Store', 'noise');
		const version = await rulesVersion(path.join(root, 'a'), ['model']);
		assert.equal(await rulesVersion(path.join(root, 'b'), ['model']), version);
		assert.notEqual(await rulesVersion(path.join(root, 'a'), ['other']), version);
		write('b/references/list.md', 'changed');
		assert.notEqual(await rulesVersion(path.join(root, 'b'), ['model']), version);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('reviews leave out CLAUDE.md files above the run, but not the ones inside it', () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	try {
		const args = isolationArgs(root);
		assert.deepEqual(args.slice(0, 2), ['--setting-sources', 'project']);
		const { claudeMdExcludes } = JSON.parse(args[3]);
		assert.ok(claudeMdExcludes.includes(path.join(path.dirname(root), '.claude/CLAUDE.md')));
		assert.ok(claudeMdExcludes.includes('/CLAUDE.md'));
		assert.ok(claudeMdExcludes.every((p) => !p.startsWith('**')));
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('checkRules reports newer and local rule changes, and leaves refs alone', async () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
	const origin = path.join(root, 'origin');
	const clone = path.join(root, 'clone');
	const commit = (file, text) => {
		writeFileSync(path.join(origin, file), text);
		git(origin, 'add', '.');
		git(origin, 'commit', '-q', '-m', file);
	};
	const check = () => checkRules(clone, ['rules']);
	try {
		execFileSync('git', ['init', '-q', '-b', 'main', origin]);
		mkdirSync(path.join(origin, 'rules'));
		commit('rules/a.md', '1');
		execFileSync('git', ['clone', '-q', origin, clone]);
		assert.deepEqual(await check(), { behind: 0, edited: false });
		commit('other.md', 'not a rule');
		assert.deepEqual(await check(), { behind: 0, edited: false });
		commit('rules/a.md', '2');
		const refs = git(clone, 'for-each-ref');
		assert.deepEqual(await check(), { behind: 1, edited: false });
		assert.equal(git(clone, 'for-each-ref'), refs);
		writeFileSync(path.join(clone, 'rules/new.md'), 'x');
		assert.deepEqual(await check(), { behind: 1, edited: true });
		git(clone, 'checkout', '-q', '-b', 'local-only');
		assert.match((await check()).error, /local-only does not track/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('codeVersion changes with the code and config, not with tests or local paths', async () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const write = (name, text) => writeFileSync(path.join(root, name), text);
	try {
		write('config.json', '1');
		write('tasks.mjs', '1');
		const before = await codeVersion(root);
		write('test.mjs', 'x');
		write('config.local.json', 'x');
		assert.equal(await codeVersion(root), before);
		write('config.json', '2');
		assert.notEqual(await codeVersion(root), before);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('updateProject fast-forwards, and never touches local work', async () => {
	const root = mkdtempSync(path.join(os.tmpdir(), 'review-dashboard-'));
	const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
	const origin = path.join(root, 'origin');
	const clone = path.join(root, 'clone');
	const commit = (dir, file, text) => {
		writeFileSync(path.join(dir, file), text);
		git(dir, 'add', '.');
		git(dir, 'commit', '-q', '-m', `${file} ${text}`);
	};
	const head = (dir) => git(dir, 'rev-parse', 'HEAD');
	const unchanged = async (expected) => {
		const before = [head(clone), git(clone, 'status', '--porcelain')];
		assert.match((await updateProject(clone)).skipped, expected);
		assert.deepEqual([head(clone), git(clone, 'status', '--porcelain')], before);
	};
	try {
		execFileSync('git', ['init', '-q', '-b', 'main', origin]);
		commit(origin, 'a', '1');
		execFileSync('git', ['clone', '-q', origin, clone]);
		assert.deepEqual(await updateProject(clone), { commits: [] });

		commit(origin, 'a', '2');
		writeFileSync(path.join(clone, 'untracked'), 'mine');
		const { commits } = await updateProject(clone);
		assert.equal(commits.length, 1);
		assert.match(commits[0], /a 2$/);
		assert.equal(head(clone), head(origin));

		commit(origin, 'untracked', 'theirs');
		await unchanged(/untracked/);
		assert.equal(readFileSync(path.join(clone, 'untracked'), 'utf8'), 'mine');
		rmSync(path.join(clone, 'untracked'));

		writeFileSync(path.join(clone, 'a'), 'edited');
		await unchanged(/uncommitted changes/);
		git(clone, 'checkout', '-q', 'a');

		commit(clone, 'b', 'mine');
		await unchanged(/local commits/);
		git(clone, 'remote', 'set-url', 'origin', path.join(root, 'missing'));
		await unchanged(/./);
		git(clone, 'checkout', '-q', '--detach');
		await unchanged(/no branch/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test('extractKnowledge reads only the suggested entries, and they stay out of shared comments', () => {
	const entry = '## A fact\n\nDetail. (2026-12-24, DE-1)\n\n- **Check:** x';
	const report = [
		'🟡 1. `a.js:1` — claim', '**Comment:**', '> Fix this', '```js', 'code()', '```', 'Suggested verdict: Approve', '',
		'## Suggested knowledge', '', '```markdown', entry, '```', '', '```markdown', '## Second', '```', '',
		'## Notes', '```', 'not knowledge', '```',
	].join('\n');
	assert.deepEqual(extractKnowledge(report), [entry, '## Second']);
	assert.deepEqual(extractKnowledge(report.replace('## Suggested knowledge', '**Suggested knowledge:**')), [entry, '## Second']);
	assert.deepEqual(extractKnowledge('We have Suggested knowledge here\n```\nx\n```'), []);
	assert.deepEqual(extractKnowledge('## Suggested knowledge\nNone'), []);
	const { comments } = extractComments(report.replace('Suggested verdict: Approve\n', ''));
	assert.equal(comments.length, 1);
	assert.ok(!/fact|Second/.test(comments[0].text));
	assert.equal(summarizeReport(report).verdict, 'Approve');
});
