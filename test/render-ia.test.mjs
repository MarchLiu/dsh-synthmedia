// Phase-two IA rendering tests for the rewritten settings card
// (client/client.js): six-section information architecture, unified
// draft→「保存并生效」write model, and the three new volatile config fields.
// Same React-free technique as render-regression.test.mjs: the ModuleLoader
// template runs with a minimal jsx runtime + hook stub and the produced
// element trees are asserted structurally.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = readFileSync(join(root, 'client', 'client.js'), 'utf8');

// --- element-tree helpers -----------------------------------------------------
function walk(node, visit) {
	if (node === null || node === undefined || node === true || node === false) return;
	if (typeof node === 'string' || typeof node === 'number') { visit(node); return; }
	if (Array.isArray(node)) { for (const c of node) walk(c, visit); return; }
	if (typeof node === 'object' && node.props !== undefined) {
		visit(node);
		walk(node.props.children, visit);
	}
}
function collectStrings(tree) {
	const out = [];
	walk(tree, (n) => { if (typeof n === 'string' || typeof n === 'number') out.push(String(n)); });
	return out;
}
function findByType(tree, type, pred = () => true) {
	const hits = [];
	walk(tree, (n) => { if (n && typeof n === 'object' && n.type === type && pred(n)) hits.push(n); });
	return hits;
}
function findByKey(tree, key) {
	const hits = [];
	walk(tree, (n) => { if (n && typeof n === 'object' && n.key === key) hits.push(n); });
	return hits;
}
function textOf(node) { return collectStrings(node).join(''); }

// --- mini react + jsx runtime ---------------------------------------------------
function createRuntime() {
	const hooks = [];
	let idx = 0;
	let effects = [];
	const react = {
		useState(init) {
			const i = idx++;
			if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init;
			return [hooks[i], (v) => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v; }];
		},
		useRef(v) {
			const i = idx++;
			if (!(i in hooks)) hooks[i] = { current: v };
			return hooks[i];
		},
		useCallback(fn) {
			const i = idx++;
			if (!(i in hooks)) hooks[i] = fn;
			return hooks[i];
		},
		useEffect(fn) { effects.push(fn); },
		useSyncExternalStore(_sub, get) {
			const i = idx++;
			if (!(i in hooks)) hooks[i] = get();
			return hooks[i];
		},
	};
	const jsxRuntime = {
		jsx: (type, props, key) => ({ type, props: props ?? {}, key }),
		jsxs: (type, props, key) => ({ type, props: props ?? {}, key }),
	};
	return {
		react, jsxRuntime, hooks,
		reset() { hooks.length = 0; idx = 0; effects = []; },
		reuse() { idx = 0; },
	};
}

const T = (key) => key; // locale stub: keys ARE the labels we assert on
const T_OF = (dict) => (key, vars) => {
	let s = dict[key] ?? key;
	for (const [k, v] of Object.entries(vars ?? {})) s = s.replace('{' + k + '}', v);
	return s;
};

function loadModule(payload) {
	const runtime = createRuntime();
	const src = TEMPLATE.replace(
		/const PAGE_DATA = \/\*__PAGE_DATA__\*\/.*;/,
		'const PAGE_DATA = ' + JSON.stringify(payload) + ';',
	);
	let entry;
	const windowStub = { __ModuleLoader__: { load: (m) => { entry = m; } } };
	const requireStub = (name) => (name === 'react' ? runtime.react : runtime.jsxRuntime);
	new Function('window', src)(windowStub);
	assert.ok(entry, 'ModuleLoader.load captured');
	const moduleExports = entry.factory(requireStub);
	let card;
	const dictionaries = [];
	const ctx = {
		effect: (fn) => { fn(); },
		locale: { register: (ns, dict) => dictionaries.push(dict), bind: () => T },
		configForms: { get: () => undefined },
		remote: {},
		slots: {
			inject: (_name, factory) => { factory(); },
			register: (def, component) => {
				if (def.name === 'plugins.item') card = component;
				return def;
			},
		},
	};
	moduleExports.apply(ctx);
	assert.equal(typeof card, 'function', 'SettingsCard captured from plugins.item slot');
	return { card, runtime, dictionaries };
}

