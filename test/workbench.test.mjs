// Workbench round: the two token-gated routes (GET /synthmedia/api/workbench,
// POST /synthmedia/api/generate), the inventory shaper, the submit validator,
// the client template/activation surface and a rendered workbench form.
// React-free: the client checks use the same element-tree technique as
// render-ia.test.mjs. NO real provider call is made anywhere in this file:
// the only apply() fixture uses a protocolVerified=false profile, which the
// ark adapter refuses BEFORE any network I/O.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = readFileSync(join(root, 'client', 'client.js'), 'utf8');
const BUILT = readFileSync(join(root, 'lib', 'client.js'), 'utf8');

const {
  createWorkbenchRoute, createGenerateRoute, buildWorkbenchPayload, parseGenerateRequest,
  MAX_BODY_BYTES, MAX_PROMPT_CHARS,
} = await import('../lib/workbench.js');
const { SynthError } = await import('../lib/errors.js');

const TOKEN = 'a'.repeat(32);

// --- inventory shaping (pure) ---------------------------------------------------

const INVENTORY_INPUT = [
  {
    id: 'bza-seedance', protocol: 'volcengine-ark-compatible', modalities: ['video'],
    models: ['doubao-seedance-2.5', 'doubao-seedance-2.0-mini'],
    modelCapabilities: {
      'doubao-seedance-2.5': {
        id: 'doubao-seedance-2.5', protocol: 'volcengine-ark-compatible', modality: 'video',
        minDurationSeconds: 2, maxDurationSeconds: 30, sizes: ['480p', '720p', '1080p'],
        ratios: ['16:9', '9:16'], notes: 'Seedance 2.5',
      },
      'doubao-seedance-2.0-mini': { id: 'doubao-seedance-2.0-mini', protocol: 'volcengine-ark-compatible', modality: 'video', maxDurationSeconds: 10, sizes: ['720p'] },
    },
    online: true, protocolVerified: true, liveVerified: true, realSubmitAllowed: true,
    priority: 1, effectiveDefault: true, ecosystem: 'seedance', supported: true,
  },
  {
    id: 'bza-seedream', protocol: 'volcengine-ark-compatible', modalities: ['image'],
    models: ['doubao-seedream-5.0-pro'],
    modelCapabilities: {
      'doubao-seedream-5.0-pro': { id: 'doubao-seedream-5.0-pro', protocol: 'volcengine-ark-compatible', modality: 'image', sizes: ['2K', '4K'], formats: ['png', 'jpeg'], notes: 'pro' },
    },
    online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true,
  },
  { id: 'bza-seed-tts', protocol: 'volcengine-ark-compatible', modalities: ['audio'], models: ['doubao-seed-tts-2.0'], online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true },
  { id: 'inline-text', protocol: 'openai-chat-compatible', modalities: ['text'], models: ['tm'], online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true },
  { id: 'blocked-video', protocol: 'minimax-video-compatible', modalities: ['video'], models: ['MiniMax-H3'], online: true, protocolVerified: false, liveVerified: false, realSubmitAllowed: false },
];

