import { inline, parse } from './markdown.js';
import { extractComments, extractKnowledge, shareText } from './share.js';

const $ = (id) => document.getElementById(id);
const STATUS = { pending: 'Pending', running: 'Running', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' };
const isActive = (task) => task.status === 'pending' || task.status === 'running';

const state = { tasks: new Map(), skills: [], filter: 'all', selected: null, tab: 'report', detail: null };

/** Builds an element. Children are always added as text or nodes, never as HTML. */
function h(tag, props = {}, ...children) {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(props || {})) {
		if (value === undefined || value === null || value === false) continue;
		if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
		else el.setAttribute(key, value === true ? '' : value);
	}
	el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
	return el;
}
const toDom = (node) => (typeof node === 'string' ? node : h(node.tag, node.attrs, node.children.map(toDom)));

async function api(path, method = 'GET', body) {
	const res = await fetch(`/api${path}`, {
		method,
		headers: method === 'POST' ? { 'Content-Type': 'application/json' } : {},
		body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
	}).catch(() => {
		throw new Error('The dashboard server is not running.');
	});
	const data = await res.json();
	if (!res.ok) throw new Error(data.error);
	return data;
}

function duration(task) {
	if (!task.startedAt) return '';
	const s = Math.max(0, Math.round(((task.finishedAt || Date.now()) - task.startedAt) / 1000));
	return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

const badge = (task) => h('span', { class: `badge ${task.status}` }, STATUS[task.status]);

function findings(task) {
	const s = task.summary;
	if (!s) return null;
	const parts = [[s.blockers, 'blocker'], [s.warnings, 'to fix', 'to fix'], [s.nits, 'nit']]
		.filter(([n]) => n)
		.map(([n, one, many]) => `${n} ${n === 1 ? one : many || `${one}s`}`);
	return [s.verdict, parts.join(', ') || (s.verdict ? 'no findings' : null)].filter(Boolean).join(' · ');
}

const shortHash = (commit) => commit.slice(0, 7);
const when = (date) => new Date(date).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---- Task list ----

function renderFilters() {
	const tasks = [...state.tasks.values()];
	const options = [['all', 'All'], ...Object.entries(STATUS)];
	$('filters').replaceChildren(...options.flatMap(([key, label]) => {
		const count = key === 'all' ? tasks.length : tasks.filter((t) => t.status === key).length;
		if (key === 'cancelled' && !count && state.filter !== key) return [];
		const onclick = () => {
			state.filter = key;
			renderList();
		};
		return h('button', { type: 'button', 'aria-pressed': String(state.filter === key), onclick }, label, h('b', {}, String(count)));
	}));
}

function renderList() {
	renderFilters();
	const tasks = [...state.tasks.values()]
		.filter((t) => state.filter === 'all' || t.status === state.filter)
		.sort((a, b) => b.createdAt - a.createdAt);
	const focused = document.activeElement?.closest?.('#tasks a')?.dataset.id;
	$('tasks').replaceChildren(...(tasks.length ? tasks.map(card) : [
		h('li', { class: 'empty' }, state.tasks.size ? 'No reviews with this status.' : 'No reviews yet.'),
	]));
	if (focused) document.querySelector(`#tasks a[data-id="${focused}"]`)?.focus();
}

function card(task) {
	const line = task.status === 'running' ? task.activity || 'Starting' : task.status === 'failed' ? task.error : findings(task);
	return h('li', {},
		h('a', { href: `#/${task.id}`, 'data-id': task.id, 'aria-current': state.selected === task.id ? 'true' : null },
			h('span', { class: 'row' }, badge(task), h('span', { class: 'time', 'data-time': task.id }, duration(task))),
			h('span', { class: 'title' }, task.title),
			h('span', { class: 'meta' }, task.pr ? [`${task.pr.repo} #${task.pr.id}`, task.status === 'completed' && task.pr.commit && shortHash(task.pr.commit), task.pr.author].filter(Boolean).join(' · ') : task.skill),
			h('span', { class: 'line', 'data-line': task.id }, line || '')));
}

// ---- Detail view ----

async function openTask(id) {
	state.selected = id;
	state.detail = null;
	document.body.classList.toggle('has-detail', Boolean(id));
	renderList();
	if (!id) return renderDetail();
	try {
		const detail = await api(`/tasks/${id}`);
		if (state.selected !== id) return;
		state.detail = detail;
		state.tab = detail.task.status === 'completed' ? 'report' : 'activity';
	} catch {
		if (state.selected === id) location.hash = '';
		return;
	}
	renderDetail();
	checkCommits();
}

/** Asks Bitbucket whether the PR has moved on since the selected review. */
async function checkCommits() {
	const { detail } = state;
	if (detail?.task.status !== 'completed' || !detail.task.pr?.commit) return;
	const latest = await api(`/tasks/${detail.task.id}/latest`).catch((error) => ({ error: error.message }));
	if (state.detail !== detail) return;
	detail.latest = latest;
	// Only this part is replaced, so a text selection in the report is kept.
	$('revision')?.replaceWith(revisionView(detail));
}

/** What makes these rules differ from the team's, or null. */
function rulesProblem({ behind, edited, restart, shared = true }) {
	if (!shared) return 'a personal skill was used, not the shared rules';
	return [restart && 'the dashboard had not been restarted after an update', behind && 'newer rules were available on the remote', edited && 'the rules had local changes that were not pushed'].filter(Boolean).join('; ') || null;
}

function rulesView({ rules }) {
	if (!rules) return null;
	const problem = rulesProblem(rules);
	const status = rules.error ? 'could not check for newer rules' : problem ? null : 'same as the team';
	return [
		h('p', { class: 'meta' }, [`Review rules ${rules.version}`, status].filter(Boolean).join(' · ')),
		problem ? h('p', { class: 'notice stale' }, h('b', {}, 'Results may differ from your team: '), `${problem}.`) : null,
	];
}

/** Warns before a review starts, while the rules can still be updated. */
async function checkRules() {
	const rules = await api('/rules').catch(() => ({}));
	const text = rules.behind ? 'Your review rules are out of date. Restart the dashboard to update them.'
		: rules.restart ? 'The dashboard was updated while it was running. Restart it to finish updating.'
		: rules.edited ? 'Your review rules have local changes that are not pushed, so results may differ from your team.' : '';
	$('rules').textContent = text;
	$('rules').hidden = !text;
}

function revisionView({ task, latest }) {
	const { pr } = task;
	if (!pr?.commit || task.status === 'pending') return h('div', { id: 'revision' });
	const date = pr.commitDate || latest?.reviewedDate;
	const status = !latest ? null : latest.error ? 'could not check for newer commits' : latest.changed ? null : 'latest commit';
	return h('div', { id: 'revision', role: 'status' },
		h('p', { class: 'meta' }, [
			`Commit ${shortHash(pr.commit)}${date ? ` from ${when(date)}` : ''}`,
			task.startedAt && `review started ${when(task.startedAt)}`,
			status,
		].filter(Boolean).join(' · ')),
		latest?.changed ? h('p', { class: 'notice stale' },
			h('b', {}, 'New commits since this review. '),
			`The PR is now at ${shortHash(latest.commit)}${latest.commitDate ? ` from ${when(latest.commitDate)}` : ''}. Click Review again to cover it.`) : null);
}

async function act(button, job) {
	button.disabled = true;
	try {
		await job();
	} catch (error) {
		$('action-error')?.replaceChildren(error.message);
	} finally {
		button.disabled = false;
	}
}

function copyButton(label, text) {
	return h('button', { type: 'button', onclick: async (e) => {
		const button = e.currentTarget;
		await navigator.clipboard.writeText(text);
		button.textContent = 'Copied';
		setTimeout(() => { button.textContent = label; }, 1500);
	} }, label);
}

const shellQuote = (s) => `'${s.replaceAll("'", `'\\''`)}'`;

function renderDetail() {
	const root = $('detail');
	if (!state.detail) {
		root.replaceChildren(h('div', { class: 'placeholder' }, state.selected ? 'Loading' : 'Select a review to see its report.'));
		return;
	}
	const { task, report } = state.detail;
	const { pr } = task;
	const buttons = [
		pr && h('a', { class: 'button', href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open PR'),
		report && copyButton('Copy report', report),
		task.session && !isActive(task) && copyButton('Copy resume command', `cd ${shellQuote(task.session.cwd)} && claude --resume ${task.session.id}`),
		isActive(task) && h('button', { type: 'button', onclick: (e) => act(e.currentTarget, () => api(`/tasks/${task.id}/cancel`, 'POST')) }, 'Cancel'),
		!isActive(task) && h('button', { type: 'button', onclick: (e) => act(e.currentTarget, async () => {
			const next = await api(`/tasks/${task.id}/retry`, 'POST');
			location.hash = `#/${next.id}`;
		}) }, task.status === 'completed' ? 'Review again' : 'Retry'),
		!isActive(task) && h('button', { type: 'button', class: 'danger', onclick: (e) => act(e.currentTarget, () => api(`/tasks/${task.id}`, 'DELETE')) }, 'Delete'),
	];
	const knowledge = task.pr && report ? extractKnowledge(report) : [];
	const tab = (key, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(state.tab === key), onclick: () => {
		state.tab = key;
		renderDetail();
	} }, label);

	root.replaceChildren(
		h('header', {},
			h('a', { class: 'back', href: '#' }, 'All reviews'),
			h('div', { class: 'row' }, badge(task), h('span', { class: 'time', 'data-time': task.id }, duration(task))),
			h('h2', {}, task.title),
			pr && h('p', { class: 'meta' }, `${pr.repo} #${pr.id} · ${pr.author} · ${pr.source} → ${pr.dest}${pr.state === 'OPEN' ? '' : ` · ${pr.state.toLowerCase()}`}`),
			h('p', { class: 'meta' }, [`/${task.skill}`, task.model && `${task.model}${task.effort ? ` (${task.effort} effort)` : ''}`, findings(task)].filter(Boolean).join(' · ')),
			revisionView(state.detail),
			rulesView(task),
			h('div', { class: 'actions' }, buttons),
			h('p', { id: 'action-error', class: 'error', role: 'alert' })),
		task.status === 'failed' ? h('p', { class: 'notice error' }, task.error) : '',
		task.diffOnly && !isActive(task) ? h('p', { class: 'notice' }, 'The source could not be checked out, so only the diff was reviewed.') : '',
		h('div', { class: 'tabs', role: 'tablist' }, tab('report', 'Report'), task.pr && report ? tab('share', 'Share') : '', knowledge.length ? tab('knowledge', `Knowledge (${knowledge.length})`) : '', tab('activity', 'Activity')),
		state.tab === 'report' ? reportView(task, report) : state.tab === 'share' ? shareView(task, report) : state.tab === 'knowledge' ? knowledgeView(task, knowledge) : activityView(state.detail.log),
	);
}

