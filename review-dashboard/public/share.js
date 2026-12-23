// Extracts the draft comments from a review report, leaving out the internal analysis.

const FINDING = /^[\s>*#-]*(🔴|🟡|🔵)[\s*]*(\d+)[.)]\s*(.*)$/u;
const COMMENT = /^\s*(?:[-*]\s+)?(?:\*\*)?(?:Draft )?Comment:?(?:\*\*)?:?\s*(.*)$/i;
const SECTION_END = /^(#{1,6}\s|\s*(-{3,}|\*{3,})\s*$|[\s*]*(Looks good|Suggested verdict|Suggested knowledge|Why)\b)/i;
const FENCE = /^\s*(>\s*)?["“]?(`{3,}|~{3,})/;

/** Returns { findings, comments }: how many findings there are, and those with a readable draft comment. */
export function extractComments(report) {
	const comments = [];
	let findings = 0;
	let current = null;
	let fenced = false;
	for (const line of report.replace(/\r\n?/g, '\n').split('\n')) {
		const finding = !fenced && line.match(FINDING);
		if (finding) {
			findings++;
			current = { severity: finding[1], location: locationOf(finding[3].replace(/\*\*/g, '')), lines: null };
			comments.push(current);
			continue;
		}
		if (!current) continue;
		if (!fenced && SECTION_END.test(line)) {
			// "Why" can come before the comment, so it only closes a comment that has started.
			if (current.lines || !/^[\s*]*Why/i.test(line)) current = null;
			continue;
		}
		const start = !fenced && !current.lines && line.match(COMMENT);
		if (start) current.lines = [start[1]];
		else if (current.lines) current.lines.push(line);
		if (current.lines && FENCE.test(start ? start[1] : line)) fenced = !fenced;
	}
	return {
		findings,
		comments: comments
			.map(({ severity, location, lines }) => ({ severity, location, text: lines ? clean(lines) : '' }))
			.filter((c) => c.text),
	};
}

/** Returns the suggested entries for the shared knowledge file. Each one is a fenced block in its own section. */
export function extractKnowledge(report) {
	const entries = [];
	let inSection = false;
	let block = null;
	for (const line of report.replace(/\r\n?/g, '\n').split('\n')) {
		const fence = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
		if (block) {
			if (fence?.startsWith(block.fence) && !line.trim().slice(fence.length)) {
				const text = block.lines.join('\n').trim();
				if (inSection && text) entries.push(text);
				block = null;
			} else block.lines.push(line);
		} else if (fence) block = { fence, lines: [] };
		else if (/^[\s#*]*Suggested knowledge[\s:*]*$/i.test(line)) inSection = true;
		else if (/^#{1,6}\s/.test(line)) inSection = false;
	}
	return entries;
}

/** Keeps the file references that open a heading and drops the internal claim after them. */
function locationOf(heading) {
	const refs = heading.match(/^`[^`]+`(?:(?:\s*,\s*|\s+)(?:(?:and|&)\s+)?`[^`]+`)*/);
	return (refs ? refs[0] : heading.split(/\s+[—–-]\s+|:\s+/)[0]).trim();
}

function clean(lines) {
	const from = lines.findIndex((l) => l.trim());
	if (from < 0) return '';
	let body = lines.slice(from);
	if (/^\s*>/.test(body[0])) {
		const end = body.findIndex((l) => !/^\s*>/.test(l));
		return body.slice(0, end < 0 ? undefined : end).map((l) => l.replace(/^\s*> ?/, '')).join('\n').trim();
	}
	// Continuation lines share the indent of the finding they belong to.
	const indents = body.slice(1).filter((l) => l.trim()).map((l) => l.search(/\S/));
	const indent = indents.length ? Math.min(...indents) : 0;
	body = [body[0].trim(), ...body.slice(1).map((l) => l.slice(indent))];
	if (/^["“]/.test(body[0])) {
		const end = body.findIndex((l, i) => /["”]\s*$/.test(l) && (i > 0 || l.length > 1) && !body[i + 1]?.trim());
		if (end >= 0) body = body.slice(0, end + 1);
		return body.join('\n').trim().replace(/^["“]/, '').replace(/["”]$/, '').trim();
	}
	return body.join('\n').trim();
}

/** Plain text that reads well in Slack, Bitbucket and Jira. */
export function shareText(pr, comments) {
	const list = comments.map((c, i) => `${i + 1}. ${c.severity} ${c.location}\n${c.text}`);
	return [`${pr.repo} PR #${pr.id}: ${pr.title}\n${pr.url}`, ...list].join('\n\n');
}
