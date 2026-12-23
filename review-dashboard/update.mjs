// Runs before the server starts, so new code and rules load together. Never blocks the start.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateProject } from './rules.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

if (process.env.REVIEW_DASHBOARD_NO_UPDATE === '1') {
	console.log('Automatic update is off (REVIEW_DASHBOARD_NO_UPDATE=1).');
} else {
	const { commits, skipped } = await updateProject(ROOT);
	if (skipped) console.warn(`This project was not updated: ${skipped}`);
	if (commits?.length) {
		console.log(`Updated this project with ${commits.length} new ${commits.length === 1 ? 'commit' : 'commits'}:`);
		for (const line of commits.slice(0, 5)) console.log(`  ${line}`);
		if (commits.length > 5) console.log(`  and ${commits.length - 5} more`);
	}
}