// --- fixtures ---------------------------------------------------------------
const BUILTINS = [
	{ id: 'zgci-h3', protocol: 'openai-video-compatible', baseUrl: 'https://hub.zgci.org', models: ['minimax-h3'], modalities: ['video'], online: false, protocolVerified: true, liveVerified: false },
	{ id: 'bza-seedance', protocol: 'volcengine-ark-compatible', baseUrl: 'https://llm.inner.bza.edu.cn/plan/v3', models: ['doubao-seedance-2.0'], modalities: ['video'], online: true, protocolVerified: true, liveVerified: false },
];
const PROVIDERS = [
	{ id: 'zgci', displayName: 'zgci hub', baseURL: 'https://hub.zgci.org', models: ['glm-5.3'] },
];
function payload(overrides = {}) {
	return { builtins: BUILTINS, providers: PROVIDERS, generatedAt: 'test', ...overrides };
}
const CFG = {
	customProfiles: '[]',
	providerOrder: '[]',
	enabledDshResources: '[]',
	enabledTools: '[]',
	outputDir: 'synthmedia-output',
	dataDir: 'synthmedia-data',
	providersPatchPath: '',
	defaultTimeoutMs: 1800000,
};
// Per-test host ConfigForm: capture form writes locally, no cross-test leak.
function readyForm(capture) {
	return {
		state: { status: 'ready', value: { ...CFG }, revision: 1 },
		mutate: (ops) => { capture.push(...ops); return true; },
	};
}
function formWith(capture, valueOverrides) {
	return {
		state: { status: 'ready', value: { ...CFG, ...valueOverrides }, revision: 1 },
		mutate: (ops) => { capture.push(...ops); return true; },
	};
}

const SECTION_ORDER = ['overview', 'sources', 'priority', 'ecosystems', 'toolchain', 'advanced'];

test('six sections render in the fixed order with their titles', () => {
	const { card } = loadModule(payload());
	const tree = card({ view: 'page', form: readyForm([]), directMutate: undefined, t: T });
	const sections = findByType(tree, 'div', (d) => typeof d.props['data-section'] === 'string').map((d) => d.props['data-section']);
	assert.deepEqual(sections, SECTION_ORDER);
	for (const id of SECTION_ORDER) {
		assert.ok(findByKey(tree, 'section:' + id).length === 1, 'section header keyed ' + id);
		assert.ok(collectStrings(tree).includes('section.' + id), 'title text present: ' + id);
	}
	// Priority notice: explicit-backend wording, no automatic fallback promised.
	assert.ok(textOf(tree).includes('section.priorityDesc'));
});

test('DSH subscription checkbox → enabledDshResources JSON via one save batch', () => {
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = readyForm(calls); // host ConfigForm writes captured here
	const directMutate = async (ops) => { calls.push({ __direct: ops }); return { ok: true }; };
	let tree = card({ view: 'page', form, directMutate, t: T });
	const label = findByType(tree, 'label', (l) => textOf(l).includes('minimax-h3'))[0];
	assert.ok(label, 'supported suggestion row rendered as a checkable label');
	const box = findByType(label, 'input', (i) => i.props.type === 'checkbox')[0];
	assert.notEqual(box.props.disabled, true);
	box.props.onChange({ target: { checked: true } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate, t: T });
	const saveBtn = findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0];
	assert.notEqual(saveBtn.props.disabled, true);
	saveBtn.props.onClick();
	assert.equal(calls.length, 1, 'exactly one op reached the host ConfigForm');
	assert.deepEqual(calls[0].path, ['enabledDshResources']);
	assert.deepEqual(JSON.parse(calls[0].value), ['zgci::minimax-h3']);
	assert.ok(calls.every((c) => !c.__direct), 'host path accepted the batch; directMutate never needed');
});