function reportView(task, report) {
	if (report) return h('article', { class: 'report' }, parse(report).map(toDom));
	const text = isActive(task) ? 'The report appears here when the review finishes. Follow along in Activity.' : 'This run produced no report.';
	return h('p', { class: 'placeholder' }, text);
}

/** Only the draft comments, ready to send to the PR's developer. */
function shareView(task, report) {
	const { findings, comments } = extractComments(report);
	if (!comments.length) {
		return h('p', { class: 'placeholder' }, findings ? 'The draft comments could not be read from this report. Copy them from Report.' : 'This review has no comments to share.');
	}
	const skipped = (state.detail.skipped ??= new Set());
	const copy = h('button', { type: 'button', class: 'primary', onclick: async () => {
		await navigator.clipboard.writeText(shareText(task.pr, comments.filter((_, i) => !skipped.has(i))));
		copy.textContent = 'Copied';
		setTimeout(update, 1500);
	} });
	const update = () => {
		const count = comments.length - skipped.size;
		copy.textContent = `Copy ${count} ${count === 1 ? 'comment' : 'comments'}`;
		copy.disabled = !count;
	};
	update();
	const missing = findings - comments.length;
	return h('section', { class: 'share' },
		h('p', { class: 'meta' }, 'Copies the PR link and the ticked comments, each with its severity circle. Internal analysis is left out.'),
		missing ? h('p', { class: 'notice' }, `${missing} of ${findings} findings had no readable draft comment. Check Report for the rest.`) : null,
		h('ul', {}, comments.map((c, i) => h('li', {},
			h('input', { type: 'checkbox', id: `share-${i}`, checked: !skipped.has(i), onchange: (e) => {
				if (e.target.checked) skipped.delete(i);
				else skipped.add(i);
				update();
			} }),
			h('div', {},
				h('label', { for: `share-${i}` }, `${c.severity} `, inline(c.location).map(toDom)),
				h('div', { class: 'report' }, parse(c.text).map(toDom)))))),
		copy);
}