test('workbench payload lists only image/video backends and keeps capability data', () => {
  const payload = buildWorkbenchPayload(INVENTORY_INPUT, { defaults: { image: 'bza-seedream' } });
  assert.deepEqual(payload.modalities, ['image', 'video']);
  const ids = payload.backends.map((b) => b.id).sort();
  assert.deepEqual(ids, ['blocked-video', 'bza-seedance', 'bza-seedream'], 'audio/text backends are dropped');
  const video = payload.backends.find((b) => b.id === 'bza-seedance');
  assert.deepEqual(video.modalities, ['video']);
  const model = video.models.find((m) => m.id === 'doubao-seedance-2.5');
  assert.equal(model.modality, 'video');
  assert.deepEqual(model.sizes, ['480p', '720p', '1080p']);
  assert.deepEqual(model.ratios, ['16:9', '9:16']);
  assert.equal(model.minDurationSeconds, 2);
  assert.equal(model.maxDurationSeconds, 30);
  assert.equal(model.notes, 'Seedance 2.5');
  assert.equal(video.priority, 1);
  assert.equal(video.effectiveDefault, true);
  assert.equal(video.ecosystem, 'seedance');
  const image = payload.backends.find((b) => b.id === 'bza-seedream');
  assert.deepEqual(image.models[0].formats, ['png', 'jpeg']);
  // Defaults: configured profile wins; the blocked video profile is never picked.
  assert.deepEqual(payload.defaults.image, { backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro' });
  assert.equal(payload.defaults.video.backend, 'bza-seedance');
  assert.equal(payload.limits.maxBodyBytes, MAX_BODY_BYTES);
  assert.equal(payload.limits.maxPromptChars, MAX_PROMPT_CHARS);
});

test('workbench payload drops a model whose capability names a non-workbench modality', () => {
  const payload = buildWorkbenchPayload([{
    id: 'mixed', modalities: ['video', 'audio'], models: ['v1', 'a1'],
    modelCapabilities: {
      v1: { id: 'v1', modality: 'video', sizes: ['720p'] },
      a1: { id: 'a1', modality: 'audio' },
    },
    online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true,
  }]);
  assert.deepEqual(payload.backends.map((b) => b.id), ['mixed']);
  assert.deepEqual(payload.backends[0].models.map((m) => m.id), ['v1']);
  assert.deepEqual(payload.backends[0].modalities, ['video']);
});

test('workbench payload never carries connection or credential fields', () => {
  const payload = buildWorkbenchPayload([{
    id: 'leaky', protocol: 'openai-video-compatible', modalities: ['video'], models: ['m'],
    modelCapabilities: { m: { id: 'm', modality: 'video' } },
    online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true,
    // Fields a careless caller might attach — the shaper must not copy them.
    baseUrl: 'https://secret.example/v1', authEnv: 'SYNTHMEDIA_SECRET_KEY', apiKey: 'sk-do-not-leak-123456',
  }]);
  const text = JSON.stringify(payload);
  assert.ok(!text.includes('secret.example'), 'no base URL');
  assert.ok(!text.includes('SYNTHMEDIA_SECRET_KEY'), 'no credential env name');
  assert.ok(!text.includes('sk-do-not-leak'), 'no credential value');
});

// --- submit validation (pure) ---------------------------------------------------

test('parseGenerateRequest accepts a minimal image request and trims the prompt', () => {
  const parsed = parseGenerateRequest({ backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image', prompt: '  a red boat  ' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.request.prompt, 'a red boat');
  assert.equal(parsed.request.modality, 'image');
  assert.equal('size' in parsed.request, false);
});

test('parseGenerateRequest rejects every malformed field with a structured code', () => {
  const base = { backend: 'b', model: 'm', modality: 'image', prompt: 'x' };
  const cases = [
    [null, 'E_BODY'],
    [[], 'E_BODY'],
    [{ ...base, backend: '' }, 'E_BACKEND'],
    [{ ...base, backend: 'bad id with spaces' }, 'E_BACKEND'],
    [{ ...base, model: '' }, 'E_MODEL'],
    [{ ...base, modality: 'audio' }, 'E_MODALITY'],
    [{ ...base, modality: 'text' }, 'E_MODALITY'],
    [{ ...base, prompt: '   ' }, 'E_PROMPT'],
    [{ ...base, prompt: 'x'.repeat(MAX_PROMPT_CHARS + 1) }, 'E_PROMPT'],
    [{ ...base, negativePrompt: 42 }, 'E_NEGATIVE_PROMPT'],
    [{ ...base, size: '../../etc/passwd' }, 'E_SIZE'],
    [{ ...base, durationSeconds: 0 }, 'E_DURATION'],
    [{ ...base, durationSeconds: 9999 }, 'E_DURATION'],
    [{ ...base, durationSeconds: '5' }, 'E_DURATION'],
    [{ ...base, seed: -1 }, 'E_SEED'],
    [{ ...base, seed: 1.5 }, 'E_SEED'],
    [{ ...base, firstFrame: '/etc/passwd' }, 'E_FRAMES'],
    [{ ...base, firstFrame: 'data:image/jpeg;base64,AAAA' }, 'E_FRAMES'], // frames are video-only
  ];
  for (const [body, code] of cases) {
    const parsed = parseGenerateRequest(body);
    assert.equal(parsed.ok, false, JSON.stringify(body).slice(0, 60));
    assert.equal(parsed.code, code, JSON.stringify(body).slice(0, 60));
  }
});

test('parseGenerateRequest accepts inline frame data URIs for video only', () => {
  const parsed = parseGenerateRequest({
    backend: 'bza-seedance', model: 'doubao-seedance-2.5', modality: 'video', prompt: 'push in',
    firstFrame: 'data:image/jpeg;base64,AAAA', lastFrame: 'data:image/png;base64,BBBB',
  });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.request.images.map((i) => i.role), ['first_frame', 'last_frame']);
});

// --- HTTP routes over a real server ---------------------------------------------

async function serve(route) {
  const server = createServer((req, res) => { void route.handler(req, res); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('workbench route: token gate, session requirement and method gate', async () => {
  const route = createWorkbenchRoute({ token: TOKEN, backends: () => INVENTORY_INPUT });
  const { server, base } = await serve(route);
  try {
    const noToken = await fetch(`${base}/synthmedia/api/workbench?session=s1`);
    assert.equal(noToken.status, 403);
    assert.equal((await noToken.json()).error.code, 'E_UNAUTHORIZED');

    const forged = await fetch(`${base}/synthmedia/api/workbench?token=${'b'.repeat(32)}&session=s1`);
    assert.equal(forged.status, 403, 'same-length forged token is refused');

    const noSession = await fetch(`${base}/synthmedia/api/workbench?token=${TOKEN}`);
    assert.equal(noSession.status, 400);
    assert.equal((await noSession.json()).error.code, 'E_SESSION');

    const wrongMethod = await fetch(`${base}/synthmedia/api/workbench?token=${TOKEN}&session=s1`, { method: 'POST' });
    assert.equal(wrongMethod.status, 405);

    const headerToken = await fetch(`${base}/synthmedia/api/workbench?session=s1`, { headers: { 'x-synthmedia-token': TOKEN } });
    assert.equal(headerToken.status, 200, 'the header carries the token too');
    const payload = await headerToken.json();
    assert.ok(payload.backends.every((b) => b.modalities.every((m) => m === 'image' || m === 'video')));
  } finally {
    server.close();
  }
});

test('generate route: every rejection answers sanitized structured JSON', async () => {
  const started = [];
  const route = createGenerateRoute({
    token: TOKEN,
    start: async (req, session) => { started.push([req, session]); return { id: 'job-1', backend: req.backend, model: req.model, modality: req.modality, status: 'running', progress: 0 }; },
  });
  const { server, base } = await serve(route);
  const url = (token = TOKEN, session = 'sess-1') =>
    `${base}/synthmedia/api/generate?${token === null ? '' : `token=${token}&`}session=${session}`;
  const post = (body, target = url()) => fetch(target, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  try {
    const noToken = await post({ backend: 'b', model: 'm', modality: 'image', prompt: 'x' }, url(null));
    assert.equal(noToken.status, 403);

    const noSession = await post({ backend: 'b', model: 'm', modality: 'image', prompt: 'x' }, `${base}/synthmedia/api/generate?token=${TOKEN}`);
    assert.equal(noSession.status, 400);
    assert.equal((await noSession.json()).error.code, 'E_SESSION');

    const badJson = await post('{not json');
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error.code, 'E_JSON');

    const emptyPrompt = await post({ backend: 'b', model: 'm', modality: 'image', prompt: '   ' });
    assert.equal(emptyPrompt.status, 400);
    assert.equal((await emptyPrompt.json()).error.code, 'E_PROMPT');

    const badModality = await post({ backend: 'b', model: 'm', modality: 'audio', prompt: 'x' });
    assert.equal(badModality.status, 400);
    assert.equal((await badModality.json()).error.code, 'E_MODALITY');

    const pathFrame = await post({ backend: 'b', model: 'm', modality: 'video', prompt: 'x', firstFrame: '/etc/passwd' });
    assert.equal(pathFrame.status, 400);
    assert.equal((await pathFrame.json()).error.code, 'E_FRAMES');

    const oversized = await post({ backend: 'b', model: 'm', modality: 'image', prompt: 'x'.repeat(MAX_BODY_BYTES + 64) });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, 'E_BODY_TOO_LARGE');

    const wrongMethod = await fetch(url(), { method: 'GET' });
    assert.equal(wrongMethod.status, 405);

    assert.equal(started.length, 0, 'nothing reached the JobManager');

    const ok = await post({ backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image', prompt: 'a boat', size: '2K', seed: 7 });
    assert.equal(ok.status, 201);
    const answer = await ok.json();
    assert.equal(answer.job.id, 'job-1');
    assert.equal(started.length, 1);
    assert.equal(started[0][1], 'sess-1', 'the submitting session owns the job');
    assert.equal(started[0][0].prompt, 'a boat');
    assert.equal(started[0][0].size, '2K');
    assert.equal(started[0][0].seed, 7);
  } finally {
    server.close();
  }
});

test('generate route: a start() failure is sanitized and never leaks a key', async () => {
  const route = createGenerateRoute({
    token: TOKEN,
    start: async () => { throw new SynthError('E_NO_BACKEND', 'unknown backend; token sk-super-secret-value-123', 'router'); },
  });
  const { server, base } = await serve(route);
  try {
    const res = await fetch(`${base}/synthmedia/api/generate?token=${TOKEN}&session=s1`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backend: 'nope', model: 'm', modality: 'image', prompt: 'x' }),
    });
    assert.equal(res.status, 400);
    const text = await res.text();
    assert.ok(!text.includes('sk-super-secret-value-123'), 'credential-shaped text is redacted');
    assert.match(text, /E_NO_BACKEND/);
  } finally {
    server.close();
  }
});

test('generate route: an oversized CHUNKED body is refused while streaming', async () => {
  // No content-length header ⇒ the early check cannot fire; the streaming cap
  // must still refuse and must never buffer the whole body.
  const { request } = await import('node:http');
  let started = 0;
  const route = createGenerateRoute({
    token: TOKEN,
    start: async () => { started += 1; return { id: 'never', backend: 'b', model: 'm', modality: 'image', status: 'running', progress: 0 }; },
  });
  const { server, base } = await serve(route);
  try {
    const status = await new Promise((resolve, reject) => {
      const req = request(`${base}/synthmedia/api/generate?token=${TOKEN}&session=s1`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
      }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      const chunk = Buffer.alloc(64 * 1024, 0x61);
      let sent = 0;
      const push = () => {
        while (sent < MAX_BODY_BYTES + 128 * 1024) {
          sent += chunk.length;
          if (!req.write(chunk)) { req.once('drain', push); return; }
        }
        req.end();
      };
      push();
    });
    assert.equal(status, 413);
    assert.equal(started, 0, 'an oversized body never reaches the JobManager');
  } finally {
    server.close();
  }
});

// --- apply(): the routes are really registered and the job is session-owned -----

test('apply(): workbench routes registered, token injected, submitted job owned by the session', async () => {
  const { apply } = await import('../lib/index.js');
  const out = mkdtempSync(join(tmpdir(), 'synthmedia-wb-'));
  const routes = [];
  const injectListeners = [];
  const webCtx = {
    webServer: undefined,
    register: (route) => { routes.push(route); return () => {}; },
    getOrigin: () => 'http://127.0.0.1:3080',
    on: (name, fn) => { injectListeners.push({ name, fn }); return () => {}; },
  };
  webCtx.webServer = webCtx;
  const ctx = {
    tools: { register: () => undefined },
    get: (name) => (name === 'webServer' ? webCtx : undefined),
    inject: (deps, cb) => { cb(Array.isArray(deps) && deps.includes('webServer') ? webCtx : ctx); },
  };
  try {
    apply(ctx, {
      outputDir: out,
      backends: {
        // protocolVerified=false ⇒ the ark adapter refuses BEFORE any network I/O.
        'fake-image': {
          protocol: 'volcengine-ark-compatible', model: 'doubao-seedream-5.0-flash',
          models: ['doubao-seedream-5.0-flash'], modalities: ['image'],
          baseUrl: 'http://127.0.0.1:1', authStyle: 'none', online: true, timeoutMs: 2000,
          protocolVerified: false, paths: { submit: '/images/generations' },
        },
      },
    });
    const workbench = routes.find((r) => r.path === '/synthmedia/api/workbench');
    const generate = routes.find((r) => r.path === '/synthmedia/api/generate');
    assert.ok(workbench && generate, 'both workbench routes are registered');
    assert.equal(routes.filter((r) => r.path === '/synthmedia/api/jobs').length, 1, 'the jobs route is untouched');

    const table = [];
    for (const listener of injectListeners) if (listener.name === 'webserver/index-inject') listener.fn(table);
    const tokenRow = table.find((row) => row && row.name === '__SYNTHMEDIA_JOBS_TOKEN__');
    assert.ok(tokenRow, 'the page token is injected');
    const token = String(tokenRow.value);

    const { server, base } = await serve(workbench);
    const inv = await (await fetch(`${base}/synthmedia/api/workbench?token=${token}&session=sess-wb`)).json();
    server.close();
    // apply() merges the fixture over the built-in presets, so the inventory
    // carries the real profile set plus the fixture — audio/text never appear.
    const listed = inv.backends.map((b) => b.id);
    assert.ok(listed.includes('fake-image'), 'the fixture profile is listed');
    assert.ok(!listed.includes('bza-seed-tts'), 'audio backends stay out of the workbench');
    const fake = inv.backends.find((b) => b.id === 'fake-image');
    assert.equal(fake.realSubmitAllowed, false, 'an unverified profile never claims real submit');
    assert.deepEqual(fake.models[0].sizes, ['2K']);
    assert.equal(fake.models[0].modality, 'image');
    assert.ok(inv.defaults.image.backend.length > 0);
    assert.ok(listed.includes(inv.defaults.image.backend));

    const { server: genServer, base: genBase } = await serve(generate);
    const res = await fetch(`${genBase}/synthmedia/api/generate?token=${token}&session=sess-wb`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backend: 'fake-image', model: 'doubao-seedream-5.0-flash', modality: 'image', prompt: 'a boat' }),
    });
    assert.equal(res.status, 201);
    const { job } = await res.json();
    assert.equal(job.owner, 'sess-wb', 'the workbench job is owned by the submitting session');
    assert.equal(job.backend, 'fake-image');
    genServer.close();

    const onDisk = JSON.parse(readFileSync(join(out, job.id, 'job.json'), 'utf8'));
    assert.equal(onDisk.owner, 'sess-wb');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// --- client template ------------------------------------------------------------

test('client template: workbench tab, endpoints and bilingual keys', () => {
  const zhBlock = TEMPLATE.slice(0, TEMPLATE.indexOf('const en ='));
  const enBlock = TEMPLATE.slice(TEMPLATE.indexOf('const en ='));
  for (const key of [
    'wb.tab', 'wb.description', 'wb.degraded', 'wb.modality.image', 'wb.modality.video',
    'wb.backend', 'wb.model', 'wb.prompt', 'wb.negativePrompt', 'wb.size', 'wb.duration', 'wb.seed',
    'wb.submit', 'wb.submitting', 'wb.submitError', 'wb.cancel', 'wb.refreshJob', 'wb.artifacts',
    'wb.download', 'wb.jobMissing', 'wb.noModels', 'wb.submitBlocked',
  ]) {
    assert.ok(zhBlock.includes(`'${key}':`), `${key} zh`);
    assert.ok(enBlock.includes(`'${key}':`), `${key} en`);
  }
  assert.match(TEMPLATE, /id: 'synthmedia-workbench'/);
  assert.match(TEMPLATE, /order: 19/);
  assert.match(TEMPLATE, /'\/synthmedia\/api\/workbench\?token=' \+ encodeURIComponent\(jobsToken\)/);
  assert.match(TEMPLATE, /'\/synthmedia\/api\/generate\?token=' \+ encodeURIComponent\(jobsToken\)/);
  // The form posts to the generate route and previews through the artifact route.
  assert.match(TEMPLATE, /method: 'POST', headers: \{ 'Content-Type': 'application\/json' \}/);
  assert.match(TEMPLATE, /\?disposition=inline/);
  // A missing token must degrade to a notice, never a blank pane.
  assert.match(TEMPLATE, /const available = workbenchEndpoint !== '' && generateEndpoint !== ''/);
  assert.match(TEMPLATE, /!available \? jsx\.jsx\('div', \{ style: styles\.note, children: t\('wb\.degraded'\) \}\)/);
});

// --- client activation + rendered form -----------------------------------------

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
function textOf(node) { return collectStrings(node).join(''); }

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
    useRef(v) { const i = idx++; if (!(i in hooks)) hooks[i] = { current: v }; return hooks[i]; },
    // Memoize by deps like React does: a callback that closes over a changed
    // state value (jobId) must be REBUILT, or the polling effect keeps the
    // first render's closure and never polls.
    useCallback(fn, deps) {
      const i = idx++;
      const prev = hooks[i];
      const same = prev !== undefined && Array.isArray(deps) && Array.isArray(prev.deps)
        && prev.deps.length === deps.length && deps.every((d, k) => Object.is(d, prev.deps[k]));
      if (!same) hooks[i] = { fn, deps };
      return hooks[i].fn;
    },
    useEffect(fn) { effects.push(fn); },
  };
  const jsxRuntime = {
    jsx: (type, props, key) => ({ type, props: props ?? {}, key }),
    jsxs: (type, props, key) => ({ type, props: props ?? {}, key }),
  };
  return { react, jsxRuntime, reuse() { idx = 0; effects = []; }, drain() { const e = effects; effects = []; return e; } };
}

/** Load the BUILT bundle, apply it against a fake cordis ctx, capture slots. */
function activate(jobsToken) {
  const spec = { factory: undefined };
  const windowStub = {
    __ModuleLoader__: { load: (m) => { spec.factory = m.factory; } },
    ...(jobsToken === undefined ? {} : { __SYNTHMEDIA_JOBS_TOKEN__: jobsToken }),
  };
  const runtime = createRuntime();
  new Function('window', BUILT)(windowStub);
  const mod = spec.factory((name) => (name === 'react' ? runtime.react : runtime.jsxRuntime));
  const views = [];
  const ctx = {
    effect: (fn) => { const d = typeof fn === 'function' ? fn() : undefined; return d; },
    locale: { register: () => () => {}, bind: () => (key) => key },
    configForms: { get: () => undefined },
    remote: { commands: { execute: async () => ({ kind: 'success', text: '', json: { jobs: [] } }) }, settings: { mutate: async () => ({}) } },
    slots: {
      inject: (_seat, factory) => { factory(); return () => {}; },
      register: (def, component) => { views.push({ def, component }); return def; },
    },
    get: () => undefined,
    inject: () => {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }),
    head: { appendChild() {} },
    querySelector: () => null,
  };
  try { mod.apply(ctx); } finally { globalThis.document = previousDocument; }
  return { views, runtime };
}

test('client activation: the workbench tab is registered and receives the token endpoints', () => {
  const { views } = activate('f'.repeat(32));
  const conversationViews = views.filter((v) => v.def.name === 'conversation.view');
  const wb = conversationViews.find((v) => v.def.id === 'synthmedia-workbench');
  assert.ok(wb, 'workbench conversation.view registered');
  assert.equal(wb.def.name, 'conversation.view');
  assert.equal(wb.def.order, 19);
  assert.equal(typeof wb.def.label(), 'string');
  assert.equal(wb.def.label(), 'wb.tab');
  const injected = wb.def.inject('sess-42');
  assert.equal(injected.sessionId, 'sess-42');
  assert.equal(injected.workbenchEndpoint, '/synthmedia/api/workbench?token=' + 'f'.repeat(32));
  assert.equal(injected.generateEndpoint, '/synthmedia/api/generate?token=' + 'f'.repeat(32));
  assert.equal(typeof injected.execute, 'function');
  // The media view keeps its endpoint through props (it used to read a free variable).
  const media = conversationViews.find((v) => v.def.id === 'synthmedia');
  assert.equal(media.def.inject('sess-42').jobsEndpoint, '/synthmedia/api/jobs?token=' + 'f'.repeat(32));
});

test('client activation: without a page token the workbench degrades to a notice', () => {
  const { views, runtime } = activate(undefined);
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const props = wb.def.inject('sess-1');
  assert.equal(props.workbenchEndpoint, '');
  const tree = wb.component({ ...props, t: (key) => key });
  assert.ok(textOf(tree).includes('wb.degraded'), 'the degrade notice is rendered');
  assert.equal(findByType(tree, 'textarea').length, 0, 'no form without the token endpoints');
  assert.equal(runtime.drain().length >= 0, true);
});

test('rendered workbench: inventory → prompt → submit → polled job with inline artifact preview', async () => {
  const { views, runtime } = activate('c'.repeat(32));
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const calls = [];
  const INVENTORY = {
    modalities: ['image', 'video'],
    backends: [{
      id: 'bza-seedream', protocol: 'volcengine-ark-compatible', modalities: ['image'],
      models: [{ id: 'doubao-seedream-5.0-pro', modality: 'image', sizes: ['2K', '4K'], formats: ['png'], notes: 'pro' }],
      online: true, protocolVerified: true, liveVerified: true, realSubmitAllowed: true, priority: 1, effectiveDefault: true,
    }],
    defaults: { image: { backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro' } },
    limits: { maxPromptChars: 8000 },
    artifactBase: 'http://127.0.0.1:3080/synthmedia/api/artifact',
  };
  const JOB = {
    id: 'job-9', backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image',
    status: 'succeeded', progress: 100, createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    artifacts: [{ path: '/out/job-9/result.jpg', kind: 'image', bytes: 2048 }],
  };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target.includes('/synthmedia/api/workbench')) return { ok: true, status: 200, json: async () => INVENTORY };
    if (target.includes('/synthmedia/api/generate')) {
      return { ok: true, status: 201, json: async () => ({ job: { id: 'job-9', status: 'running', progress: 10, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image' } }) };
    }
    if (target.includes('/synthmedia/api/jobs')) {
      return { ok: true, status: 200, json: async () => ({ jobs: [JOB], downloadBase: 'http://127.0.0.1:3080/synthmedia/api/artifact' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let cleanups = [];
  const render = () => {
    runtime.reuse();
    const tree = wb.component({ ...wb.def.inject('sess-9'), t: (key) => key });
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    cleanups = [];
    for (const effect of runtime.drain()) {
      const dispose = effect();
      if (typeof dispose === 'function') cleanups.push(dispose);
    }
    return tree;
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  try {
    let tree = render();
    await flush();
    tree = render(); // inventory effect resolved
    await flush();
    tree = render();
    assert.ok(calls.some((c) => c.url.includes('/synthmedia/api/workbench')), 'the inventory is fetched');
    const backendSelect = findByType(tree, 'select', (s) => s.props['data-field'] === 'synthmedia-wb-backend')[0];
    const modelSelect = findByType(tree, 'select', (s) => s.props['data-field'] === 'synthmedia-wb-model')[0];
    assert.ok(backendSelect && modelSelect, 'backend and model selects render');
    assert.equal(backendSelect.props.value, 'bza-seedream');
    assert.equal(modelSelect.props.value, 'doubao-seedream-5.0-pro');

    const prompt = findByType(tree, 'textarea', (t) => t.props['data-field'] === 'synthmedia-wb-prompt')[0];
    assert.ok(prompt, 'prompt textarea renders');
    prompt.props.onChange({ target: { value: 'a red paper boat' } });
    const size = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-size')[0];
    size.props.onChange({ target: { value: '2K' } });

    tree = render();
    const submit = findByType(tree, 'button', (b) => b.props['data-action'] === 'synthmedia-wb-submit')[0];
    assert.ok(submit, 'submit button renders');
    assert.notEqual(submit.props.disabled, true, 'submit is enabled once a prompt is typed');
    submit.props.onClick();
    await flush();
    tree = render();
    await flush();
    tree = render();

    const post = calls.find((c) => c.url.includes('/synthmedia/api/generate'));
    assert.ok(post, 'the submit POSTed to the generate route');
    assert.equal(post.init.method, 'POST');
    const body = JSON.parse(post.init.body);
    assert.deepEqual(body, { backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image', prompt: 'a red paper boat', size: '2K' });
    assert.ok(post.url.includes('session=sess-9'), 'the session travels with the submit');
    assert.ok(textOf(tree).includes('job-9'), 'the returned job id is shown');

    // The polled job carries an artifact: inline preview + download link.
    assert.ok(calls.some((c) => c.url.includes('/synthmedia/api/jobs')), 'the job status is polled over the token endpoint');
    const img = findByType(tree, 'img')[0];
    assert.ok(img, 'the image artifact previews inline');
    assert.match(String(img.props.src), /\/synthmedia\/api\/artifact\/job-9\/result\.jpg\?disposition=inline/);
    const download = findByType(tree, 'a', (a) => a.props.download === 'result.jpg')[0];
    assert.ok(download, 'a download link is offered');
    assert.equal(String(download.props.href).includes('disposition=inline'), false, 'the download link keeps attachment semantics');
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
  }
});
