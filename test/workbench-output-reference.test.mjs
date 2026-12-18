// Workbench round 2: the optional per-request output directory (default +
// custom bases, index, fenced artifact route) and reference images (validation,
// capability gate, wire mapping per protocol, client surface).
//
// NO real provider call: every backend here speaks to a localhost mock or is a
// pure in-process fake. Magic-byte fixtures are hand-built headers, never real
// photos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = readFileSync(join(root, 'client', 'client.js'), 'utf8');

const {
  createWorkbenchRoute, createGenerateRoute, buildWorkbenchPayload, parseGenerateRequest,
  MAX_BODY_BYTES, MAX_REFERENCE_IMAGES, MAX_REFERENCE_IMAGE_DATA_URI_CHARS, MAX_OUTPUT_DIR_CHARS,
} = await import('../lib/workbench.js');
const { JobManager, JOB_INDEX_DIR } = await import('../lib/jobs.js');
const { createArtifactRoute } = await import('../lib/task-agent.js');
const { createArkBackend } = await import('../lib/backends/ark.js');
const { createMinimaxBackend } = await import('../lib/backends/minimax.js');
const { createBackend } = await import('../lib/backends/index.js');
const { modelCapabilitiesFor, MODEL_PRESETS, PROTOCOL_ARK, PROTOCOL_MINIMAX_VIDEO } = await import('../lib/presets.js');

const TOKEN = 'd'.repeat(32);

// --- fixtures ------------------------------------------------------------------

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24, 0x11)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24, 0x22)]);
const WEBP = Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.alloc(4, 0x24), Buffer.from('WEBP', 'latin1'), Buffer.alloc(16, 0x25)]);
const dataUri = (mime, bytes) => `data:${mime};base64,${bytes.toString('base64')}`;
const PNG_URI = dataUri('image/png', PNG);
const JPEG_URI = dataUri('image/jpeg', JPEG);
const WEBP_URI = dataUri('image/webp', WEBP);

function tmp(prefix = 'synthmedia-wb2-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** In-process fake backend: one inline image artifact, no network at all. */
function fakeBackend(id, options = {}) {
  const model = options.model ?? 'm';
  const caps = {
    modalities: [options.modality ?? 'image'],
    models: [model],
    online: true,
    protocolVerified: true,
    liveVerified: false,
    realSubmitAllowed: true,
    protocol: 'volcengine-ark-compatible',
    modelCapabilities: {
      [model]: {
        id: model, protocol: 'volcengine-ark-compatible', modality: options.modality ?? 'image',
        ...(options.referenceImages ? { referenceImages: true, maxReferenceImages: options.maxReferenceImages ?? 4 } : {}),
      },
    },
  };
  const seen = [];
  return {
    seen,
    backend: {
      id,
      capabilities: () => caps,
      create: async (req) => { seen.push(req); return { remoteId: 'remote-1', inline: { bytes: Buffer.from('IMAGEBYTES'), mimeType: 'image/png' } }; },
      poll: async () => ({ status: 'succeeded', progress: 100 }),
      fetch: async () => ({ bytes: Buffer.from('IMAGEBYTES'), mimeType: 'image/png' }),
    },
  };
}

function managerWith(out, fake) {
  return new JobManager(
    { outputDir: out, defaultTimeoutMs: 5000, backends: {} },
    new Map([[fake.backend.id, fake.backend]]),
  );
}

async function serve(route) {
  const server = createServer((req, res) => { void route.handler(req, res); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// --- limits + payload ----------------------------------------------------------

test('workbench payload exposes the output-dir default and the new limits', () => {
  const payload = buildWorkbenchPayload([{
    id: 'b', modalities: ['image'], models: ['m'],
    modelCapabilities: { m: { id: 'm', modality: 'image', referenceImages: true, maxReferenceImages: 2 } },
    online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true,
  }], { defaultOutputDir: '/tmp/default-out' });
  assert.equal(payload.defaultOutputDir, '/tmp/default-out');
  assert.equal(payload.limits.maxOutputDirChars, MAX_OUTPUT_DIR_CHARS);
  assert.equal(payload.limits.maxReferenceImages, MAX_REFERENCE_IMAGES);
  assert.equal(payload.limits.maxReferenceImageDataUriChars, MAX_REFERENCE_IMAGE_DATA_URI_CHARS);
  assert.equal(payload.limits.maxImageDataUriChars, MAX_REFERENCE_IMAGE_DATA_URI_CHARS);
  assert.equal(payload.limits.maxTotalImages, MAX_REFERENCE_IMAGES + 2);
  assert.equal(payload.limits.maxBodyBytes, MAX_BODY_BYTES);
  assert.equal(MAX_BODY_BYTES, 16 * 1024 * 1024, 'the body cap was raised for inline reference images');
  const model = payload.backends[0].models[0];
  assert.equal(model.supportsReferenceImages, true);
  assert.equal(model.maxReferenceImages, 2);
});

test('workbench payload omits reference support for a model that does not declare it', () => {
  const payload = buildWorkbenchPayload([{
    id: 'b', modalities: ['image'], models: ['m'],
    modelCapabilities: { m: { id: 'm', modality: 'image' } },
    online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true,
  }]);
  const model = payload.backends[0].models[0];
  assert.equal('supportsReferenceImages' in model, false);
  assert.equal('defaultOutputDir' in payload, false);
});

test('workbench route answers the default output directory of the deployment', async () => {
  const route = createWorkbenchRoute({
    token: TOKEN,
    backends: () => [{
      id: 'b', modalities: ['image'], models: ['m'], modelCapabilities: { m: { id: 'm', modality: 'image' } },
      online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true,
    }],
    defaultOutputDir: () => '/srv/synthmedia-output',
  });
  const { server, base } = await serve(route);
  try {
    const payload = await (await fetch(`${base}/synthmedia/api/workbench?token=${TOKEN}&session=s1`)).json();
    assert.equal(payload.defaultOutputDir, '/srv/synthmedia-output');
  } finally { server.close(); }
});

// --- parse: reference images ---------------------------------------------------

test('parseGenerateRequest accepts verified jpeg/png/webp reference images', () => {
  const parsed = parseGenerateRequest({
    backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image', prompt: 'a boat',
    referenceImages: [PNG_URI, JPEG_URI, WEBP_URI],
  });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.request.images.map((i) => i.role), ['reference_image', 'reference_image', 'reference_image']);
  assert.equal(parsed.request.images[0].dataUri, PNG_URI);
});

test('parseGenerateRequest keeps first/last frames and appends reference images', () => {
  const parsed = parseGenerateRequest({
    backend: 'bza-seedance', model: 'doubao-seedance-2.5', modality: 'video', prompt: 'push in',
    firstFrame: JPEG_URI, lastFrame: PNG_URI, referenceImages: [WEBP_URI],
  });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.request.images.map((i) => i.role), ['first_frame', 'last_frame', 'reference_image']);
});

test('parseGenerateRequest rejects every malformed reference image', () => {
  const base = { backend: 'b', model: 'm', modality: 'image', prompt: 'x' };
  const cases = [
    [{ ...base, referenceImages: '/etc/passwd' }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: ['/etc/passwd'] }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: ['https://example.com/a.png'] }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: ['data:image/gif;base64,R0lGODlhAQABAAAAACw='] }, 'E_REFERENCE_IMAGES'],
    // declared PNG, JPEG bytes ⇒ magic mismatch
    [{ ...base, referenceImages: [dataUri('image/png', JPEG)] }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: [dataUri('image/jpeg', PNG)] }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: [dataUri('image/webp', PNG)] }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: [42] }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: new Array(MAX_REFERENCE_IMAGES + 1).fill(PNG_URI) }, 'E_REFERENCE_IMAGES'],
    [{ ...base, referenceImages: ['data:image/png;base64,' + 'A'.repeat(MAX_REFERENCE_IMAGE_DATA_URI_CHARS)] }, 'E_REFERENCE_IMAGES'],
  ];
  for (const [body, code] of cases) {
    const parsed = parseGenerateRequest(body);
    assert.equal(parsed.ok, false, JSON.stringify(body).slice(0, 80));
    assert.equal(parsed.code, code, JSON.stringify(body).slice(0, 80));
  }
});

