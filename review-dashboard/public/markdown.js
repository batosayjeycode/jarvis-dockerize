// Small Markdown renderer. It returns a plain tree and never HTML text, so report content cannot inject markup.
// Node: a string, or { tag, attrs?, children }.

const INLINE = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?'"])|(?<![\w*])\*([^\s*][^*]*)\*(?![\w*])/;

export function inline(text) {
	const out = [];
	let rest = text;
	for (let m; (m = rest.match(INLINE)); rest = rest.slice(m.index + m[0].length)) {
		if (m.index) out.push(rest.slice(0, m.index));
		if (m[1]) out.push({ tag: 'code', children: [m[2]] });
		else if (m[3]) out.push({ tag: 'strong', children: inline(m[3]) });
		else if (m[5]) out.push(link(m[5], inline(m[4])));
		else if (m[6]) out.push(link(m[6], [m[6]]));
		else out.push({ tag: 'em', children: inline(m[7]) });
	}
	if (rest) out.push(rest);
	return out;
}

const link = (href, children) => ({ tag: 'a', attrs: { href, target: '_blank', rel: 'noopener noreferrer' }, children });

const FENCE = /^(\s*)(`{3,}|~{3,})/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const FINDING = /^\s*(?:\*\*)?(🔴|🟡|🔵)/u;

const cells = (line) =>
	line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));

export function parse(source) {
	return blocks(source.replace(/\r\n?/g, '\n').split('\n'));
}

function blocks(lines) {
	const out = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (!line.trim()) {
			i++;
			continue;
		}
		const fence = line.match(FENCE);
		if (fence) {
			const body = [];
			for (i++; i < lines.length && !lines[i].trim().startsWith(fence[2]); i++) {
				body.push(lines[i].startsWith(fence[1]) ? lines[i].slice(fence[1].length) : lines[i]);
			}
			i++;
			out.push({ tag: 'pre', children: [{ tag: 'code', children: [body.join('\n')] }] });
			continue;
		}
		const heading = line.match(HEADING);
		if (heading) {
			out.push({ tag: `h${Math.min(heading[1].length + 1, 6)}`, children: inline(heading[2]) });
			i++;
			continue;
		}
		if (RULE.test(line)) {
			out.push({ tag: 'hr', children: [] });
			i++;
			continue;
		}
		if (/^\s*>/.test(line)) {
			const body = [];
			for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*> ?/, ''));
			out.push({ tag: 'blockquote', children: blocks(body) });
			continue;
		}
		if (line.includes('|') && TABLE_RULE.test(lines[i + 1] || '') && lines[i + 1].includes('-')) {
			const row = (tag, l) => ({ tag: 'tr', children: cells(l).map((c) => ({ tag, children: inline(c) })) });
			const head = row('th', line);
			const body = [];
			for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) body.push(row('td', lines[i]));
			out.push({
				tag: 'div', attrs: { class: 'table' },
				children: [{ tag: 'table', children: [{ tag: 'thead', children: [head] }, { tag: 'tbody', children: body }] }],
			});
			continue;
		}
		const first = line.match(ITEM);
		if (first) {
			const indent = first[1].length;
			const ordered = /\d/.test(first[2]);
			const items = [];
			while (i < lines.length) {
				const item = lines[i].match(ITEM);
				if (!item || item[1].length !== indent || /\d/.test(item[2]) !== ordered) break;
				const body = [item[3]];
				const content = lines[i].length - item[3].length;
				for (i++; i < lines.length; i++) {
					const blank = !lines[i].trim();
					const depth = lines[i].search(/\S/);
					if (blank ? !/^\s+\S/.test(lines[i + 1] || '') : depth <= indent) break;
					body.push(blank ? '' : lines[i].slice(Math.min(depth, content)));
				}
				items.push({ tag: 'li', children: tight(blocks(body)) });
				while (i < lines.length && !lines[i].trim() && ITEM.test(lines[i + 1] || '')) i++;
			}
			const attrs = ordered ? { start: parseInt(first[2], 10) } : undefined;
			out.push({ tag: ordered ? 'ol' : 'ul', attrs, children: items });
			continue;
		}
		const body = [line];
		for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines[i]); i++) body.push(lines[i]);
		// Line breaks are kept, because the report format relies on them.
		const children = body.flatMap((l, n) => [...(n ? [{ tag: 'br', children: [] }] : []), ...inline(l.trim())]);
		const finding = line.match(FINDING);
		out.push({ tag: 'p', attrs: finding ? { class: 'finding' } : undefined, children });
	}
	return out;
}

const startsBlock = (l) => FENCE.test(l) || HEADING.test(l) || ITEM.test(l) || RULE.test(l) || /^\s*>/.test(l) || FINDING.test(l);

/** Unwraps the first paragraph of a list item so simple lists stay compact. */
const tight = (nodes) => (nodes[0]?.tag === 'p' ? [...nodes[0].children, ...nodes.slice(1)] : nodes);
