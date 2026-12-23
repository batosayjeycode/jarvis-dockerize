// Pure helpers, kept free of I/O so they can be unit-tested.

const PR_URL = /^https?:\/\/bitbucket\.org\/([\w.-]+)\/([\w.-]+)\/pull-requests\/(\d+)(?:[/?#].*)?$/i;
const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/i;

/** Classifies one pasted token as a PR, a Jira ticket, or null when it is neither. */
export function parseLink(token) {
	const pr = token.match(PR_URL);
	if (pr) return { type: 'pr', workspace: pr[1], repo: pr[2].toLowerCase(), id: Number(pr[3]) };
	if (JIRA_KEY.test(token)) return { type: 'jira', key: token.toUpperCase() };
	try {
		const url = new URL(token);
		if (!url.hostname.endsWith('.atlassian.net')) return null;
		const candidate = url.searchParams.get('selectedIssue') || url.pathname.match(/\/browse\/([^/]+)/)?.[1];
		if (candidate && JIRA_KEY.test(candidate)) return { type: 'jira', key: candidate.toUpperCase() };
	} catch {
		// Not a URL.
	}
	return null;
}

/** Bitbucket's `~` is a substring match, so DE-12 also returns DE-123. */
export function mentionsKey(text, key) {
	return new RegExp(`(^|[^A-Z0-9])${key}(?!\\d)`, 'i').test(text || '');
}

/** Reads `name` and `description` from a skill or command file. */
export function parseSkill(source, fallbackName) {
	const front = source.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
	const field = (name) =>
		front.match(new RegExp(`^${name}:[ \\t]*(.+)$`, 'm'))?.[1].trim().replace(/^(["'])(.*)\1$/, '$2');
	return { name: field('name') || fallbackName, description: field('description') || '' };
}

/** Pulls the headline numbers out of the report format the review skills use. */
export function summarizeReport(report) {
	const count = (emoji) => (report.match(new RegExp(`^[\\s>*#-]*${emoji}[\\s*]*\\d+[.)]`, 'gmu')) || []).length;
	const verdict = report.match(/Suggested verdict:?[\s*_]*([^\n]+)/i)?.[1].replace(/[*_`]/g, '').trim();
	const short = verdict?.match(/^(Approve after fixes|Approve|Needs changes)/i)?.[1];
	return { blockers: count('🔴'), warnings: count('🟡'), nits: count('🔵'), verdict: short || null };
}

/** Turns one stream-json event into short activity lines for the UI. */
export function describeEvent(event) {
	if (event.type !== 'assistant') return [];
	return (event.message?.content || []).flatMap((block) => {
		if (block.type === 'text' && block.text.trim()) return [{ kind: 'text', text: block.text.trim() }];
		if (block.type !== 'tool_use') return [];
		const input = block.input || {};
		const detail =
			input.file_path || [input.pattern, input.path].filter(Boolean).join('  in  ') ||
			input.issueIdOrKey || input.skill || input.query || '';
		return [{ kind: 'tool', tool: block.name.replace(/^mcp__.*__/, ''), text: String(detail).slice(0, 300) }];
	});
}
