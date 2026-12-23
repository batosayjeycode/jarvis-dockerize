import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig, missingClones } from './config.mjs';
import { mentionsKey, parseLink, parseSkill, summarizeReport } from './lib.mjs';
import { parse } from './public/markdown.js';
import { extractComments, shareText } from './public/share.js';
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