test('parseGenerateRequest caps the combined image count', () => {
  const parsed = parseGenerateRequest({
    backend: 'b', model: 'm', modality: 'video', prompt: 'x',
    firstFrame: JPEG_URI, lastFrame: PNG_URI,
    referenceImages: [PNG_URI, PNG_URI, PNG_URI, PNG_URI],
  });
  assert.equal(parsed.ok, true, 'frames + 4 references are still inside the combined cap');
  const tooMany = parseGenerateRequest({
    backend: 'b', model: 'm', modality: 'video', prompt: 'x',
    firstFrame: JPEG_URI, lastFrame: PNG_URI,
    referenceImages: [PNG_URI, PNG_URI, PNG_URI, PNG_URI, PNG_URI],
  });
  assert.equal(tooMany.ok, false);
});

// --- parse: output directory ---------------------------------------------------

test('parseGenerateRequest validates the optional output directory', () => {
  const base = { backend: 'b', model: 'm', modality: 'image', prompt: 'x' };
  const omitted = parseGenerateRequest(base);
  assert.equal(omitted.ok, true);
  assert.equal('outputDir' in omitted.request, false, 'omitted outputDir stays omitted (default behavior)');

  const blank = parseGenerateRequest({ ...base, outputDir: '   ' });
  assert.equal(blank.ok, true);
  assert.equal('outputDir' in blank.request, false, 'a blank outputDir falls back to the default');

  const custom = parseGenerateRequest({ ...base, outputDir: '  /srv/out  ' });
  assert.equal(custom.ok, true);
  assert.equal(custom.request.outputDir, '/srv/out', 'trimmed');

  for (const bad of [42, ['/srv/out'], '/srv/' + 'x'.repeat(MAX_OUTPUT_DIR_CHARS), '/srv/out\u0000evil', '/srv/out\nx']) {
    const parsed = parseGenerateRequest({ ...base, outputDir: bad });
    assert.equal(parsed.ok, false, String(bad).slice(0, 40));
    assert.equal(parsed.code, 'E_OUTPUT_DIR');
  }
});

// --- generate route ------------------------------------------------------------

test('generate route: outputDir and referenceImages reach start(); an unsupported model is refused first', async () => {
  const started = [];
  const route = createGenerateRoute({
    token: TOKEN,
    start: async (req, session) => {
      started.push([req, session]);
      return { id: 'job-1', backend: req.backend, model: req.model, modality: req.modality, status: 'running', progress: 0, outputDir: '/srv/out' };
    },
    referenceSupport: (backend, model) => (model === 'ref-model' ? true : false),
  });
  const { server, base } = await serve(route);
  const post = (body) => fetch(`${base}/synthmedia/api/generate?token=${TOKEN}&session=s1`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    const refused = await post({ backend: 'b', model: 'plain-model', modality: 'image', prompt: 'x', referenceImages: [PNG_URI] });
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).error.code, 'E_REFERENCE_IMAGES');
    assert.equal(started.length, 0, 'nothing was started for an unsupported model');

    const ok = await post({
      backend: 'b', model: 'ref-model', modality: 'image', prompt: 'x',
      outputDir: '/srv/out', referenceImages: [PNG_URI],
    });
    assert.equal(ok.status, 201);
    const answer = await ok.json();
    assert.equal(answer.job.outputDir, '/srv/out');
    assert.equal(started.length, 1);
    assert.equal(started[0][0].outputDir, '/srv/out');
    assert.deepEqual(started[0][0].images.map((i) => i.role), ['reference_image']);

    const badDir = await post({ backend: 'b', model: 'ref-model', modality: 'image', prompt: 'x', outputDir: 7 });
    assert.equal(badDir.status, 400);
    assert.equal((await badDir.json()).error.code, 'E_OUTPUT_DIR');
  } finally { server.close(); }
});

test('generate route: a body above the raised cap is still refused', async () => {
  const route = createGenerateRoute({ token: TOKEN, start: async () => { throw new Error('must not start'); } });
  const { server, base } = await serve(route);
  try {
    const res = await fetch(`${base}/synthmedia/api/generate?token=${TOKEN}&session=s1`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backend: 'b', model: 'm', modality: 'image', prompt: 'x'.repeat(MAX_BODY_BYTES) }),
    });
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error.code, 'E_BODY_TOO_LARGE');
  } finally { server.close(); }
});

// --- JobManager: output directories --------------------------------------------