test('priority up-move → providerOrder JSON (global order, default badge follows)', () => {
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = readyForm(calls);
	const directMutate = async () => ({ ok: true });
	let tree = card({ view: 'page', form, directMutate, t: T });
	// Both profiles listed; first is the video default (h3 supported).
	const row2 = findByKey(tree, 'prio:bza-seedance')[0];
	assert.ok(row2, 'second priority row present');
	const up = findByType(row2, 'button', (b) => textOf(b) === 'priority.up')[0];
	assert.notEqual(up.props.disabled, true);
	up.props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate, t: T });
	const saveBtn = findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0];
	saveBtn.props.onClick();
	assert.deepEqual(JSON.parse(calls[0].value), ['bza-seedance', 'zgci-h3']);
	// After the move, the NEW first row (bza-seedance) has its Up/Top disabled.
	const newFirst = findByKey(tree, 'prio:bza-seedance')[0];
	assert.equal(findByType(newFirst, 'button', (b) => textOf(b) === 'priority.up')[0].props.disabled, true);
});

test('toolchain checkbox → enabledTools JSON; unchecked rows show install hint', () => {
	const { card, runtime } = loadModule(payload({ tools: [
		{ name: 'ffmpeg', enabled: false, installed: true, path: '/opt/homebrew/bin/ffmpeg', version: 'ffmpeg version 7', installHint: 'brew install ffmpeg' },
	] }));
	const calls = [];
	const form = readyForm(calls);
	const directMutate = async () => ({ ok: true });
	let tree = card({ view: 'page', form, directMutate, t: T });
	for (const name of ['ffmpeg', 'imagemagick', 'gimp', 'blender']) {
		const row = findByKey(tree, 'tool:' + name)[0];
		assert.ok(row, 'tool row rendered: ' + name);
		assert.ok(textOf(row).includes('install:'), 'install hint shown for ' + name);
	}
	const ffmpeg = findByKey(tree, 'tool:ffmpeg')[0];
	assert.ok(textOf(ffmpeg).includes('/opt/homebrew/bin/ffmpeg'), 'probed status shows path');
	const box = findByType(ffmpeg, 'input', (i) => i.props.type === 'checkbox')[0];
	box.props.onChange({ target: { checked: true } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate, t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	assert.deepEqual(JSON.parse(calls[0].value), ['ffmpeg']);
});

test('unsupported-ecosystem rows are disabled and not checkable', () => {
	const { card } = loadModule(payload({ providers: [{ id: 'wan', displayName: 'wan hub', baseURL: 'https://wan.example.com', models: ['wan2.2-t2v-a3b'] }] }));
	const tree = card({ view: 'page', form: readyForm([]), directMutate: undefined, t: T });
	const block = findByKey(tree, 'unsupported:wan')[0];
	assert.ok(block, 'unsupported block rendered');
	const text = textOf(block);
	assert.ok(text.includes('wan2.2-t2v-a3b'));
	assert.ok(text.includes('import.unsupported'), 'marked 暂不支持');
	const boxes = findByType(block, 'input', (i) => i.props.type === 'checkbox');
	assert.ok(boxes.length > 0);
	for (const b of boxes) {
		assert.equal(b.props.disabled, true, 'checkbox disabled');
		assert.equal(b.props.checked, false, 'not checkable');
	}
	// And no enabled label anywhere suggests it.
	for (const l of findByType(tree, 'label')) assert.ok(!textOf(l).includes('wan2.2-t2v-a3b'), 'must not be a checkable suggestion');
});

test('i18n: zh and en dictionaries expose the exact same key set', () => {
	const { dictionaries } = loadModule(payload());
	assert.equal(dictionaries.length, 1, 'one locale dictionary registered');
	const zhKeys = Object.keys(dictionaries[0].zh).sort();
	const enKeys = Object.keys(dictionaries[0].en).sort();
	assert.deepEqual(enKeys, zhKeys, 'zh is the key-set baseline; en must match exactly');
	assert.ok(zhKeys.includes('section.overview') && zhKeys.includes('settings.save'), 'new IA keys present');
});

test('no credential values in the DOM: token input is a password field and never leaks as text', () => {
	const { card, runtime } = loadModule(payload());
	const SECRET = 'sk-super-secret-token-value-123';
	const form = readyForm([]);
	let tree = card({ view: 'page', form, directMutate: undefined, t: T });
	const token = findByType(tree, 'input', (i) => i.props.placeholder === 'import.tokenPlaceholder')[0];
	assert.equal(token.props.type, 'password', 'token input must be type=password');
	token.props.onChange({ target: { value: SECRET } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: undefined, t: T });
	const texts = collectStrings(tree).join(' ');
	assert.ok(!texts.includes(SECRET), 'the token VALUE must never appear as text');
	// authEnv everywhere is a NAME, and the custom editor only edits names.
	assert.ok(!texts.includes('API_KEY_VALUE'));
});

test('no ConfigForm: unified save path still works (draft → directMutate batch)', () => {
	const { card, runtime } = loadModule(payload({ providers: [] }));
	const calls = [];
	const directMutate = async (ops) => { calls.push({ path: ops[0].path, value: ops[0].value, __direct: true }); return { ok: true }; };
	let tree = card({ view: 'page', form: undefined, directMutate, t: T });
	const box = findByKey(tree, 'tool:gimp')[0];
	findByType(box, 'input', (i) => i.props.type === 'checkbox')[0].props.onChange({ target: { checked: true } });
	runtime.reuse();
	tree = card({ view: 'page', form: undefined, directMutate, t: T });
	const saveBtn = findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0];
	assert.notEqual(saveBtn.props.disabled, true, 'save reachable without ConfigForm');
	saveBtn.props.onClick();
	assert.equal(calls.length, 1);
	assert.deepEqual(calls[0].path, ['enabledTools']);
	assert.deepEqual(JSON.parse(calls[0].value), ['gimp']);
	assert.equal(calls[0].__direct, true, 'no ConfigForm → the plugin directMutate path carried the write');
});

test('delete requires a second (confirm) click; first click only arms the confirm', () => {
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const MINE = [{ id: 'mine', protocol: 'openai-video-compatible', baseUrl: 'https://x.example.com', models: ['sora-2'], modalities: ['video'], online: false }];
	const directMutate = async () => ({ ok: true });
	let tree = card({ view: 'page', form: formWith(calls, { customProfiles: JSON.stringify(MINE) }), directMutate, t: T });
	const row = findByKey(tree, 'profcard:mine')[0];
	assert.ok(row, 'custom profile row rendered');
	const del = findByType(row, 'button', (b) => textOf(b) === 'custom.delete')[0];
	del.props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form: formWith(calls, { customProfiles: JSON.stringify(MINE) }), directMutate, t: T });
	// Nothing written yet; the button now asks for confirmation.
	assert.equal(calls.length, 0, 'first click only arms the confirm');
	const confirm = findByKey(tree, 'profcard:mine')[0];
	const confirmBtn = findByType(confirm, 'button', (b) => textOf(b) === 'custom.confirmDelete')[0];
	assert.ok(confirmBtn, 'confirm label shown after the first click');
	confirmBtn.props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form: formWith(calls, { customProfiles: JSON.stringify(MINE) }), directMutate, t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	assert.ok(op, 'customProfiles op committed');
	assert.deepEqual(JSON.parse(op.value), [], 'profile removed after confirm + save');
});

