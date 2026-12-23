import { cp, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseSkill } from './lib.mjs';

const list = (dir) => readdir(dir, { withFileTypes: true }).catch(() => []);
const read = (file) => readFile(file, 'utf8').catch(() => null);

async function scan(base, scope) {
	const found = [];
	for (const entry of await list(path.join(base, 'skills'))) {
		const dir = path.join(base, 'skills', entry.name);
		const source = entry.name.startsWith('.') ? null : await read(path.join(dir, 'SKILL.md'));
		// Claude Code names a skill after its folder.
		if (source) found.push({ ...parseSkill(source, entry.name), name: entry.name, scope, dir });
	}
	for (const entry of await list(path.join(base, 'commands'))) {
		if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
		const name = entry.name.slice(0, -3);
		const source = await read(path.join(base, 'commands', entry.name));
		if (source) found.push({ ...parseSkill(source, name), name, scope, dir: path.join(base, 'commands') });
	}
	return found;
}

/**
 * Skills and commands from the project root and the home folder. Review skills come first.
 * A personal skill replaces a project one of the same name, except those in `reviewNames`: they are the shared rules.
 */
export async function listSkills(projectRoot, home, reviewNames) {
	const personal = (await scan(path.join(home, '.claude'), 'user')).filter((s) => !reviewNames.has(s.name));
	const all = [...personal, ...(await scan(path.join(projectRoot, '.claude'), 'project'))];
	const unique = [...new Map(all.reverse().map((s) => [s.name, s])).values()];
	return unique
		.map((s) => ({ ...s, review: reviewNames.has(s.name) || /^review-pr/.test(s.name) }))
		.sort((a, b) => b.review - a.review || a.name.localeCompare(b.name));
}

/** Copies a skill or command into `dir`, so it resolves there and cannot change during the run. */
export async function installSkill({ name, dir: source }, dir) {
	const isCommand = path.basename(source) === 'commands';
	const [from, to] = isCommand ? [path.join(source, `${name}.md`), ['commands', `${name}.md`]] : [source, ['skills', name]];
	await cp(from, path.join(dir, '.claude', ...to), { recursive: true });
}