/** Suggested entries for the shared knowledge file. A person checks and adds them, never the dashboard. */
function knowledgeView(task, entries) {
	return h('section', { class: 'share' },
		h('p', { class: 'meta' }, 'Suggested by this review and not added yet. Check that an entry is true, then add it to ',
			h('code', {}, `.claude/skills/${task.skill}/references/knowledge.md`), ' and open a PR in this project.'),
		entries.map((entry) => h('div', { class: 'entry' },
			h('div', { class: 'report' }, parse(entry).map(toDom)),
			copyButton('Copy entry', `${entry}\n`))));
}

function logLine(line) {
	const time = new Date(line.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
	return h('li', { class: line.kind }, h('time', {}, time), h('span', {}, line.tool ? h('b', {}, `${line.tool} `) : null, line.text));
}

function activityView(log) {
	if (!log.length) return h('p', { class: 'placeholder' }, 'Waiting for a free slot.');
	return h('ol', { id: 'log', class: 'log' }, log.map(logLine));
}

// ---- Live updates ----

function onEvent(event) {
	if (event.type === 'removed') {
		state.tasks.delete(event.id);
		if (state.selected === event.id) location.hash = '';
		renderList();
	} else if (event.type === 'task') {
		const before = state.tasks.get(event.task.id)?.status;
		state.tasks.set(event.task.id, event.task);
		renderList();
		if (state.detail?.task.id !== event.task.id) return;
		// The report only exists once a run ends, so reload to get it.
		if (before !== event.task.status && !isActive(event.task)) openTask(event.task.id);
		else {
			state.detail.task = event.task;
			renderDetail();
		}
	} else if (event.type === 'log') {
		const task = state.tasks.get(event.id);
		if (task) task.activity = event.activity;
		const line = document.querySelector(`[data-line="${event.id}"]`);
		if (line && task?.status === 'running') line.textContent = event.activity;
		if (state.detail?.task.id !== event.id || event.line.n < state.detail.log.length) return;
		state.detail.log.push(event.line);
		const log = $('log');
		if (log) log.append(logLine(event.line));
		else if (state.tab === 'activity') renderDetail();
	}
}

async function refresh() {
	const data = await api('/state');
	state.tasks = new Map(data.tasks.map((t) => [t.id, t]));
	state.skills = data.skills;
	renderSkills();
	$('limit').replaceChildren(...Array.from({ length: data.maxLimit }, (_, i) => h('option', { value: i + 1 }, String(i + 1))));
	$('limit').value = data.limit;
	banner(data.credentials ? '' : 'Export BITBUCKET_EMAIL and BITBUCKET_API_TOKEN, then restart the dashboard.');
	renderList();
}

function banner(text) {
	$('banner').textContent = text;
	$('banner').hidden = !text;
}

// ---- Composer ----

function renderSkills() {
	const current = $('skill').value || 'auto';
	const group = (label, skills) => h('optgroup', { label }, skills.map((s) => h('option', { value: s.name }, s.name)));
	$('skill').replaceChildren(
		h('option', { value: 'auto' }, 'Auto (match the repo)'),
		group('Review skills', state.skills.filter((s) => s.review)),
		group('Other skills (read-only)', state.skills.filter((s) => !s.review)),
	);
	$('skill').value = current;
	if (!$('skill').value) $('skill').value = 'auto';
	renderHint();
}

function renderHint() {
	const skill = state.skills.find((s) => s.name === $('skill').value);
	const readOnly = skill && !skill.review;
	$('skill-hint').textContent = readOnly ? 'Runs without a shell or file edits, so steps that change things are skipped.' : '';
	$('submit').textContent = readOnly ? 'Run skill' : 'Start review';
}

async function submit(skill, input) {
	$('submit').disabled = true;
	$('feedback').replaceChildren();
	try {
		const { created, choices, errors } = await api('/tasks', 'POST', { skill, input });
		// Failed links stay in the box so they can be fixed.
		$('input').value = errors.map((e) => e.token).join('\n');
		$('feedback').replaceChildren(
			...errors.map((e) => h('p', { class: 'error' }, `${e.token}: ${e.message}`)),
			...choices.map((choice) => picker(skill, choice)),
		);
		if (created.length === 1 && !choices.length && !errors.length && !state.selected && matchMedia('(min-width: 861px)').matches) {
			location.hash = `#/${created[0].id}`;
		}
	} catch (error) {
		$('feedback').replaceChildren(h('p', { class: 'error' }, error.message));
	} finally {
		$('submit').disabled = false;
	}
}

function picker(skill, { key, prs }) {
	const box = h('fieldset', { class: 'picker' },
		h('legend', {}, `PRs for ${key}`),
		prs.map((pr) => h('label', {},
			h('input', { type: 'checkbox', value: pr.url, checked: pr.state === 'OPEN' }),
			h('span', {}, `${pr.repo} #${pr.id} → ${pr.dest}`, h('small', {}, `${pr.state.toLowerCase()} · ${pr.title}`)))),
		h('button', { type: 'button', onclick: () => {
			const urls = [...box.querySelectorAll('input:checked')].map((i) => i.value);
			if (urls.length) submit(skill, urls.join('\n'));
		} }, 'Review selected'));
	return box;
}

$('composer').addEventListener('submit', (e) => {
	e.preventDefault();
	submit($('skill').value, $('input').value);
});
$('input').addEventListener('keydown', (e) => {
	if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('composer').requestSubmit();
});
$('skill').addEventListener('change', renderHint);
$('limit').addEventListener('change', (e) => api('/limit', 'POST', { limit: Number(e.target.value) }).catch((error) => banner(error.message)));

const route = () => openTask(location.hash.match(/^#\/([\w-]+)$/)?.[1] || null);
addEventListener('hashchange', route);

setInterval(() => {
	for (const el of document.querySelectorAll('[data-time]')) {
		const task = state.tasks.get(el.dataset.time);
		if (task?.status === 'running') el.textContent = duration(task);
	}
}, 1000);

// A tab left open would otherwise keep showing an old answer.
document.addEventListener('visibilitychange', () => {
	if (document.hidden) return;
	checkCommits();
	checkRules();
});

const stream = new EventSource('/api/events');
stream.onmessage = (e) => onEvent(JSON.parse(e.data));
// Fires on first connect and on every reconnect, so anything missed while offline is picked up.
stream.onopen = () => {
	refresh().then(route).catch((error) => banner(error.message));
	checkRules();
};
stream.onerror = () => banner('Lost the connection to the dashboard server. Reconnecting.');