// --- effective-merge: partial override folding (provider-card redesign) -------

test('partial override folds into the preset: exactly one card per id, override badge, priority deduped', () => {
	const OVERRIDE = [{
		id: 'bza-seedance', partial: true, protocol: 'volcengine-ark-compatible',
		baseUrl: 'https://llm.inner.bza.edu.cn/plan/v3',
		models: ['doubao-seedance-2.0', 'doubao-seedance-3.0'], modalities: ['video'], online: true,
	}];
	const { card } = loadModule(payload());
	const tree = card({ view: 'page', form: formWith([], { customProfiles: JSON.stringify(OVERRIDE) }), directMutate: async () => ({ ok: true }), t: T });
	// ONE card for the id — not one for the preset plus one for the override.
	assert.equal(findByKey(tree, 'profcard:bza-seedance').length, 1, 'exactly one card for the folded id');
	assert.equal(findByKey(tree, 'profcard:zgci-h3').length, 1, 'untouched preset still renders');
	// The override badge marks the folded card.
	const cardEl = findByKey(tree, 'profcard:bza-seedance')[0];
	assert.ok(textOf(cardEl).includes('badge.overridden'), 'overridden badge visible');
	// Priority rows: no id appears twice.
	const prioRows = findByType(tree, 'div').length >= 0 ? findByKey(tree, 'prio:bza-seedance') : [];
	assert.equal(prioRows.length, 1, 'priority list deduped');
});

