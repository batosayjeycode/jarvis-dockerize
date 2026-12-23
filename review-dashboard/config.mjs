import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

function readJson(file) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch (error) {
		throw new Error(`Could not read ${path.basename(file)}: ${error.message}`);
	}
}

/**
 * Reads the shared config.json, then applies clone paths from the optional, git-ignored config.local.json.
 * Paths may be absolute, start with ~/, or be relative to the project root.
 */
export function loadConfig(dir, projectRoot, home) {
	const config = readJson(path.join(dir, 'config.json'));
	if (config.effort && !EFFORTS.includes(config.effort)) {
		throw new Error(`"effort" in config.json must be one of: ${EFFORTS.join(', ')}.`);
	}
	const localFile = path.join(dir, 'config.local.json');
	const clones = (existsSync(localFile) && readJson(localFile)?.clones) || {};
	for (const [repo, clone] of Object.entries(clones)) {
		if (!Object.hasOwn(config.repos, repo)) {
			throw new Error(`Unknown repo "${repo}" in config.local.json. Use one of: ${Object.keys(config.repos).join(', ')}.`);
		}
		if (typeof clone !== 'string' || !clone) throw new Error(`The path for "${repo}" in config.local.json must be text.`);
		config.repos[repo].clone = clone;
	}
	for (const repo of Object.values(config.repos)) {
		repo.clone = path.resolve(projectRoot, repo.clone.replace(/^~(?=\/)/, home));
	}
	return config;
}

/** Repos whose clone is missing. Their reviews would only see the diff. */
export const missingClones = (config) =>
	Object.entries(config.repos).filter(([, repo]) => !existsSync(path.join(repo.clone, '.git')));