test('JobManager: omitting outputDir keeps the default layout byte-for-byte', async () => {
  const out = tmp();
  try {
    const fake = fakeBackend('fake');
    const manager = managerWith(out, fake);
    const record = await manager.start({ backend: 'fake', model: 'm', modality: 'image', prompt: 'x' });
    const done = await manager.wait(record.id);
    assert.equal(done.status, 'succeeded');
    assert.equal(existsSync(join(out, record.id, 'job.json')), true);
    assert.equal(existsSync(join(out, record.id, 'result.png')), true);
    assert.equal('outputDir' in JSON.parse(readFileSync(join(out, record.id, 'job.json'), 'utf8')), false);
    assert.equal(existsSync(join(out, JOB_INDEX_DIR)), false, 'default jobs write no index pointer');
    assert.deepEqual((await manager.list()).map((r) => r.id), [record.id]);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('JobManager: a custom absolute output directory is created, persisted, listed and fetched', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-custom-');
  try {
    const fake = fakeBackend('fake');
    const manager = managerWith(out, fake);
    const record = await manager.start({ backend: 'fake', model: 'm', modality: 'image', prompt: 'x', outputDir: custom });
    const done = await manager.wait(record.id);
    assert.equal(done.status, 'succeeded');
    assert.equal(done.outputDir, custom);
    assert.equal(existsSync(join(custom, record.id, 'job.json')), true);
    assert.equal(existsSync(join(custom, record.id, 'result.png')), true);
    assert.equal(done.artifacts[0].path, join(custom, record.id, 'result.png'));
    // Index pointer + lookups.
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${record.id}.json`)), true);
    const fetched = await manager.get(record.id);
    assert.equal(fetched?.id, record.id);
    assert.equal(fetched?.outputDir, custom);
    assert.deepEqual((await manager.list()).map((r) => r.id), [record.id]);
    assert.equal(await manager.jobBaseDir(record.id), custom);
    assert.equal(await manager.resolveJobDir(record.id), join(custom, record.id));
    // A default-root job and a custom job coexist in one list.
    const second = await manager.start({ backend: 'fake', model: 'm', modality: 'image', prompt: 'y' });
    await manager.wait(second.id);
    const ids = (await manager.list()).map((r) => r.id).sort();
    assert.deepEqual(ids, [record.id, second.id].sort());
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
  }
});

test('JobManager: relative and ~/ output directories follow the configured outputDir semantics', () => {
  const out = tmp();
  try {
    const manager = managerWith(out, fakeBackend('fake'));
    assert.equal(manager.resolveOutputDir(undefined), resolve(out));
    assert.equal(manager.resolveOutputDir('   '), resolve(out));
    assert.equal(manager.resolveOutputDir('sub/dir'), resolve(process.cwd(), 'sub/dir'));
    assert.equal(manager.resolveOutputDir('/abs/dir'), resolve('/abs/dir'));
    assert.equal(manager.resolveOutputDir('~/media'), resolve(homedir(), 'media'));
    assert.throws(() => manager.resolveOutputDir('/abs/\u0000evil'), (err) => err.code === 'E_OUTPUT_DIR');
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('JobManager: an output directory that cannot be created fails with E_OUTPUT_DIR', async () => {
  const out = tmp();
  try {
    const blocked = join(out, 'a-file');
    writeFileSync(blocked, 'not a directory');
    const manager = managerWith(out, fakeBackend('fake'));
    await assert.rejects(
      () => manager.start({ backend: 'fake', model: 'm', modality: 'image', prompt: 'x', outputDir: blocked }),
      (err) => err.code === 'E_OUTPUT_DIR',
    );
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('JobManager: a broken or tampered index pointer never redirects a read', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-custom-');
  const decoy = tmp('synthmedia-decoy-');
  try {
    const fake = fakeBackend('fake');
    const manager = managerWith(out, fake);
    const record = await manager.start({ backend: 'fake', model: 'm', modality: 'image', prompt: 'x', outputDir: custom });
    await manager.wait(record.id);
    const indexFile = join(out, JOB_INDEX_DIR, `${record.id}.json`);

    // 1) pointer names a directory whose job.json carries ANOTHER id
    mkdirSync(join(decoy, record.id), { recursive: true });
    writeFileSync(join(decoy, record.id, 'job.json'), JSON.stringify({ id: 'someone-else' }));
    writeFileSync(indexFile, JSON.stringify({ id: record.id, baseDir: decoy }));
    assert.equal(await manager.get(record.id), undefined, 'a mismatched job.json is refused');
    assert.equal(await manager.resolveJobDir(record.id), undefined);
    assert.deepEqual((await manager.list()).map((r) => r.id), [], 'the tampered pointer is skipped, not listed');

    // 2) malformed pointer
    writeFileSync(indexFile, '{not json');
    assert.equal(await manager.get(record.id), undefined);
    assert.deepEqual((await manager.list()).map((r) => r.id), []);

    // 3) relative baseDir is never trusted
    writeFileSync(indexFile, JSON.stringify({ id: record.id, baseDir: '../elsewhere' }));
    assert.equal(await manager.resolveJobDir(record.id), undefined);

    // 4) the honest pointer still works
    writeFileSync(indexFile, JSON.stringify({ id: record.id, baseDir: custom }));
    assert.equal((await manager.get(record.id))?.id, record.id);
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
    rmSync(decoy, { recursive: true, force: true });
  }
});

// --- artifact route over a custom output directory ------------------------------

test('artifact route: a custom-directory artifact is served and every escape is a 404', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-custom-');
  const outside = tmp('synthmedia-outside-');
  try {
    const fake = fakeBackend('fake');
    const manager = managerWith(out, fake);
    const record = await manager.start({ backend: 'fake', model: 'm', modality: 'image', prompt: 'x', outputDir: custom });
    await manager.wait(record.id);
    const route = createArtifactRoute({ outputRoot: out, resolveJobDir: (id) => manager.resolveJobDir(id) });
    const { server, base } = await serve(route);
    try {
      const inline = await fetch(`${base}/synthmedia/api/artifact/${record.id}/result.png?disposition=inline`);
      assert.equal(inline.status, 200);
      assert.match(inline.headers.get('content-disposition') ?? '', /^inline; filename="result\.png"/);
      assert.equal(await inline.text(), 'IMAGEBYTES');

      const attachment = await fetch(`${base}/synthmedia/api/artifact/${record.id}/result.png`);
      assert.equal(attachment.status, 200);
      assert.match(attachment.headers.get('content-disposition') ?? '', /^attachment/);

      // traversal, forged job id, missing file
      for (const url of [
        `/synthmedia/api/artifact/${record.id}/..%2F..%2Fsecret.txt`,
        `/synthmedia/api/artifact/${record.id}/..%2Fjob.json`,
        `/synthmedia/api/artifact/00000000-0000-4000-8000-000000000000/result.png`,
        `/synthmedia/api/artifact/${record.id}/missing.png`,
      ]) {
        const res = await fetch(base + url);
        assert.equal(res.status, 404, url);
        const text = await res.text();
        assert.ok(!text.includes(custom) && !text.includes(out), 'a 404 never leaks a path');
      }

      // a symlink planted inside the job directory pointing outside is refused
      writeFileSync(join(outside, 'secret.txt'), 'top secret');
      symlinkSync(join(outside, 'secret.txt'), join(custom, record.id, 'escape.txt'));
      const escape = await fetch(`${base}/synthmedia/api/artifact/${record.id}/escape.txt`);
      assert.equal(escape.status, 404, 'symlink escape refused');

      // a tampered index pointer answers 404 too
      writeFileSync(join(out, JOB_INDEX_DIR, `${record.id}.json`), JSON.stringify({ id: record.id, baseDir: outside }));
      const tampered = await fetch(`${base}/synthmedia/api/artifact/${record.id}/result.png`);
      assert.equal(tampered.status, 404, 'a pointer without a matching job.json is refused');
    } finally { server.close(); }
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('artifact route: without a resolver the legacy default-root fence is unchanged', async () => {
  const out = tmp();
  const id = '0f0e0d0c-1111-2222-3333-444455556666';
  try {
    mkdirSync(join(out, id), { recursive: true });
    writeFileSync(join(out, id, 'result.mp4'), 'VIDEOBYTES');
    const route = createArtifactRoute({ outputRoot: out });
    const { server, base } = await serve(route);
    try {
      const res = await fetch(`${base}/synthmedia/api/artifact/${id}/result.mp4`);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'VIDEOBYTES');
      const missing = await fetch(`${base}/synthmedia/api/artifact/${id}/nope.mp4`);
      assert.equal(missing.status, 404);
    } finally { server.close(); }
  } finally { rmSync(out, { recursive: true, force: true }); }
});

// --- JobManager: reference-image capability gate --------------------------------

test('JobManager: an undeclared model refuses reference images before create()', async () => {
  const out = tmp();
  try {
    const fake = fakeBackend('fake'); // no referenceImages in the capability spec
    const manager = managerWith(out, fake);
    await assert.rejects(
      () => manager.start({
        backend: 'fake', model: 'm', modality: 'image', prompt: 'x',
        images: [{ role: 'reference_image', dataUri: PNG_URI }],
      }),
      (err) => err.code === 'E_REFERENCE_IMAGES',
    );
    assert.equal(fake.seen.length, 0, 'the backend was never called');
    assert.equal(existsSync(join(out)), true);
    assert.deepEqual(await manager.list(), [], 'no job record was created');
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('JobManager: a declared model passes the reference images through and records the role', async () => {
  const out = tmp();
  try {
    const fake = fakeBackend('fake', { referenceImages: true, maxReferenceImages: 2 });
    const manager = managerWith(out, fake);
    const record = await manager.start({
      backend: 'fake', model: 'm', modality: 'image', prompt: 'x',
      images: [{ role: 'reference_image', dataUri: PNG_URI }],
    });
    const done = await manager.wait(record.id);
    assert.equal(done.status, 'succeeded');
    assert.deepEqual(done.frameImages, ['reference_image']);
    assert.deepEqual(fake.seen[0].images.map((i) => i.role), ['reference_image']);

    const tooMany = fakeBackend('fake2', { referenceImages: true, maxReferenceImages: 1 });
    const manager2 = new JobManager({ outputDir: out, defaultTimeoutMs: 5000, backends: {} }, new Map([['fake2', tooMany.backend]]));
    await assert.rejects(
      () => manager2.start({
        backend: 'fake2', model: 'm', modality: 'image', prompt: 'x',
        images: [{ role: 'reference_image', dataUri: PNG_URI }, { role: 'reference_image', dataUri: JPEG_URI }],
      }),
      (err) => err.code === 'E_REFERENCE_IMAGES',
    );
  } finally { rmSync(out, { recursive: true, force: true }); }
});

// --- protocol wire mapping -------------------------------------------------------

function arkCfg(base, extra = {}) {
  return {
    id: 'ark-mock', protocol: 'volcengine-ark-compatible', baseUrl: base, authStyle: 'none',
    online: true, timeoutMs: 5000, protocolVerified: true, pollIntervalMs: 10,
    paths: { submit: '/submit', status: '/status/{id}' },
    ...extra,
  };
}

async function mockServer(handler) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const parsed = body === '' ? undefined : JSON.parse(body);
      const answer = handler(req, parsed);
      res.writeHead(answer.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer.body ?? {}));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('ark video: reference images ride the content array with role reference_image', async () => {
  const seen = [];
  const { server, base } = await mockServer((req, payload) => { seen.push({ url: req.url, payload }); return { body: { id: 'task-1' } }; });
  try {
    const backend = createArkBackend(arkCfg(base, {
      modalities: ['video'], models: ['doubao-seedance-2.5'],
    }));
    const out = await backend.create({
      backend: 'ark-mock', model: 'doubao-seedance-2.5', modality: 'video', prompt: 'a boat',
      size: '1280x720', durationSeconds: 5, seed: 7,
      images: [{ role: 'reference_image', dataUri: PNG_URI }, { role: 'reference_image', dataUri: JPEG_URI }],
    }, new AbortController().signal);
    assert.equal(out.remoteId, 'task-1');
    const payload = seen[0].payload;
    assert.equal(payload.content[0].type, 'text');
    assert.equal(payload.content[0].text, 'a boat');
    assert.deepEqual(payload.content.slice(1), [
      { type: 'image_url', image_url: { url: PNG_URI }, role: 'reference_image' },
      { type: 'image_url', image_url: { url: JPEG_URI }, role: 'reference_image' },
    ]);
    // The existing size/duration/seed mapping is untouched.
    assert.equal(payload.resolution, '720p');
    assert.equal(payload.ratio, '16:9');
    assert.equal(payload.duration, 5);
    assert.equal(payload.seed, 7);
  } finally { server.close(); }
});

test('ark video: a model without declared reference support refuses before any request', async () => {
  let hits = 0;
  const { server, base } = await mockServer(() => { hits += 1; return { body: { id: 'x' } }; });
  try {
    const backend = createArkBackend(arkCfg(base, { modalities: ['video'], models: ['custom-video-model'] }));
    await assert.rejects(
      () => backend.create({
        backend: 'ark-mock', model: 'custom-video-model', modality: 'video', prompt: 'x',
        images: [{ role: 'reference_image', dataUri: PNG_URI }],
      }, new AbortController().signal),
      (err) => err.code === 'E_REFERENCE_IMAGES',
    );
    assert.equal(hits, 0, 'no request reached the wire');
  } finally { server.close(); }
});

test('ark image: one reference image becomes the image field, several become an array', async () => {
  const seen = [];
  const { server, base } = await mockServer((req, payload) => {
    seen.push(payload);
    return { body: { data: [{ b64_json: Buffer.from('PNG').toString('base64') }] } };
  });
  try {
    const backend = createArkBackend(arkCfg(base, { modalities: ['image'], models: ['doubao-seedream-5.0-pro'] }));
    await backend.create({
      backend: 'ark-mock', model: 'doubao-seedream-5.0-pro', modality: 'image', prompt: 'a boat', size: '2K', seed: 3,
      images: [{ role: 'reference_image', dataUri: PNG_URI }],
    }, new AbortController().signal);
    assert.equal(seen[0].image, PNG_URI);
    assert.equal(seen[0].prompt, 'a boat');
    assert.equal(seen[0].size, '2K');
    assert.equal(seen[0].seed === undefined, true, 'the image path sets no seed of its own');
    assert.equal(seen[0].response_format, 'url');

    await backend.create({
      backend: 'ark-mock', model: 'doubao-seedream-5.0-pro', modality: 'image', prompt: 'a boat',
      images: [{ role: 'reference_image', dataUri: PNG_URI }, { role: 'reference_image', dataUri: WEBP_URI }],
    }, new AbortController().signal);
    assert.deepEqual(seen[1].image, [PNG_URI, WEBP_URI]);

    // A plain text-to-image request keeps the previous body (no image field).
    await backend.create({
      backend: 'ark-mock', model: 'doubao-seedream-5.0-pro', modality: 'image', prompt: 'a boat',
    }, new AbortController().signal);
    assert.equal('image' in seen[2], false);
  } finally { server.close(); }
});

test('minimax video: reference images ride the content array and ratio is omitted', async () => {
  const seen = [];
  const { server, base } = await mockServer((req, payload) => { seen.push({ url: req.url, payload }); return { body: { task_id: 'mm-1' } }; });
  try {
    const backend = createMinimaxBackend({
      id: 'mm-mock', protocol: 'minimax-video-compatible', baseUrl: base, authStyle: 'none',
      online: true, timeoutMs: 5000, protocolVerified: true,
      modalities: ['video'], models: ['MiniMax-H3'],
      paths: { submit: '/v2/video_generation', status: '/v2/query/video_generation/{id}', cancel: '/v2/video_generation/{id}' },
    });
    const out = await backend.create({
      backend: 'mm-mock', model: 'MiniMax-H3', modality: 'video', prompt: 'a boat',
      size: '768P', durationSeconds: 6,
      images: [{ role: 'reference_image', dataUri: PNG_URI }],
    }, new AbortController().signal);
    assert.equal(out.remoteId, 'mm-1');
    const payload = seen[0].payload;
    assert.deepEqual(payload.content, [
      { type: 'text', text: 'a boat' },
      { type: 'image_url', image_url: { url: PNG_URI }, role: 'reference_image' },
    ]);
    assert.equal(payload.resolution, '768P');
    assert.equal(payload.duration, 6);
    assert.equal('ratio' in payload, false, 'ratio stays omitted when an image leads the request');
  } finally { server.close(); }
});

test('minimax video: an undeclared model refuses reference images before any request', async () => {
  let hits = 0;
  const { server, base } = await mockServer(() => { hits += 1; return { body: { task_id: 'x' } }; });
  try {
    const backend = createMinimaxBackend({
      id: 'mm-mock', protocol: 'minimax-video-compatible', baseUrl: base, authStyle: 'none',
      online: true, timeoutMs: 5000, protocolVerified: true,
      modalities: ['video'], models: ['relay-h3'],
      paths: { submit: '/v2/video_generation', status: '/v2/query/video_generation/{id}' },
    });
    await assert.rejects(
      () => backend.create({
        backend: 'mm-mock', model: 'relay-h3', modality: 'video', prompt: 'x', size: '768P', durationSeconds: 5,
        images: [{ role: 'reference_image', dataUri: PNG_URI }],
      }, new AbortController().signal),
      (err) => err.code === 'E_REFERENCE_IMAGES',
    );
    assert.equal(hits, 0);
  } finally { server.close(); }
});

test('protocols without a reference-image field refuse it before any network I/O', async () => {
  let hits = 0;
  const { server, base } = await mockServer(() => { hits += 1; return { body: {} }; });
  try {
    const openaiImages = createBackend({
      id: 'oi-mock', protocol: 'openai-images-compatible', baseUrl: base, authStyle: 'none',
      online: true, timeoutMs: 5000, protocolVerified: true,
      modalities: ['image'], models: ['gpt-image-1'], paths: { submit: '/v1/images/generations', status: '/x' },
    });
    const dashscope = createBackend({
      id: 'ds-mock', protocol: 'dashscope-wan-compatible', baseUrl: base, authStyle: 'none',
      online: true, timeoutMs: 5000, protocolVerified: true,
      modalities: ['video'], models: ['wan2.6-t2v'], paths: { submit: '/api/v1/services/aigc/text2video/video-synthesis', status: '/api/v1/tasks/{id}' },
    });
    for (const backend of [openaiImages, dashscope]) {
      await assert.rejects(
        () => backend.create({
          backend: backend.id, model: backend.capabilities().models[0], modality: backend.capabilities().modalities[0],
          prompt: 'x', images: [{ role: 'reference_image', dataUri: PNG_URI }],
        }, new AbortController().signal),
        (err) => err.code === 'E_REFERENCE_IMAGES',
        `${backend.id} must refuse reference images`,
      );
    }
    assert.equal(hits, 0, 'no protocol without a reference field touched the wire');
  } finally { server.close(); }
});

// --- capability declarations -----------------------------------------------------

test('capabilities: reference-image support is declared only for the documented tiers', () => {
  for (const id of ['doubao-seedance-2.0', 'doubao-seedance-2.0-fast', 'doubao-seedance-2.0-mini', 'doubao-seedance-2.5',
    'doubao-seedream-5.0-flash', 'doubao-seedream-5.0-pro', 'MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Lite', 'MiniMax-H3-Max']) {
    const spec = MODEL_PRESETS[id];
    assert.equal(spec.referenceImages, true, id);
    assert.equal(typeof spec.maxReferenceImages, 'number', id);
  }
  for (const id of ['gpt-image-1', 'wan2.6-t2v', 'imagen-4.0-generate-001', 'qwen-image', 'doubao-seed-tts-2.0']) {
    assert.equal('referenceImages' in MODEL_PRESETS[id], false, `${id} must stay undeclared`);
  }
  const ark = modelCapabilitiesFor(PROTOCOL_ARK, ['video', 'image'], ['doubao-seedance-2.5', 'unknown-model']);
  assert.equal(ark['doubao-seedance-2.5'].referenceImages, true);
  assert.equal('referenceImages' in ark['unknown-model'], false, 'an unknown model is never assumed capable');
  const mm = modelCapabilitiesFor(PROTOCOL_MINIMAX_VIDEO, ['video'], ['MiniMax-H3']);
  assert.equal(mm['MiniMax-H3'].referenceImages, true);
});

// --- client surface --------------------------------------------------------------

test('client template: output directory field, reference-image upload and bilingual keys', () => {
  const zhBlock = TEMPLATE.slice(0, TEMPLATE.indexOf('const en ='));
  const enBlock = TEMPLATE.slice(TEMPLATE.indexOf('const en ='));
  for (const key of [
    'wb.outputDir', 'wb.outputDirPlaceholder', 'wb.outputDirHint', 'wb.outputDirActual',
    'wb.refImages', 'wb.refHint', 'wb.refAdd', 'wb.refRemove', 'wb.refUnsupported',
    'wb.refLimit', 'wb.refBadType', 'wb.refTooLarge', 'wb.refReadError',
  ]) {
    assert.ok(zhBlock.includes(`'${key}':`), `${key} zh`);
    assert.ok(enBlock.includes(`'${key}':`), `${key} en`);
  }
  assert.match(TEMPLATE, /'data-field': 'synthmedia-wb-outputdir'/);
  assert.match(TEMPLATE, /'data-field': 'synthmedia-wb-reference-input'/);
  assert.match(TEMPLATE, /accept: 'image\/jpeg,image\/png,image\/webp'/);
  assert.match(TEMPLATE, /multiple: true/);
  assert.match(TEMPLATE, /reader\.readAsDataURL\(file\)/);
  assert.match(TEMPLATE, /'data-action': 'synthmedia-wb-ref-remove-' \+ i/);
  // The submit body carries both new fields conditionally.
  assert.match(TEMPLATE, /if \(outputDir\.trim\(\) !== ''\) body\.outputDir = outputDir\.trim\(\);/);
  assert.match(TEMPLATE, /if \(referenceImages\.length > 0\) body\.referenceImages = referenceImages\.map\(\(img\) => img\.dataUri\);/);
  // The draft stays text-only: reference images are never persisted.
  assert.match(TEMPLATE, /writeWorkbenchDraft\(\{ modality, backend: backendId, model: modelId, prompt, negativePrompt, size, duration, seed, outputDir, jobId, recent \}\)/);
  assert.ok(!/writeWorkbenchDraft\(\{[^}]*referenceImages/.test(TEMPLATE), 'no reference image in the draft');
  // The model capability drives the upload area.
  assert.match(TEMPLATE, /const supportsReferenceImages = selectedModel !== null && selectedModel\.supportsReferenceImages === true;/);
});

test('rendered workbench: output directory default, reference upload and submit body', async () => {
  const { readFileSync: read } = await import('node:fs');
  const BUILT = read(join(root, 'lib', 'client.js'), 'utf8');
  const spec = { factory: undefined };
  const windowStub = { __ModuleLoader__: { load: (m) => { spec.factory = m.factory; } }, __SYNTHMEDIA_JOBS_TOKEN__: 'e'.repeat(32) };
  const hooks = [];
  let idx = 0;
  let effects = [];
  const react = {
    useState(init) { const i = idx++; if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init; return [hooks[i], (v) => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v; }]; },
    useRef(v) { const i = idx++; if (!(i in hooks)) hooks[i] = { current: v }; return hooks[i]; },
    useCallback(fn, deps) {
      const i = idx++;
      const prev = hooks[i];
      const same = prev !== undefined && Array.isArray(deps) && Array.isArray(prev.deps) && prev.deps.length === deps.length && deps.every((d, k) => Object.is(d, prev.deps[k]));
      if (!same) hooks[i] = { fn, deps };
      return hooks[i].fn;
    },
    useEffect(fn) { effects.push(fn); },
  };
  const jsxRuntime = { jsx: (type, props, key) => ({ type, props: props ?? {}, key }), jsxs: (type, props, key) => ({ type, props: props ?? {}, key }) };
  new Function('window', BUILT)(windowStub);
  const mod = spec.factory((name) => (name === 'react' ? react : jsxRuntime));
  const views = [];
  const ctx = {
    effect: (fn) => { const d = typeof fn === 'function' ? fn() : undefined; return d; },
    locale: { register: () => () => {}, bind: () => (key) => key },
    configForms: { get: () => undefined },
    remote: { commands: { execute: async () => ({ kind: 'success', text: '', json: { jobs: [] } }) }, settings: { mutate: async () => ({}) } },
    slots: { inject: (_seat, factory) => { factory(); return () => {}; }, register: (def, component) => { views.push({ def, component }); return def; } },
    get: () => undefined,
    inject: () => {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }), head: { appendChild() {} }, querySelector: () => null };
  try { mod.apply(ctx); } finally { globalThis.document = previousDocument; }

  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  assert.ok(wb, 'the workbench view is registered');
  const INVENTORY = {
    modalities: ['image', 'video'],
    backends: [{
      id: 'bza-seedream', protocol: 'volcengine-ark-compatible', modalities: ['image'],
      models: [{ id: 'doubao-seedream-5.0-pro', modality: 'image', sizes: ['2K'], supportsReferenceImages: true, maxReferenceImages: 2 }],
      online: true, protocolVerified: true, liveVerified: true, realSubmitAllowed: true,
    }],
    defaults: { image: { backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro' } },
    defaultOutputDir: '/srv/default-out',
    limits: { maxPromptChars: 8000, maxReferenceImages: 4, maxImageDataUriChars: 2_621_440, maxOutputDirChars: 1024 },
    artifactBase: 'http://127.0.0.1:3080/synthmedia/api/artifact',
  };
  const calls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target.includes('/synthmedia/api/workbench')) return { ok: true, status: 200, json: async () => INVENTORY };
    if (target.includes('/synthmedia/api/generate')) {
      return { ok: true, status: 201, json: async () => ({ job: { id: 'job-2', status: 'running', progress: 10, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image', outputDir: '/srv/custom-out' } }) };
    }
    if (target.includes('/synthmedia/api/jobs')) return { ok: true, status: 200, json: async () => ({ jobs: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  // FileReader stub: one PNG data URI per picked file.
  const previousFileReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL() { this.result = PNG_URI; setTimeout(() => { if (this.onload) this.onload(); }, 0); }
  };
  let cleanups = [];
  const render = () => {
    idx = 0; effects = [];
    const tree = wb.component({ ...wb.def.inject('sess-9'), t: (key) => key });
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    cleanups = [];
    for (const effect of effects) { const dispose = effect(); if (typeof dispose === 'function') cleanups.push(dispose); }
    return tree;
  };
  const walk = (node, visit) => {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (typeof node === 'string' || typeof node === 'number') { visit(node); return; }
    if (Array.isArray(node)) { for (const c of node) walk(c, visit); return; }
    if (typeof node === 'object' && node.props !== undefined) { visit(node); walk(node.props.children, visit); }
  };
  const findByType = (tree, type, pred = () => true) => { const hits = []; walk(tree, (n) => { if (n && typeof n === 'object' && n.type === type && pred(n)) hits.push(n); }); return hits; };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  try {
    render(); await flush(); render(); await flush();
    let tree = render();
    const outDir = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-outputdir')[0];
    assert.ok(outDir, 'the output directory input renders');
    assert.equal(outDir.props.placeholder, '/srv/default-out', 'the default output directory is shown as the placeholder');
    const upload = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-reference-input')[0];
    assert.ok(upload, 'a reference-image upload renders for a capable model');
    assert.equal(upload.props.type, 'file');
    assert.equal(upload.props.accept, 'image/jpeg,image/png,image/webp');
    assert.equal(upload.props.multiple, true);

    // Pick two images (limit 2) and remove one.
    upload.props.onChange({ target: { files: [{ name: 'a.png', type: 'image/png', size: 1024 }, { name: 'b.png', type: 'image/png', size: 1024 }], value: '' } });
    await flush();
    tree = render();
    assert.equal(findByType(tree, 'img', (i) => String(i.props.src).startsWith('data:image/png')).length >= 2, true, 'thumbnails render');
    const remove = findByType(tree, 'button', (b) => b.props['data-action'] === 'synthmedia-wb-ref-remove-0')[0];
    assert.ok(remove, 'a remove button renders');
    remove.props.onClick();
    tree = render();
    assert.equal(findByType(tree, 'img', (i) => String(i.props.src).startsWith('data:image/png')).length, 1);

    const prompt = findByType(tree, 'textarea', (t) => t.props['data-field'] === 'synthmedia-wb-prompt')[0];
    prompt.props.onChange({ target: { value: 'a red boat' } });
    tree = render();
    const outDir2 = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-outputdir')[0];
    outDir2.props.onChange({ target: { value: '/srv/custom-out' } });
    tree = render();
    const submit = findByType(tree, 'button', (b) => b.props['data-action'] === 'synthmedia-wb-submit')[0];
    assert.notEqual(submit.props.disabled, true);
    submit.props.onClick();
    await flush();
    render(); await flush(); render();

    const post = calls.find((c) => c.url.includes('/synthmedia/api/generate'));
    const body = JSON.parse(post.init.body);
    assert.equal(body.outputDir, '/srv/custom-out');
    assert.deepEqual(body.referenceImages, [PNG_URI]);
    assert.equal(body.prompt, 'a red boat');
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
    globalThis.FileReader = previousFileReader;
  }
});

test('rendered workbench: a model without reference support shows the notice and submits no referenceImages', async () => {
  const BUILT = readFileSync(join(root, 'lib', 'client.js'), 'utf8');
  const spec = { factory: undefined };
  const windowStub = { __ModuleLoader__: { load: (m) => { spec.factory = m.factory; } }, __SYNTHMEDIA_JOBS_TOKEN__: 'e'.repeat(32) };
  const hooks = [];
  let idx = 0;
  let effects = [];
  const react = {
    useState(init) { const i = idx++; if (!(i in hooks)) hooks[i] = typeof init === 'function' ? init() : init; return [hooks[i], (v) => { hooks[i] = typeof v === 'function' ? v(hooks[i]) : v; }]; },
    useRef(v) { const i = idx++; if (!(i in hooks)) hooks[i] = { current: v }; return hooks[i]; },
    useCallback(fn, deps) {
      const i = idx++;
      const prev = hooks[i];
      const same = prev !== undefined && Array.isArray(deps) && Array.isArray(prev.deps) && prev.deps.length === deps.length && deps.every((d, k) => Object.is(d, prev.deps[k]));
      if (!same) hooks[i] = { fn, deps };
      return hooks[i].fn;
    },
    useEffect(fn) { effects.push(fn); },
  };
  const jsxRuntime = { jsx: (type, props, key) => ({ type, props: props ?? {}, key }), jsxs: (type, props, key) => ({ type, props: props ?? {}, key }) };
  new Function('window', BUILT)(windowStub);
  const mod = spec.factory((name) => (name === 'react' ? react : jsxRuntime));
  const views = [];
  const ctx = {
    effect: (fn) => { const d = typeof fn === 'function' ? fn() : undefined; return d; },
    locale: { register: () => () => {}, bind: () => (key) => key },
    configForms: { get: () => undefined },
    remote: { commands: { execute: async () => ({ kind: 'success', text: '', json: { jobs: [] } }) }, settings: { mutate: async () => ({}) } },
    slots: { inject: (_seat, factory) => { factory(); return () => {}; }, register: (def, component) => { views.push({ def, component }); return def; } },
    get: () => undefined,
    inject: () => {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ setAttribute() {}, remove() {}, textContent: '' }), head: { appendChild() {} }, querySelector: () => null };
  try { mod.apply(ctx); } finally { globalThis.document = previousDocument; }
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const INVENTORY = {
    modalities: ['image'],
    backends: [{
      id: 'plain', modalities: ['image'], models: [{ id: 'plain-model', modality: 'image' }],
      online: true, protocolVerified: true, liveVerified: true, realSubmitAllowed: true,
    }],
    defaults: { image: { backend: 'plain', model: 'plain-model' } },
    defaultOutputDir: '/srv/default-out',
    limits: { maxReferenceImages: 4 },
  };
  const calls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/synthmedia/api/workbench')) return { ok: true, status: 200, json: async () => INVENTORY };
    if (String(url).includes('/synthmedia/api/generate')) return { ok: true, status: 201, json: async () => ({ job: { id: 'job-3', status: 'running', progress: 0, backend: 'plain', model: 'plain-model', modality: 'image' } }) };
    return { ok: true, status: 200, json: async () => ({ jobs: [] }) };
  };
  const render = () => {
    idx = 0; effects = [];
    const tree = wb.component({ ...wb.def.inject('sess-1'), t: (key) => key });
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    cleanups = [];
    for (const effect of effects) {
      const dispose = effect();
      if (typeof dispose === 'function') cleanups.push(dispose);
    }
    return tree;
  };
  const strings = [];
  let cleanups = [];
  const walk = (node) => {
    if (node === null || node === undefined || typeof node === 'boolean') return;
    if (typeof node === 'string' || typeof node === 'number') { strings.push(String(node)); return; }
    if (Array.isArray(node)) { for (const c of node) walk(c); return; }
    if (typeof node === 'object' && node.props !== undefined) { walk(node.props.children); }
  };
  const findByType = (tree, type, pred = () => true) => { const hits = []; const w = (n) => { if (n === null || n === undefined || typeof n === 'boolean') return; if (typeof n === 'string' || typeof n === 'number') return; if (Array.isArray(n)) { n.forEach(w); return; } if (typeof n === 'object' && n.props !== undefined) { if (n.type === type && pred(n)) hits.push(n); w(n.props.children); } }; w(tree); return hits; };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  try {
    render(); await flush(); render(); await flush();
    let tree = render();
    walk(tree);
    assert.ok(strings.includes('wb.refUnsupported'), 'the unsupported notice is rendered');
    assert.equal(findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-reference-input').length, 0, 'no upload for an incapable model');
    const prompt = findByType(tree, 'textarea', (t) => t.props['data-field'] === 'synthmedia-wb-prompt')[0];
    prompt.props.onChange({ target: { value: 'x' } });
    tree = render();
    findByType(tree, 'button', (b) => b.props['data-action'] === 'synthmedia-wb-submit')[0].props.onClick();
    await flush();
    render(); await flush(); render();
    const post = calls.find((c) => c.url.includes('/synthmedia/api/generate'));
    const body = JSON.parse(post.init.body);
    assert.equal('referenceImages' in body, false);
    assert.equal('outputDir' in body, false, 'an untouched output directory is not sent (server default applies)');
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
  }
});

// --- apply(): the real host wiring ---------------------------------------------

test('apply(): the routes carry defaultOutputDir, the artifact resolver and a custom output directory', async () => {
  const { apply } = await import('../lib/index.js');
  const out = tmp('synthmedia-apply-');
  const custom = tmp('synthmedia-apply-custom-');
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
          models: ['doubao-seedream-5.0-flash', 'custom-image-model'], modalities: ['image'],
          baseUrl: 'http://127.0.0.1:1', authStyle: 'none', online: true, timeoutMs: 2000,
          protocolVerified: false, paths: { submit: '/images/generations' },
        },
      },
    });
    const workbench = routes.find((r) => r.path === '/synthmedia/api/workbench');
    const generate = routes.find((r) => r.path === '/synthmedia/api/generate');
    const artifact = routes.find((r) => r.path === '/synthmedia/api');
    assert.ok(workbench && generate && artifact, 'all three routes are registered');
    assert.equal(typeof artifact.handler, 'function');

    const table = [];
    for (const listener of injectListeners) if (listener.name === 'webserver/index-inject') listener.fn(table);
    const token = String(table.find((row) => row && row.name === '__SYNTHMEDIA_JOBS_TOKEN__').value);

    const { server: wbServer, base: wbBase } = await serve(workbench);
    const inventory = await (await fetch(`${wbBase}/synthmedia/api/workbench?token=${token}&session=sess-1`)).json();
    wbServer.close();
    assert.equal(inventory.defaultOutputDir, resolve(out), 'the configured output root is the default');
    const fake = inventory.backends.find((b) => b.id === 'fake-image');
    const seedream = fake.models.find((m) => m.id === 'doubao-seedream-5.0-flash');
    const customModel = fake.models.find((m) => m.id === 'custom-image-model');
    assert.equal(seedream.supportsReferenceImages, true, 'the declared preset is marked capable');
    assert.equal('supportsReferenceImages' in customModel, false, 'an unknown model is not marked capable');

    const { server: genServer, base: genBase } = await serve(generate);
    const submit = (body) => fetch(`${genBase}/synthmedia/api/generate?token=${token}&session=sess-1`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const refused = await submit({
      backend: 'fake-image', model: 'custom-image-model', modality: 'image', prompt: 'x',
      referenceImages: [PNG_URI],
    });
    assert.equal(refused.status, 400, 'an undeclared model is refused by the route before the job exists');
    assert.equal((await refused.json()).error.code, 'E_REFERENCE_IMAGES');

    const started = await submit({
      backend: 'fake-image', model: 'doubao-seedream-5.0-flash', modality: 'image', prompt: 'a boat',
      outputDir: custom,
    });
    assert.equal(started.status, 201);
    const { job } = await started.json();
    genServer.close();
    assert.equal(job.outputDir, resolve(custom));
    assert.equal(existsSync(join(custom, job.id, 'job.json')), true, 'the job landed in the custom directory');
    assert.equal(existsSync(join(out, job.id, 'job.json')), false);

    // The artifact route resolves that job through the index pointer.
    const { server: artServer, base: artBase } = await serve(artifact);
    const served = await fetch(`${artBase}/synthmedia/api/artifact/${job.id}/job.json`);
    assert.equal(served.status, 200, 'a custom-directory job is reachable through the artifact route');
    const text = await served.text();
    assert.equal(JSON.parse(text).id, job.id);
    artServer.close();
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
  }
});