test('preset models stay in the available list when the override dropped them (re-enable path)', () => {
	// The override dropped the preset model doubao-seedance-2.0: it must still
	// render as an UNCHECKED checkbox row, otherwise it could never be re-enabled.
	const OVERRIDE = [{
		id: 'bza-seedance', partial: true, protocol: 'volcengine-ark-compatible',
		baseUrl: 'https://llm.inner.bza.edu.cn/plan/v3',
		models: ['doubao-seedance-3.0'], modalities: ['video'], online: true,
	}];
	const { card } = loadModule(payload());
	const tree = card({ view: 'page', form: formWith([], { customProfiles: JSON.stringify(OVERRIDE) }), directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:bza-seedance')[0];
	assert.ok(cardEl, 'folded card rendered');
	const rows = findByType(cardEl, 'label', (l) => textOf(l).includes('doubao-seedance-2.0'));
	assert.equal(rows.length, 1, 'dropped preset model still listed');
	const box = findByType(rows[0], 'input', (i) => i.props.type === 'checkbox')[0];
	assert.equal(box.props.checked, false, 'dropped model renders unchecked');
	// And the override's own model is checked.
	const onRows = findByType(cardEl, 'label', (l) => textOf(l).includes('doubao-seedance-3.0'));
	const onBox = findByType(onRows[0], 'input', (i) => i.props.type === 'checkbox')[0];
	assert.equal(onBox.props.checked, true, 'override model checked');
});

test('re-checking a dropped preset model writes a partial override preserving the partial flag', () => {
	const OVERRIDE = [{
		id: 'bza-seedance', partial: true, protocol: 'volcengine-ark-compatible',
		baseUrl: 'https://llm.inner.bza.edu.cn/plan/v3',
		models: ['doubao-seedance-3.0'], modalities: ['video'], online: true,
	}];
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = formWith(calls, { customProfiles: JSON.stringify(OVERRIDE) });
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:bza-seedance')[0];
	const rows = findByType(cardEl, 'label', (l) => textOf(l).includes('doubao-seedance-2.0'));
	findByType(rows[0], 'input', (i) => i.props.type === 'checkbox')[0].props.onChange({ target: { checked: true } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	assert.ok(op, 'customProfiles op committed');
	const list = JSON.parse(op.value);
	assert.equal(list.length, 1, 'one folded entry, never a duplicate');
	const entry = list[0];
	assert.equal(entry.partial, true, 'partial flag preserved through the toggle');
	assert.deepEqual([...entry.models].sort(), ['doubao-seedance-2.0', 'doubao-seedance-3.0'], 're-enabled model merged into the override');
});

test('editor submit for a partial entry without authEnv emits no authStyle (preset auth survives the merge)', () => {
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = formWith(calls, {});
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// Open the editor of the plain built-in preset via its edit button.
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	assert.ok(op, 'customProfiles op committed');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	assert.ok(entry, 'partial entry written');
	assert.equal(entry.partial, true, 'editing a preset stays a partial override');
	assert.equal('authStyle' in entry, false, 'no authStyle without an explicit authEnv');
});

test('editor prefills stored protocol knobs so saving does not drop them (extras round-trip)', () => {
	const OVERRIDE = [{
		id: 'zgci-h3', partial: true, protocol: 'openai-video-compatible',
		baseUrl: 'https://hub.zgci.org', models: ['minimax-h3'], modalities: ['video'], online: false,
		timeoutMs: 900000, extraBody: { quality: 'hd' },
	}];
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = formWith(calls, { customProfiles: JSON.stringify(OVERRIDE) });
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// The textarea carries the stored knobs as JSON.
	const area = findByType(tree, 'textarea')[0];
	assert.ok(area, 'extras textarea rendered');
	const prefilled = JSON.parse(area.props.value);
	assert.equal(prefilled.timeoutMs, 900000, 'timeoutMs prefilled from the stored entry');
	assert.deepEqual(prefilled.extraBody, { quality: 'hd' }, 'extraBody prefilled');
	// Saving unchanged keeps the knobs in the committed entry.
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	assert.equal(entry.timeoutMs, 900000, 'knobs survive the edit-save round-trip');
	assert.deepEqual(entry.extraBody, { quality: 'hd' });
});

// --- round-3 write-path hardening: sparse partial shape ----------------------

test('pristine preset toggle writes sparse partial keys only (two-model fixture)', () => {
	const TWO_MODEL_BUILTINS = [
		{ id: 'zgci-h3', protocol: 'openai-video-compatible', baseUrl: 'https://hub.zgci.org', models: ['minimax-h3', 'minimax-h3-xl'], modalities: ['video'], online: false, protocolVerified: true, liveVerified: false },
		{ id: 'bza-seedance', protocol: 'volcengine-ark-compatible', baseUrl: 'https://llm.inner.bza.edu.cn/plan/v3', models: ['doubao-seedance-2.0'], modalities: ['video'], online: true, protocolVerified: true, liveVerified: false },
	];
	const { card, runtime } = loadModule(payload({ builtins: TWO_MODEL_BUILTINS }));
	const calls = [];
	const form = readyForm(calls);
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// minimax-h3-xl is in the preset list but… wait: builtin models list is
	// the enabled list too. Both are enabled. Toggle OFF one of them: legal
	// since one remains enabled.
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	assert.ok(cardEl, 'zgci-h3 card rendered');
	const row = findByType(cardEl, 'label', (l) => textOf(l).includes('minimax-h3-xl'))[0];
	assert.ok(row, 'second model row rendered');
	const box = findByType(row, 'input', (i) => i.props.type === 'checkbox')[0];
	assert.equal(box.props.checked, true, 'preset model starts checked');
	box.props.onChange({ target: { checked: false } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	assert.ok(op, 'customProfiles op committed');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	assert.ok(entry, 'partial entry written for zgci-h3');
	assert.equal(entry.partial, true);
	assert.deepEqual(entry.models, ['minimax-h3'], 'unchecked model removed');
	// THE round-3 assertions: no connection fields ride along with a toggle.
	for (const key of ['baseUrl', 'baseURL', 'protocol', 'online', 'authStyle', 'authEnv']) {
		assert.equal(key in entry, false, `pure toggle must not write '${key}' (server merge treats absence as inherit)`);
	}
});

test('toggle on an already-overridden preset preserves previously stored fields (spread-merge path)', () => {
	const OVERRIDE = [{
		id: 'bza-seedance', partial: true,
		models: ['doubao-seedance-2.0'], modalities: ['video'],
		timeoutMs: 900000, // knob the operator/editor set earlier
	}];
	const TWO_MODEL_BUILTINS = [
		{ id: 'zgci-h3', protocol: 'openai-video-compatible', baseUrl: 'https://hub.zgci.org', models: ['minimax-h3'], modalities: ['video'], online: false, protocolVerified: true, liveVerified: false },
		{ id: 'bza-seedance', protocol: 'volcengine-ark-compatible', baseUrl: 'https://llm.inner.bza.edu.cn/plan/v3', models: ['doubao-seedance-2.0', 'doubao-seedance-3.0'], modalities: ['video'], online: true, protocolVerified: true, liveVerified: false },
	];
	const { card, runtime } = loadModule(payload({ builtins: TWO_MODEL_BUILTINS }));
	const calls = [];
	const form = formWith(calls, { customProfiles: JSON.stringify(OVERRIDE) });
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// doubao-seedance-3.0 is a preset model the override dropped → unchecked row.
	const cardEl = findByKey(tree, 'profcard:bza-seedance')[0];
	const row = findByType(cardEl, 'label', (l) => textOf(l).includes('doubao-seedance-3.0'))[0];
	assert.ok(row, 'dropped preset model row present');
	findByType(row, 'input', (i) => i.props.type === 'checkbox')[0].props.onChange({ target: { checked: true } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	const entry = JSON.parse(op.value).find((e) => e.id === 'bza-seedance');
	assert.deepEqual([...entry.models].sort(), ['doubao-seedance-2.0', 'doubao-seedance-3.0'], 're-enabled model merged');
	assert.equal(entry.timeoutMs, 900000, 'previously stored knob survives the toggle write (spread-merge)');
	assert.equal('baseUrl' in entry, false, 'the stored sparse shape stays sparse — no connection fields added');
});

test('editor save never writes authStyle, even with an explicit authEnv (merge keeps preset auth)', () => {
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = readyForm(calls);
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// Type a credential env NAME into the editor, then save. The editorField
	// key lands on the wrapping div; the input is inside it.
	const authField = findByKey(tree, 'authEnv')[0];
	assert.ok(authField, 'authEnv editor field rendered');
	const authInput = findByType(authField, 'input')[0];
	assert.ok(authInput, 'authEnv input inside the field');
	authInput.props.onChange({ target: { value: 'MY_HUB_KEY' } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	assert.ok(entry, 'entry written');
	assert.equal('authStyle' in entry, false, 'editor NEVER writes authStyle (server derives for full, inherits for partial)');
});

// --- field-level dirty-tracking in the editor --------------------------------

test('dirty-tracking: pristine preset editor open+save untouched writes NO connection fields', () => {
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = readyForm(calls);
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// Open the pristine preset's editor and save WITHOUT touching anything.
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	assert.ok(op, 'customProfiles op committed');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	assert.ok(entry, 'entry written');
	assert.equal(entry.partial, true);
	for (const key of ['baseUrl', 'baseURL', 'protocol', 'online', 'authStyle', 'authEnv']) {
		assert.equal(key in entry, false, `untouched editor save must not freeze '${key}' into the partial`);
	}
	assert.deepEqual(entry.models, ['minimax-h3'], 'models still written (the editor primary output)');
});

test('dirty-tracking: pristine preset + user-edited baseUrl writes ONLY baseUrl, not protocol/online', () => {
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = readyForm(calls);
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// Edit ONLY the baseUrl field.
	const baseField = findByKey(tree, 'baseUrl')[0];
	findByType(baseField, 'input')[0].props.onChange({ target: { value: 'https://operator-gw.example.com' } });
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	assert.equal(entry.baseUrl, 'https://operator-gw.example.com', 'user-edited baseUrl is written');
	for (const key of ['protocol', 'online', 'authStyle', 'authEnv']) {
		assert.equal(key in entry, false, `untouched '${key}' must not freeze even when another field was edited`);
	}
});

test('dirty-tracking: stored sparse partial open+save untouched stays sparse', () => {
	const OVERRIDE = [{ id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'] }];
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = formWith(calls, { customProfiles: JSON.stringify(OVERRIDE) });
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	for (const key of ['baseUrl', 'baseURL', 'protocol', 'online', 'authStyle', 'authEnv']) {
		assert.equal(key in entry, false, `stored sparse partial must stay sparse — '${key}' must not appear`);
	}
});

test('dirty-tracking: explicit prior baseUrl survives an untouched editor save (preserve user choice)', () => {
	const OVERRIDE = [{
		id: 'zgci-h3', partial: true, baseUrl: 'https://user-chosen.example.com',
		models: ['minimax-h3'], modalities: ['video'],
	}];
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = formWith(calls, { customProfiles: JSON.stringify(OVERRIDE) });
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:zgci-h3')[0];
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	const entry = JSON.parse(op.value).find((e) => e.id === 'zgci-h3');
	assert.equal(entry.baseUrl, 'https://user-chosen.example.com', 'explicit prior baseUrl preserved');
	// protocol/online were never explicit: they must NOT appear.
	assert.equal('protocol' in entry, false, 'protocol never explicit → stays absent');
	assert.equal('online' in entry, false, 'online never explicit → stays absent');
});

test('dirty-tracking: full custom (non-partial) editor save still writes every connection field', () => {
	const FULL = [{
		id: 'my-custom', protocol: 'openai-video-compatible', baseUrl: 'https://custom.example.com',
		models: ['m1'], modalities: ['video'], online: true,
	}];
	const { card, runtime } = loadModule(payload());
	const calls = [];
	const form = formWith(calls, { customProfiles: JSON.stringify(FULL) });
	let tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	const cardEl = findByKey(tree, 'profcard:my-custom')[0];
	assert.ok(cardEl, 'full custom card rendered');
	findByType(cardEl, 'button', (b) => textOf(b) === 'custom.edit')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'custom.update')[0].props.onClick();
	runtime.reuse();
	tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	findByType(tree, 'button', (b) => textOf(b) === 'settings.save')[0].props.onClick();
	const op = calls.find((o) => o.path[0] === 'customProfiles');
	const entry = JSON.parse(op.value).find((e) => e.id === 'my-custom');
	assert.equal(entry.protocol, 'openai-video-compatible', 'full entries materialize standalone: protocol required');
	assert.equal(entry.baseUrl, 'https://custom.example.com');
	assert.equal(entry.online, true);
	assert.equal('partial' in entry, false, 'full custom stays a full entry');
});

// --- legacy-shape migration notice --------------------------------------------

test('legacy notice: partial entries carrying explicit connection fields trigger the migration warning', () => {
	const LEGACY = [{
		id: 'zgci-h3', partial: true, protocol: 'openai-video-compatible',
		baseUrl: 'https://hub.zgci.org', models: ['minimax-h3'], modalities: ['video'], online: false,
	}];
	const { card, dictionaries } = loadModule(payload());
	const form = formWith([], { customProfiles: JSON.stringify(LEGACY) });
	// Render with the real zh dictionary so {ids}/{n} substitution happens.
	const zhT = T_OF(dictionaries[0].zh ?? dictionaries[0]);
	const tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: zhT });
	const notice = findByKey(tree, 'legacy-notice');
	assert.equal(notice.length, 1, 'legacy notice rendered for old-shape partial');
	const body = textOf(notice[0]);
	assert.ok(body.includes('zgci-h3'), 'notice names the affected provider id');
	assert.ok(body.includes('还原为内置默认'), 'notice guides the user to the manual revert flow');
	assert.ok(body.includes('不阻止使用'), 'notice states it does not block usage');
});

test('legacy notice: sparse partials and full custom entries do NOT trigger the warning', () => {
	const CLEAN = [
		{ id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'] },
		{ id: 'my-custom', protocol: 'openai-video-compatible', baseUrl: 'https://c.example.com', models: ['m1'], modalities: ['video'], online: true },
	];
	const { card } = loadModule(payload());
	const form = formWith([], { customProfiles: JSON.stringify(CLEAN) });
	const tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	assert.equal(findByKey(tree, 'legacy-notice').length, 0, 'no notice for sparse partial + full custom');
});

test('legacy notice: never auto-rewrites — customProfiles stays byte-identical without user action', () => {
	const LEGACY = [{
		id: 'zgci-h3', partial: true, baseUrl: 'https://hub.zgci.org',
		models: ['minimax-h3'], modalities: ['video'],
	}];
	const raw = JSON.stringify(LEGACY);
	const { card } = loadModule(payload());
	const calls = [];
	const form = formWith(calls, { customProfiles: raw });
	card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	// No write ops are issued by merely rendering the notice.
	assert.equal(calls.filter((o) => o.path[0] === 'customProfiles').length, 0, 'rendering the notice never mutates customProfiles');
});

test('legacy notice: online-only explicit partial also counts as legacy shape', () => {
	const LEGACY = [{ id: 'zgci-h3', partial: true, online: true, models: ['minimax-h3'], modalities: ['video'] }];
	const { card } = loadModule(payload());
	const form = formWith([], { customProfiles: JSON.stringify(LEGACY) });
	const tree = card({ view: 'page', form, directMutate: async () => ({ ok: true }), t: T });
	assert.equal(findByKey(tree, 'legacy-notice').length, 1, 'explicit online:true on a partial is legacy shape');
});
