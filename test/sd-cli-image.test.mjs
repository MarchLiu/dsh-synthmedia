/**
 * sd-cli-image (stable-diffusion.cpp local image sidecar) unit tests.
 *
 * The process seam is injected: a scripted fake child emits the exact output
 * shape sd-cli produces (carriage-return progress bar segments, `sample
 * completed`, `vae_decode completed`) and materializes the output PNG. No
 * real diffusion process ever starts.
 * @module
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSdCliImageBackend, buildSdCliArgv, parseSdCliSize, resolveLoraModelDir } from '../lib/backends/sd-cli-image.js';
import { defaultConfig, resolveLocalQwenDefaults, uncensoredDefaults } from '../lib/config.js';
import { buildWorkbenchPayload, parseGenerateRequest } from '../lib/workbench.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BENCH_DIR = join(REPO_ROOT, '.bench-qwen-image');

const MODELS = {
  diffusionModel: '/fake/Qwen_Image-Q4_K_M.gguf',
  llm: '/fake/Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf',
  vae: '/fake/qwen_image_vae.safetensors',
};

function cfgWith(sdcli, over = {}) {
  return {
    id: 'local-qwen-image',
    protocol: 'sd-cli-image',
    model: 'qwen-image',
    models: ['qwen-image'],
    modalities: ['image'],
    baseUrl: 'http://127.0.0.1',
    authStyle: 'none',
    online: false,
    timeoutMs: 1000,
    protocolVerified: true,
    liveVerified: true,
    sdcli,
    ...over,
  };
}

/** A scripted ChildProcess double: emit() feeds output chunks, finish() closes. */
function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = [];
  child.kill = (sig) => { child.killed.push(sig); return true; };
  child.emitOut = (text) => child.stdout.emit('data', Buffer.from(text));
  child.emitErr = (text) => child.stderr.emit('data', Buffer.from(text));
  child.finish = (code) => child.emit('close', code);
  return child;
}

test('argv template: verified Qwen Image flags, NO --offload-to-cpu by default', () => {
  const argv = buildSdCliArgv(
    { ...MODELS, steps: 20, cfgScale: 2.5, flowShift: 3, samplingMethod: 'euler' },
    { backend: 'local-qwen-image', model: 'qwen-image', modality: 'image', prompt: 'a red cube' },
    '/tmp/out/output.png',
  );
  const text = argv.join(' ');
  assert.ok(text.includes('--diffusion-model /fake/Qwen_Image-Q4_K_M.gguf'));
  assert.ok(text.includes('--llm /fake/Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf'));
  assert.ok(text.includes('--vae /fake/qwen_image_vae.safetensors'));
  assert.ok(text.includes('-p a red cube'));
  assert.ok(text.includes('--cfg-scale 2.5'));
  assert.ok(text.includes('--sampling-method euler'));
  assert.ok(text.includes('--flow-shift 3'));
  assert.ok(text.includes('--steps 20'));
  assert.ok(text.includes('-H 1024 -W 1024'));
  assert.ok(argv[argv.length - 2] === '-o' && argv[argv.length - 1] === '/tmp/out/output.png');
  assert.ok(!argv.includes('--offload-to-cpu'), 'offload must be OFF by default (measured pessimisation)');
  assert.ok(!argv.includes('-M') && !argv.includes('--mode'), 'mode stays at the sd-cli img_gen default');
});

test('argv template: offload opt-in, seed/negative/options overrides honored', () => {
  const argv = buildSdCliArgv(
    { ...MODELS, offloadToCpu: true, negativePrompt: 'blurry' },
    {
      backend: 'local-qwen-image', model: 'qwen-image', modality: 'image', prompt: 'x',
      size: '512x768', seed: 1234,
      options: { steps: 4, cfgScale: 3.5 },
    },
    '/tmp/out.png',
  );
  assert.ok(argv.includes('--offload-to-cpu'));
  assert.ok(argv.includes('-n') && argv[argv.indexOf('-n') + 1] === 'blurry');
  assert.ok(argv[argv.indexOf('-s') + 1] === '1234');
  assert.ok(argv[argv.indexOf('--steps') + 1] === '4');
  assert.ok(argv[argv.indexOf('--cfg-scale') + 1] === '3.5');
  assert.ok(argv[argv.indexOf('-H') + 1] === '768' && argv[argv.indexOf('-W') + 1] === '512');
});

test('parseSdCliSize: clamping and 8-alignment', () => {
  assert.deepEqual(parseSdCliSize(undefined), { width: 1024, height: 1024 });
  assert.deepEqual(parseSdCliSize('1024x1024'), { width: 1024, height: 1024 });
  assert.deepEqual(parseSdCliSize('720*1280'), { width: 720, height: 1280 });
  assert.deepEqual(parseSdCliSize('100x100'), { width: 256, height: 256 }); // clamped up
  assert.deepEqual(parseSdCliSize('4096x4096'), { width: 2048, height: 2048 }); // clamped down
  assert.deepEqual(parseSdCliSize('513x519'), { width: 512, height: 512 }); // 8-aligned floor
  assert.throws(() => parseSdCliSize('garbage'), /1024x1024/);
});

test('config: local-qwen-image preset is offline, verified, sd-cli-image protocol', () => {
  const cfg = defaultConfig();
  const b = cfg.backends['local-qwen-image'];
  assert.ok(b, 'preset missing');
  assert.equal(b.protocol, 'sd-cli-image');
  assert.equal(b.online, false);
  assert.equal(b.protocolVerified, true);
  assert.equal(b.liveVerified, true);
  assert.equal(b.authStyle, 'none');
  assert.deepEqual(b.models, ['qwen-image']);
  assert.equal(b.sdcli.offloadToCpu, false);
  assert.ok(b.sdcli.spoolDir.includes('sd-cli'));
  // Sampling defaults are unchanged by the path resolution.
  assert.equal(b.sdcli.steps, 20);
  assert.equal(b.sdcli.cfgScale, 2.5);
  assert.equal(b.sdcli.flowShift, 3);
  assert.equal(b.sdcli.samplingMethod, 'euler');
  assert.equal(b.sdcli.scheduler, undefined);
  assert.equal(b.sdcli.loraModelDir, undefined);
  // Paths: env → an existing download-directory file → an existing file in
  // this checkout's bench directory → the previous default path.
  const expected = resolveLocalQwenDefaults({ dataDir: 'synthmedia-data' });
  assert.equal(b.sdcli.binary, expected.binary);
  assert.equal(b.sdcli.diffusionModel, expected.diffusionModel);
  assert.equal(b.sdcli.llm, expected.llm);
  assert.equal(b.sdcli.vae, expected.vae);
  const benchDiffusion = join(BENCH_DIR, 'models', 'Qwen_Image-Q4_K_M.gguf');
  const downloadDiffusion = 'synthmedia-data/downloads/qwen-image.diffusion-q4km.gguf.bin';
  assert.equal(
    b.sdcli.diffusionModel,
    existsSync(downloadDiffusion) ? downloadDiffusion
      : (existsSync(benchDiffusion) ? benchDiffusion : downloadDiffusion),
  );
});

test('config: local-qwen-image defaults — env wins, downloads win over bench, bench is the fallback, old default otherwise', () => {
  const ROOT = '/repo';
  const BENCH = {
    binary: '/repo/.bench-qwen-image/sd-dist/sd-cli',
    diffusionModel: '/repo/.bench-qwen-image/models/Qwen_Image-Q4_K_M.gguf',
    llm: '/repo/.bench-qwen-image/models/Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf',
    vae: '/repo/.bench-qwen-image/models/qwen_image_vae.safetensors',
  };
  const DOWNLOADS = {
    diffusionModel: '/data/downloads/qwen-image.diffusion-q4km.gguf.bin',
    llm: '/data/downloads/qwen-image.textenc-qwen25vl-q4km.gguf.bin',
    vae: '/data/downloads/qwen-image.vae.safetensors.bin',
  };
  const resolve = (present, env = {}) => resolveLocalQwenDefaults({
    dataDir: '/data',
    root: ROOT,
    env,
    exists: (p) => present.includes(p),
  });

  // 1) Nothing exists ⇒ the previous defaults are kept verbatim (a missing
  //    weight must still fail at submit with E_OFFLINE_UNAVAILABLE).
  const none = resolve([]);
  assert.equal(none.binary, 'sd-cli');
  assert.equal(none.diffusionModel, DOWNLOADS.diffusionModel);
  assert.equal(none.llm, DOWNLOADS.llm);
  assert.equal(none.vae, DOWNLOADS.vae);

  // 2) Bench files exist ⇒ they are used (binary + the three weights).
  const benchOnly = resolve(Object.values(BENCH));
  assert.deepEqual(benchOnly, BENCH);

  // 3) Downloads exist ⇒ they win over the bench files.
  const both = resolve([...Object.values(BENCH), ...Object.values(DOWNLOADS)]);
  assert.equal(both.binary, BENCH.binary, 'the binary has no download-directory step');
  assert.equal(both.diffusionModel, DOWNLOADS.diffusionModel);
  assert.equal(both.llm, DOWNLOADS.llm);
  assert.equal(both.vae, DOWNLOADS.vae);

  // 4) The environment variables always win, even over existing files.
  const env = {
    SYNTHMEDIA_SDCLI_BIN: '/env/sd-cli',
    SYNTHMEDIA_SDCLI_DIFFUSION_MODEL: '/env/diffusion.gguf',
    SYNTHMEDIA_SDCLI_LLM: '/env/llm.gguf',
    SYNTHMEDIA_SDCLI_VAE: '/env/vae.safetensors',
  };
  const withEnv = resolve([...Object.values(BENCH), ...Object.values(DOWNLOADS)], env);
  assert.equal(withEnv.binary, '/env/sd-cli');
  assert.equal(withEnv.diffusionModel, '/env/diffusion.gguf');
  assert.equal(withEnv.llm, '/env/llm.gguf');
  assert.equal(withEnv.vae, '/env/vae.safetensors');

  // 5) Per-file independence: a partial bench directory only moves the file
  //    that exists.
  const partial = resolve([BENCH.vae]);
  assert.equal(partial.vae, BENCH.vae);
  assert.equal(partial.diffusionModel, DOWNLOADS.diffusionModel);
  assert.equal(partial.binary, 'sd-cli');
});

test('end-to-end: spawn → progress parsing → success → fetch bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-test-'));
  // Real weight files so the existence check passes.
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, '#!/bin/sh\n');
  const children = [];
  const spawnFn = (cmd, args) => {
    const child = fakeChild();
    child.cmd = cmd;
    child.args = args;
    children.push(child);
    return child;
  };
  const backend = createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    spoolDir: join(dir, 'spool'),
  }), { spawnFn });

  const { remoteId } = await backend.create(
    { backend: 'local-qwen-image', model: 'qwen-image', modality: 'image', prompt: 'a cat' },
    new AbortController().signal,
  );
  assert.ok(remoteId.startsWith('sdcli-'));
  const child = children[0];
  assert.equal(child.cmd, bin);
  const outIdx = child.args.indexOf('-o');
  const outPath = child.args[outIdx + 1];

  // Feed the exact sd-cli output shape: CR-separated progress bar segments.
  child.emitErr('[I] encode_prompt completed in 1.74 s --- executor.cpp:22\n');
  child.emitErr('  |==>                                               |  1/20 -  17.79s/it - ETA 05:37\x1b[K\r');
  let poll = await backend.poll(remoteId);
  assert.equal(poll.status, 'running');
  assert.ok(poll.progress >= 10 && poll.progress < 90, `progress in sampling band, got ${poll.progress}`);
  child.emitErr('  |==========================>                       | 12/20 -  16.39s/it - ETA 02:25\x1b[K\r');
  poll = await backend.poll(remoteId);
  const mid = poll.progress;
  child.emitErr('[I] sample completed in 344.55 s --- executor.cpp:22\n');
  poll = await backend.poll(remoteId);
  assert.ok(poll.progress >= 90, `vae band, got ${poll.progress}`);
  assert.ok(poll.progress > mid - 1);
  child.emitErr('[I] vae_decode completed in 72.68 s --- executor.cpp:22\n');
  poll = await backend.poll(remoteId);
  assert.ok(poll.progress >= 97, `write band, got ${poll.progress}`);

  // Complete: write the output PNG then close with code 0.
  await mkdir(join(outPath, '..'), { recursive: true }).catch(() => undefined);
  await writeFile(outPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  child.finish(0);
  poll = await backend.poll(remoteId);
  assert.equal(poll.status, 'succeeded');
  assert.equal(poll.progress, 100);

  const got = await backend.fetch(remoteId);
  assert.equal(got.mimeType, 'image/png');
  assert.deepEqual([...got.bytes.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('failure path: non-zero exit reports failed with sanitized log tail', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-fail-'));
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const children = [];
  const backend = createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    spoolDir: join(dir, 'spool'),
  }), { spawnFn: () => { const c = fakeChild(); children.push(c); return c; } });
  const { remoteId } = await backend.create(
    { backend: 'local-qwen-image', model: 'qwen-image', modality: 'image', prompt: 'x' },
    new AbortController().signal,
  );
  children[0].emitErr('[E] ggml_backend_metal_buffer_type_alloc_buffer: error: out of memory\n');
  children[0].finish(1);
  const poll = await backend.poll(remoteId);
  assert.equal(poll.status, 'failed');
  assert.equal(poll.error.code, 'E_REMOTE');
  assert.ok(poll.error.message.includes('out of memory'));
  assert.ok(poll.error.message.includes('code 1'));
});

test('setup validation: missing binary/weights fail as E_OFFLINE_UNAVAILABLE', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-missing-'));
  const backend = createSdCliImageBackend(cfgWith({
    binary: join(dir, 'no-such-sd-cli'),
    diffusionModel: join(dir, 'no-such-model.gguf'),
    spoolDir: join(dir, 'spool'),
  }), { spawnFn: () => fakeChild() });
  await assert.rejects(
    backend.create({ backend: 'x', model: 'qwen-image', modality: 'image', prompt: 'x' }, new AbortController().signal),
    (err) => err.code === 'E_OFFLINE_UNAVAILABLE' && err.message.includes('sd-cli binary not found'),
  );
  // Binary exists but weights missing → weight-specific guidance.
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const backend2 = createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'no-such-model.gguf'),
    spoolDir: join(dir, 'spool'),
  }), { spawnFn: () => fakeChild() });
  await assert.rejects(
    backend2.create({ backend: 'x', model: 'qwen-image', modality: 'image', prompt: 'x' }, new AbortController().signal),
    (err) => err.code === 'E_OFFLINE_UNAVAILABLE' && err.message.includes('diffusionModel'),
  );
});

test('cold settle: terminal state recovered from spool state.json after restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-cold-'));
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const spool = join(dir, 'spool');
  const mk = () => createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    spoolDir: spool,
  }), { spawnFn: () => fakeChild() });
  // Simulate a completed run written by a previous process lifetime.
  const remoteId = 'sdcli-deadbeef-cold';
  const runDir = join(spool, remoteId);
  await mkdir(runDir, { recursive: true });
  await writeFile(join(runDir, 'output.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 9]));
  await writeFile(join(runDir, 'state.json'), JSON.stringify({
    remoteId, outPath: join(runDir, 'output.png'), exitCode: 0, exited: true, updatedAt: new Date().toISOString(),
  }));
  const fresh = mk();
  const poll = await fresh.poll(remoteId);
  assert.equal(poll.status, 'succeeded');
  const got = await fresh.fetch(remoteId);
  assert.equal(got.bytes.length, 5);
  // A run marked still-"running" on disk fails honestly (no re-attach possible).
  const orphan = 'sdcli-orphan-run';
  await mkdir(join(spool, orphan), { recursive: true });
  await writeFile(join(spool, orphan, 'state.json'), JSON.stringify({
    remoteId: orphan, outPath: join(spool, orphan, 'output.png'), exitCode: null, exited: false, updatedAt: new Date().toISOString(),
  }));
  const poll2 = await fresh.poll(orphan);
  assert.equal(poll2.status, 'failed');
  assert.equal(poll2.error.code, 'E_OFFLINE_UNAVAILABLE');
});

test('cancel: SIGTERM is delivered to the live child', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-cancel-'));
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const children = [];
  const backend = createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    spoolDir: join(dir, 'spool'),
  }), { spawnFn: () => { const c = fakeChild(); children.push(c); return c; } });
  const { remoteId } = await backend.create(
    { backend: 'x', model: 'qwen-image', modality: 'image', prompt: 'x' },
    new AbortController().signal,
  );
  await backend.cancel(remoteId);
  assert.deepEqual(children[0].killed, ['SIGTERM']);
  // The abort signal of create() also terminates the child.
  const ac = new AbortController();
  const { remoteId: id2 } = await backend.create(
    { backend: 'x', model: 'qwen-image', modality: 'image', prompt: 'y' },
    ac.signal,
  );
  ac.abort();
  assert.deepEqual(children[1].killed, ['SIGTERM']);
  void id2;
});

// --- Qwen-Image-2.1 Uncensored (ChatR Labs Omni) built-in profiles -----------
//
// Three verified workflows, one profile + one model id each. The argv below is
// the EXACT template the real local runs used (bench-1024/REPORT.md §3), with
// absolute paths because the adapter spawns with the per-run spool directory
// as cwd.

const UNW = {
  diffusionModel: '/w/chatrlabs-omni/qwen-image-2.1-step90000-Q4_K_M.gguf',
  llm: '/w/qwen3vl-gguf/Qwen3VL-8B-Instruct-Q4_K_M.gguf',
  vae: '/w/vae/comfy/qwen_image_2.1_vae_bf16.safetensors',
};
const PROMPT = 'a red apple on a wooden table';

const UNCENSORED_ENV = [
  'SYNTHMEDIA_QWEN_UNCENSORED_DIR',
  'SYNTHMEDIA_QWEN_UNCENSORED_DIFFUSION_MODEL',
  'SYNTHMEDIA_QWEN_UNCENSORED_LLM',
  'SYNTHMEDIA_QWEN_UNCENSORED_VAE',
  'SYNTHMEDIA_QWEN_UNCENSORED_VISION',
  'SYNTHMEDIA_QWEN_UNCENSORED_LORA4_DIR',
  'SYNTHMEDIA_QWEN_UNCENSORED_LORA8_DIR',
  'SYNTHMEDIA_SDCLI_BIN',
  'SYNTHMEDIA_SDCLI_DIFFUSION_MODEL',
  'SYNTHMEDIA_SDCLI_LLM',
  'SYNTHMEDIA_SDCLI_VAE',
  'SYNTHMEDIA_SDCLI_VISION',
  'SYNTHMEDIA_SDCLI_SPOOL_DIR',
];

/** Run fn with the sd-cli env cleared (restored afterwards). */
function withCleanEnv(fn) {
  const saved = new Map(UNCENSORED_ENV.map((k) => [k, process.env[k]]));
  for (const k of UNCENSORED_ENV) delete process.env[k];
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('config: the three Qwen-Image-2.1 Uncensored profiles exist, offline, submittable, absolute paths', () => {
  const cfg = withCleanEnv(() => defaultConfig());
  const expected = {
    'local-qwen-image-uncensored': 'qwen-image-2.1-uncensored',
    'local-qwen-image-uncensored-turbo4': 'qwen-image-2.1-uncensored-turbo4',
    'local-qwen-image-uncensored-turbo8': 'qwen-image-2.1-uncensored-turbo8',
  };
  for (const [id, model] of Object.entries(expected)) {
    const b = cfg.backends[id];
    assert.ok(b, `profile ${id} missing`);
    assert.equal(b.protocol, 'sd-cli-image');
    assert.deepEqual(b.modalities, ['image']);
    assert.equal(b.model, model);
    assert.deepEqual(b.models, [model]);
    assert.equal(b.online, false);
    assert.equal(b.authStyle, 'none');
    assert.equal(b.protocolVerified, true);
    assert.equal(b.liveVerified, true);
    // No blockRealSubmit ⇒ the workbench must not treat it as blocked.
    assert.equal(b.blockRealSubmit, undefined, `${id} must not block real submit`);
    assert.ok(b.timeoutMs >= 1_800_000, `${id} timeout must cover the 35-step 1024 run`);
    assert.equal(b.pollIntervalMs, 3_000);
    const s = b.sdcli;
    assert.ok(isAbsolute(s.diffusionModel), 'diffusionModel must be absolute (spawn cwd = spool dir)');
    assert.ok(isAbsolute(s.llm));
    assert.ok(isAbsolute(s.vae));
    assert.ok(s.diffusionModel.endsWith('chatrlabs-omni/qwen-image-2.1-step90000-Q4_K_M.gguf'));
    assert.ok(s.llm.endsWith('qwen3vl-gguf/Qwen3VL-8B-Instruct-Q4_K_M.gguf'));
    assert.ok(s.vae.endsWith('vae/comfy/qwen_image_2.1_vae_bf16.safetensors'));
    assert.equal(s.samplingMethod, 'er_sde');
    assert.equal(s.scheduler, 'simple');
    // The verified recipes pass NO --flow-shift and NO --offload-to-cpu.
    assert.equal(s.flowShift, undefined, `${id} must not pin flow-shift`);
    assert.equal(s.offloadToCpu, undefined);
  }
  // Binary: the bundled verified build when present, else the PATH default.
  const bundled = join(BENCH_DIR, 'sd-dist', 'sd-cli');
  for (const id of Object.keys(expected)) {
    const bin = cfg.backends[id].sdcli.binary;
    assert.equal(bin, existsSync(bundled) ? bundled : 'sd-cli');
  }
  // Main model: official recipe; Turbo profiles: LoRA, no negative default.
  const main = cfg.backends['local-qwen-image-uncensored'].sdcli;
  assert.equal(main.steps, 35);
  assert.equal(main.cfgScale, 5.0);
  assert.equal(main.negativePrompt, ' ');
  assert.equal(main.loraModelDir, undefined);
  assert.equal(main.loraFile, undefined);
  const t4 = cfg.backends['local-qwen-image-uncensored-turbo4'].sdcli;
  assert.equal(t4.steps, 4);
  assert.equal(t4.cfgScale, 1.0);
  assert.equal(t4.negativePrompt, undefined);
  assert.ok(isAbsolute(t4.loraModelDir));
  assert.ok(t4.loraModelDir.endsWith('chatrlabs-omni'));
  assert.equal(t4.loraFile, 'chatrlabs-omni-turbo-4step-fp32.safetensors');
  assert.equal(t4.loraStrength, 1.0);
  const t8 = cfg.backends['local-qwen-image-uncensored-turbo8'].sdcli;
  assert.equal(t8.steps, 8);
  assert.equal(t8.cfgScale, 1.0);
  assert.ok(t8.loraModelDir.endsWith('chatrlabs-lora'));
  assert.equal(t8.loraFile, 'chatrlabs-omni-turbo-8step-fp32.safetensors');
});

test('config: dedicated env overrides move the uncensored weights only (local-qwen-image untouched)', () => {
  const saved = new Map(UNCENSORED_ENV.map((k) => [k, process.env[k]]));
  process.env.SYNTHMEDIA_QWEN_UNCENSORED_DIR = '/elsewhere/uncensored';
  process.env.SYNTHMEDIA_QWEN_UNCENSORED_LORA8_DIR = '/elsewhere/lora8';
  process.env.SYNTHMEDIA_SDCLI_BIN = '/elsewhere/sd-cli';
  try {
    const cfg = defaultConfig();
    const t4 = cfg.backends['local-qwen-image-uncensored-turbo4'].sdcli;
    const t8 = cfg.backends['local-qwen-image-uncensored-turbo8'].sdcli;
    assert.equal(t4.diffusionModel, '/elsewhere/uncensored/chatrlabs-omni/qwen-image-2.1-step90000-Q4_K_M.gguf');
    assert.equal(t4.llm, '/elsewhere/uncensored/qwen3vl-gguf/Qwen3VL-8B-Instruct-Q4_K_M.gguf');
    assert.equal(t4.vae, '/elsewhere/uncensored/vae/comfy/qwen_image_2.1_vae_bf16.safetensors');
    assert.equal(t4.loraModelDir, '/elsewhere/uncensored/chatrlabs-omni');
    assert.equal(t8.loraModelDir, '/elsewhere/lora8');
    assert.equal(t4.binary, '/elsewhere/sd-cli');
    // The pre-existing profile keeps its own defaults: the dedicated
    // uncensored variables never move it (and its own env variables are not
    // set here, so it resolves to download-directory / bench / old default).
    const legacy = cfg.backends['local-qwen-image'].sdcli;
    const legacyExpected = resolveLocalQwenDefaults({ dataDir: 'synthmedia-data' });
    assert.equal(legacy.diffusionModel, legacyExpected.diffusionModel);
    assert.equal(legacy.llm, legacyExpected.llm);
    assert.equal(legacy.vae, legacyExpected.vae);
    assert.equal(legacy.diffusionModel.includes('/elsewhere/'), false, 'uncensored env must not move the legacy weights');
    assert.equal(legacy.binary, legacyExpected.binary);
    assert.equal(legacy.flowShift, 3);
    assert.equal(legacy.samplingMethod, 'euler');
    assert.equal(legacy.steps, 20);
    assert.equal(legacy.cfgScale, 2.5);
    assert.equal(legacy.scheduler, undefined);
    assert.equal(legacy.loraModelDir, undefined);
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('config: uncensored vision mmproj — dedicated env wins, generic SYNTHMEDIA_SDCLI_VISION is the fallback, bench default only when present', () => {
  const ROOT = '/repo';
  const DIR = '/repo/.bench-qwen-image/models-uncensored';
  const DEFAULT_MMPROJ = join(DIR, 'qwen3vl-gguf', 'mmproj-Qwen3VL-8B-Instruct-F16.gguf');
  const DEDICATED = '/tmp/dedicated-mmproj.gguf';
  const GENERIC = '/tmp/generic-mmproj.gguf';
  const resolve = (env, present = []) => uncensoredDefaults({
    root: ROOT,
    env,
    exists: (p) => present.includes(p),
  });

  // Only the generic variable is set → it is used (and beats an existing default file).
  assert.equal(resolve({ SYNTHMEDIA_SDCLI_VISION: GENERIC }, [DEFAULT_MMPROJ]).vision, GENERIC);

  // Both are set → the dedicated variable wins.
  assert.equal(
    resolve({ SYNTHMEDIA_QWEN_UNCENSORED_VISION: DEDICATED, SYNTHMEDIA_SDCLI_VISION: GENERIC }).vision,
    DEDICATED,
  );
  assert.equal(resolve({ SYNTHMEDIA_QWEN_UNCENSORED_VISION: DEDICATED }).vision, DEDICATED);

  // Neither is set → the default bench path, only when the file exists.
  assert.equal(resolve({}, [DEFAULT_MMPROJ]).vision, DEFAULT_MMPROJ);
  assert.equal(resolve({}, []).vision, undefined);

  // The default path follows SYNTHMEDIA_QWEN_UNCENSORED_DIR.
  assert.equal(
    resolve(
      { SYNTHMEDIA_QWEN_UNCENSORED_DIR: '/elsewhere/uncensored' },
      ['/elsewhere/uncensored/qwen3vl-gguf/mmproj-Qwen3VL-8B-Instruct-F16.gguf'],
    ).vision,
    '/elsewhere/uncensored/qwen3vl-gguf/mmproj-Qwen3VL-8B-Instruct-F16.gguf',
  );
});

test('config: SYNTHMEDIA_SDCLI_VISION feeds the three uncensored profiles only; local-qwen-image has no visionModel', () => {
  const keys = ['SYNTHMEDIA_QWEN_UNCENSORED_VISION', 'SYNTHMEDIA_SDCLI_VISION'];
  const saved = new Map(keys.map((k) => [k, process.env[k]]));
  const uncensoredIds = [
    'local-qwen-image-uncensored',
    'local-qwen-image-uncensored-turbo4',
    'local-qwen-image-uncensored-turbo8',
  ];
  try {
    delete process.env.SYNTHMEDIA_QWEN_UNCENSORED_VISION;
    process.env.SYNTHMEDIA_SDCLI_VISION = '/tmp/generic-mmproj.gguf';
    const genericCfg = defaultConfig();
    for (const id of uncensoredIds) {
      assert.equal(genericCfg.backends[id].sdcli.visionModel, '/tmp/generic-mmproj.gguf', `${id}: generic fallback must apply`);
    }
    assert.equal(genericCfg.backends['local-qwen-image'].sdcli.visionModel, undefined, 'local-qwen-image has no visionModel');

    process.env.SYNTHMEDIA_QWEN_UNCENSORED_VISION = '/tmp/dedicated-mmproj.gguf';
    const bothCfg = defaultConfig();
    for (const id of uncensoredIds) {
      assert.equal(bothCfg.backends[id].sdcli.visionModel, '/tmp/dedicated-mmproj.gguf', `${id}: dedicated var must win`);
    }
    assert.equal(bothCfg.backends['local-qwen-image'].sdcli.visionModel, undefined);
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('argv: main model — 35 steps / CFG 5.0 / er_sde + simple / negative " " / NO flow-shift, NO LoRA', () => {
  const argv = buildSdCliArgv(
    { ...UNW, steps: 35, cfgScale: 5.0, samplingMethod: 'er_sde', scheduler: 'simple', negativePrompt: ' ' },
    { backend: 'local-qwen-image-uncensored', model: 'qwen-image-2.1-uncensored', modality: 'image', prompt: PROMPT, size: '512x512' },
    '/tmp/out.png',
  );
  assert.deepEqual(argv, [
    '--diffusion-model', UNW.diffusionModel,
    '--vae', UNW.vae,
    '--llm', UNW.llm,
    '-p', PROMPT,
    '-n', ' ',
    '--cfg-scale', '5',
    '--sampling-method', 'er_sde',
    '--scheduler', 'simple',
    '--steps', '35',
    '-H', '512', '-W', '512',
    '-o', '/tmp/out.png',
  ]);
  assert.ok(!argv.includes('--flow-shift'));
  assert.ok(!argv.includes('--lora-model-dir'));
  assert.ok(!argv.includes('--offload-to-cpu'));
});

test('argv: turbo4 — absolute --lora-model-dir, <lora:…:1.0> prompt prefix, 4 steps / CFG 1.0, no negative', () => {
  const argv = buildSdCliArgv(
    {
      ...UNW, steps: 4, cfgScale: 1.0, samplingMethod: 'er_sde', scheduler: 'simple',
      loraModelDir: '/w/chatrlabs-omni',
      loraFile: 'chatrlabs-omni-turbo-4step-fp32.safetensors',
      loraStrength: 1.0,
    },
    { backend: 'local-qwen-image-uncensored-turbo4', model: 'qwen-image-2.1-uncensored-turbo4', modality: 'image', prompt: PROMPT, size: '512x512', seed: 42 },
    '/tmp/out.png',
  );
  assert.deepEqual(argv, [
    '--diffusion-model', UNW.diffusionModel,
    '--vae', UNW.vae,
    '--llm', UNW.llm,
    '--lora-model-dir', '/w/chatrlabs-omni',
    '-p', '<lora:chatrlabs-omni-turbo-4step-fp32:1.0> a red apple on a wooden table',
    '--cfg-scale', '1',
    '--sampling-method', 'er_sde',
    '--scheduler', 'simple',
    '--steps', '4',
    '-H', '512', '-W', '512',
    '-s', '42',
    '-o', '/tmp/out.png',
  ]);
  assert.ok(!argv.includes('-n'), 'turbo profiles pass no negative prompt');
  assert.ok(!argv.includes('--flow-shift'));
});

test('argv: turbo8 — 8 steps and the 8-step LoRA tag', () => {
  const argv = buildSdCliArgv(
    {
      ...UNW, steps: 8, cfgScale: 1.0, samplingMethod: 'er_sde', scheduler: 'simple',
      loraModelDir: '/w/chatrlabs-lora',
      loraFile: 'chatrlabs-omni-turbo-8step-fp32.safetensors',
    },
    { backend: 'local-qwen-image-uncensored-turbo8', model: 'qwen-image-2.1-uncensored-turbo8', modality: 'image', prompt: PROMPT, size: '1024x1024' },
    '/tmp/out.png',
  );
  assert.deepEqual(argv, [
    '--diffusion-model', UNW.diffusionModel,
    '--vae', UNW.vae,
    '--llm', UNW.llm,
    '--lora-model-dir', '/w/chatrlabs-lora',
    '-p', '<lora:chatrlabs-omni-turbo-8step-fp32:1.0> a red apple on a wooden table',
    '--cfg-scale', '1',
    '--sampling-method', 'er_sde',
    '--scheduler', 'simple',
    '--steps', '8',
    '-H', '1024', '-W', '1024',
    '-o', '/tmp/out.png',
  ]);
});

test('argv: a relative loraModelDir resolves against the diffusion model directory; an existing <lora:> prompt is not double-prefixed', () => {
  assert.equal(
    resolveLoraModelDir({ ...UNW, loraModelDir: 'loras' }),
    '/w/chatrlabs-omni/loras',
  );
  const argv = buildSdCliArgv(
    {
      ...UNW, steps: 4, cfgScale: 1.0, samplingMethod: 'er_sde', scheduler: 'simple',
      loraModelDir: 'loras',
      loraFile: 'chatrlabs-omni-turbo-4step-fp32.safetensors',
    },
    { backend: 'x', model: 'qwen-image-2.1-uncensored-turbo4', modality: 'image', prompt: '<lora:custom:0.5> mine' },
    '/tmp/out.png',
  );
  assert.equal(argv[argv.indexOf('--lora-model-dir') + 1], '/w/chatrlabs-omni/loras');
  assert.equal(argv[argv.indexOf('-p') + 1], '<lora:custom:0.5> mine');
});

test('argv: an explicit request negativePrompt wins over the profile default; options.scheduler/flowShift override', () => {
  const argv = buildSdCliArgv(
    { ...UNW, steps: 35, cfgScale: 5.0, samplingMethod: 'er_sde', scheduler: 'simple', negativePrompt: ' ' },
    {
      backend: 'local-qwen-image-uncensored', model: 'qwen-image-2.1-uncensored', modality: 'image',
      prompt: PROMPT, negativePrompt: 'blurry, watermark',
      options: { scheduler: 'karras', flowShift: 2.5 },
    },
    '/tmp/out.png',
  );
  assert.equal(argv[argv.indexOf('-n') + 1], 'blurry, watermark');
  assert.equal(argv[argv.indexOf('--scheduler') + 1], 'karras');
  assert.equal(argv[argv.indexOf('--flow-shift') + 1], '2.5');
});

test('argv: the pre-existing local-qwen-image template is unchanged (flow-shift 3, euler, 20 steps, CFG 2.5)', () => {
  const argv = buildSdCliArgv(
    { ...MODELS, steps: 20, cfgScale: 2.5, flowShift: 3, samplingMethod: 'euler' },
    { backend: 'local-qwen-image', model: 'qwen-image', modality: 'image', prompt: 'a red cube' },
    '/tmp/out/output.png',
  );
  assert.deepEqual(argv, [
    '--diffusion-model', MODELS.diffusionModel,
    '--vae', MODELS.vae,
    '--llm', MODELS.llm,
    '-p', 'a red cube',
    '--cfg-scale', '2.5',
    '--sampling-method', 'euler',
    '--flow-shift', '3',
    '--steps', '20',
    '-H', '1024', '-W', '1024',
    '-o', '/tmp/out/output.png',
  ]);
  assert.ok(!argv.includes('--scheduler'), 'a profile without scheduler must not get the flag');
  assert.ok(!argv.includes('--lora-model-dir'));
});

test('capabilities: sd-cli-image exposes per-model sizes/formats/notes; the uncensored models declare ONE reference image, the legacy model none', () => {
  const backend = createSdCliImageBackend(cfgWith({
    binary: '/bin/echo',
    diffusionModel: '/w/model.gguf',
    spoolDir: '/tmp/spool',
  }, {
    id: 'local-qwen-image-uncensored-turbo4',
    model: 'qwen-image-2.1-uncensored-turbo4',
    models: ['qwen-image-2.1-uncensored-turbo4'],
  }), { spawnFn: () => fakeChild() });
  const caps = backend.capabilities();
  assert.equal(caps.realSubmitAllowed, true);
  const spec = caps.modelCapabilities['qwen-image-2.1-uncensored-turbo4'];
  assert.ok(spec, 'modelCapabilities must carry the model');
  assert.equal(spec.modality, 'image');
  assert.deepEqual(spec.sizes, ['512x512', '1024x1024']);
  assert.deepEqual(spec.formats, ['png']);
  assert.ok(typeof spec.notes === 'string' && spec.notes.length > 0);
  // Locally verified: --ref-image + --llm_vision. One image only.
  assert.equal(spec.referenceImages, true);
  assert.equal(spec.maxReferenceImages, 1);
  // The legacy model also gains its capability data (workbench size chips).
  const legacy = createSdCliImageBackend(cfgWith({
    binary: '/bin/echo', diffusionModel: '/w/model.gguf', spoolDir: '/tmp/spool',
  }), { spawnFn: () => fakeChild() });
  const legacySpec = legacy.capabilities().modelCapabilities['qwen-image'];
  assert.deepEqual(legacySpec.sizes, ['1024x1024']);
  assert.equal('referenceImages' in legacySpec, false, 'the official Qwen Image profile stays text-to-image only');
});

test('workbench payload: the uncensored backends are listed, unblocked, with size chips and reference-image support', () => {
  const cfg = withCleanEnv(() => defaultConfig());
  const inputs = Object.values(cfg.backends).map((b) => {
    const backend = createSdCliImageBackend(b, { spawnFn: () => fakeChild() });
    const caps = backend.capabilities();
    return {
      id: b.id,
      protocol: caps.protocol,
      modalities: caps.modalities,
      models: caps.models,
      modelCapabilities: caps.modelCapabilities,
      online: caps.online,
      protocolVerified: caps.protocolVerified,
      liveVerified: caps.liveVerified,
      realSubmitAllowed: caps.realSubmitAllowed,
    };
  }).filter((b) => b.protocol === 'sd-cli-image');
  const payload = buildWorkbenchPayload(inputs);
  for (const id of [
    'local-qwen-image-uncensored',
    'local-qwen-image-uncensored-turbo4',
    'local-qwen-image-uncensored-turbo8',
  ]) {
    const b = payload.backends.find((x) => x.id === id);
    assert.ok(b, `${id} must appear in the workbench inventory`);
    assert.equal(b.realSubmitAllowed, true, `${id} must not be shown as blocked`);
    assert.equal(b.online, false);
    assert.equal(b.models.length, 1);
    const m = b.models[0];
    assert.equal(m.modality, 'image');
    assert.deepEqual(m.sizes, ['512x512', '1024x1024']);
    assert.ok(typeof m.notes === 'string' && m.notes.length > 0);
    assert.equal(m.supportsReferenceImages, true, `${id} must show the reference upload control`);
    assert.equal(m.maxReferenceImages, 1);
  }
  const legacy = payload.backends.find((x) => x.id === 'local-qwen-image');
  assert.ok(legacy, 'the official profile stays in the inventory');
  assert.equal(legacy.models[0].supportsReferenceImages, undefined, 'no reference upload for the official model');
});

test('setup validation: a configured LoRA directory/file must exist (never a silent LoRA-less run)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-lora-'));
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const mk = (loraModelDir, loraFile) => createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    spoolDir: join(dir, 'spool'),
    loraModelDir,
    loraFile,
  }), { spawnFn: () => fakeChild() });
  await assert.rejects(
    mk(join(dir, 'no-such-lora-dir'), 'x.safetensors').create(
      { backend: 'x', model: 'qwen-image-2.1-uncensored-turbo4', modality: 'image', prompt: 'x' },
      new AbortController().signal,
    ),
    (err) => err.code === 'E_OFFLINE_UNAVAILABLE' && err.message.includes('loraModelDir'),
  );
  await mkdir(join(dir, 'loras'), { recursive: true });
  await assert.rejects(
    mk(join(dir, 'loras'), 'missing.safetensors').create(
      { backend: 'x', model: 'qwen-image-2.1-uncensored-turbo4', modality: 'image', prompt: 'x' },
      new AbortController().signal,
    ),
    (err) => err.code === 'E_OFFLINE_UNAVAILABLE' && err.message.includes('loraFile'),
  );
  // Both present ⇒ the run is allowed to spawn.
  await writeFile(join(dir, 'loras', 'present.safetensors'), 'x');
  const children = [];
  const ok = createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    spoolDir: join(dir, 'spool'),
    loraModelDir: join(dir, 'loras'),
    loraFile: 'present.safetensors',
  }), { spawnFn: (cmd, args) => { const c = fakeChild(); c.cmd = cmd; c.args = args; children.push(c); return c; } });
  const { remoteId } = await ok.create(
    { backend: 'x', model: 'qwen-image-2.1-uncensored-turbo4', modality: 'image', prompt: 'x' },
    new AbortController().signal,
  );
  assert.ok(remoteId.startsWith('sdcli-'));
  assert.equal(children[0].args[children[0].args.indexOf('--lora-model-dir') + 1], join(dir, 'loras'));
  assert.equal(children[0].args[children[0].args.indexOf('-p') + 1], '<lora:present:1.0> x');
});

test('workbench generate: the new backend/model ids pass the submit validator and keep the profile negative default', () => {
  for (const [backend, model] of [
    ['local-qwen-image-uncensored', 'qwen-image-2.1-uncensored'],
    ['local-qwen-image-uncensored-turbo4', 'qwen-image-2.1-uncensored-turbo4'],
    ['local-qwen-image-uncensored-turbo8', 'qwen-image-2.1-uncensored-turbo8'],
  ]) {
    const parsed = parseGenerateRequest({
      backend, model, modality: 'image', prompt: PROMPT, size: '512x512', seed: 42,
    });
    assert.equal(parsed.ok, true, `${backend} must be submittable through the workbench route`);
    assert.equal(parsed.request.backend, backend);
    assert.equal(parsed.request.model, model);
    assert.equal(parsed.request.size, '512x512');
    // An empty negative-prompt field must NOT override the profile default.
    assert.equal(parsed.request.negativePrompt, undefined);
  }
});

// --- reference images (sd-cli `--ref-image` + `--llm_vision`, locally verified) ---

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-body'),
]);
const JPEG_BYTES = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('fake-jpeg-body')]);
const WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF'), Buffer.from([0x20, 0x00, 0x00, 0x00]), Buffer.from('WEBP'), Buffer.from('VP8 fake'),
]);
const uri = (mime, bytes) => `data:${mime};base64,${bytes.toString('base64')}`;
const PNG_URI = uri('image/png', PNG_BYTES);
const JPEG_URI = uri('image/jpeg', JPEG_BYTES);
const WEBP_URI = uri('image/webp', WEBP_BYTES);

const REF_MODEL = 'qwen-image-2.1-uncensored-turbo4';
const REF_BACKEND = 'local-qwen-image-uncensored-turbo4';

/** A reference-capable backend on a real tmp spool (weights + mmproj exist). */
async function refBackend(sdcli = {}, cfgOver = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-ref-'));
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors', 'mmproj.gguf']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const children = [];
  const backend = createSdCliImageBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    visionModel: join(dir, 'mmproj.gguf'),
    spoolDir: join(dir, 'spool'),
    ...sdcli,
  }, {
    id: REF_BACKEND,
    model: REF_MODEL,
    models: [REF_MODEL],
    ...cfgOver,
  }), {
    spawnFn: (cmd, args) => { const c = fakeChild(); c.cmd = cmd; c.args = args; children.push(c); return c; },
  });
  return { dir, bin, backend, children };
}

const refReq = (images, extra = {}) => ({
  backend: REF_BACKEND, model: REF_MODEL, modality: 'image', prompt: 'a cat', size: '512x512',
  ...(images ? { images } : {}),
  ...extra,
});

test('reference image: the adapter writes a plugin-named ref file into the run spool dir and appends --ref-image + --llm_vision before -o', async () => {
  const { dir, backend, children } = await refBackend();
  const { remoteId } = await backend.create(
    refReq([{ role: 'reference_image', dataUri: PNG_URI }]),
    new AbortController().signal,
  );
  assert.ok(remoteId.startsWith('sdcli-'));
  assert.equal(children.length, 1, 'exactly one child');
  const args = children[0].args;
  const outPath = args[args.indexOf('-o') + 1];
  const runDir = dirname(outPath);
  assert.ok(runDir.startsWith(join(dir, 'spool')), 'the run lives under the spool root');
  // The file name is plugin-generated (never the caller's) and the bytes are
  // exactly the decoded data URI.
  const refPath = join(runDir, 'ref-0.png');
  assert.ok(existsSync(refPath), 'ref-0.png exists in the run spool directory');
  assert.deepEqual([...(await readFile(refPath))], [...PNG_BYTES]);
  assert.equal(args[args.indexOf('--ref-image') + 1], refPath);
  assert.equal(args[args.indexOf('--llm_vision') + 1], join(dir, 'mmproj.gguf'));
  assert.ok(args.indexOf('--ref-image') < args.indexOf('-o'), 'reference flags precede -o');
  assert.ok(args.indexOf('--llm_vision') < args.indexOf('-o'));
  assert.equal(args[args.length - 2], '-o');
  assert.equal(args[args.length - 1], outPath);
  assert.ok(!args.includes('--init-img'), 'ref mode never emits --init-img');
  assert.ok(!args.includes('--strength'), 'ref mode never emits --strength');
  // The text-to-image argv is otherwise untouched.
  assert.equal(args[args.indexOf('-H') + 1], '512');
  assert.equal(args[args.indexOf('-W') + 1], '512');
});

test('reference image: jpeg and webp payloads keep their verified extension', async () => {
  const { backend, children } = await refBackend();
  const jpeg = await backend.create(refReq([{ role: 'reference_image', dataUri: JPEG_URI }]), new AbortController().signal);
  const jpegArgs = children[0].args;
  const jpegPath = jpegArgs[jpegArgs.indexOf('--ref-image') + 1];
  assert.ok(jpegPath.endsWith('/ref-0.jpg'), jpegPath);
  assert.deepEqual([...(await readFile(jpegPath))], [...JPEG_BYTES]);
  assert.ok(jpeg.remoteId.startsWith('sdcli-'));

  const webp = await backend.create(refReq([{ role: 'reference_image', dataUri: WEBP_URI }]), new AbortController().signal);
  const webpArgs = children[1].args;
  const webpPath = webpArgs[webpArgs.indexOf('--ref-image') + 1];
  assert.ok(webpPath.endsWith('/ref-0.webp'), webpPath);
  assert.deepEqual([...(await readFile(webpPath))], [...WEBP_BYTES]);
  assert.ok(webp.remoteId.startsWith('sdcli-'));
});

test('reference image: an undeclared model, a frame role, a count above the maximum and a faked MIME are refused BEFORE any spawn', async () => {
  const { backend, children } = await refBackend();
  const signal = new AbortController().signal;

  // The official Qwen Image model declares no reference capability.
  await assert.rejects(
    backend.create(
      { backend: 'local-qwen-image', model: 'qwen-image', modality: 'image', prompt: 'x', images: [{ role: 'reference_image', dataUri: PNG_URI }] },
      signal,
    ),
    (err) => err.code === 'E_REFERENCE_IMAGES' && err.message.includes('does not declare reference-image support'),
  );

  // first/last frames are never silently dropped on an image backend.
  await assert.rejects(
    backend.create(refReq([{ role: 'first_frame', dataUri: PNG_URI }]), signal),
    (err) => err.code === 'E_REQUEST' && err.message.includes('first_frame'),
  );
  await assert.rejects(
    backend.create(refReq([{ role: 'last_frame', dataUri: PNG_URI }]), signal),
    (err) => err.code === 'E_REQUEST' && err.message.includes('last_frame'),
  );

  // Two reference images exceed the verified maximum of one.
  await assert.rejects(
    backend.create(refReq([
      { role: 'reference_image', dataUri: PNG_URI },
      { role: 'reference_image', dataUri: JPEG_URI },
    ]), signal),
    (err) => err.code === 'E_REFERENCE_IMAGES' && err.message.includes('at most 1 reference image'),
  );

  // A declared MIME that the bytes do not carry is refused.
  await assert.rejects(
    backend.create(refReq([{ role: 'reference_image', dataUri: uri('image/png', JPEG_BYTES) }]), signal),
    (err) => err.code === 'E_REFERENCE_IMAGES' && err.message.includes('not a PNG'),
  );
  await assert.rejects(
    backend.create(refReq([{ role: 'reference_image', dataUri: uri('image/webp', PNG_BYTES) }]), signal),
    (err) => err.code === 'E_REFERENCE_IMAGES' && err.message.includes('not a WebP'),
  );

  // A filesystem path / remote URL is never accepted as a reference.
  await assert.rejects(
    backend.create(refReq([{ role: 'reference_image', dataUri: '/etc/passwd' }]), signal),
    (err) => err.code === 'E_REFERENCE_IMAGES' && err.message.includes('inline data:image'),
  );

  // Oversized payload (the adapter ceiling is 8 MiB of decoded bytes).
  const huge = Buffer.concat([PNG_BYTES, Buffer.alloc(8 * 1024 * 1024)]);
  await assert.rejects(
    backend.create(refReq([{ role: 'reference_image', dataUri: uri('image/png', huge) }]), signal),
    (err) => err.code === 'E_REFERENCE_IMAGES' && err.message.includes('allowed 1..'),
  );

  assert.equal(children.length, 0, 'nothing was ever spawned');
});

test('reference image: a reference submit without a vision projector (or with a missing one) fails with E_OFFLINE_UNAVAILABLE', async () => {
  const noVision = await refBackend({ visionModel: undefined });
  await assert.rejects(
    noVision.backend.create(refReq([{ role: 'reference_image', dataUri: PNG_URI }]), new AbortController().signal),
    (err) => err.code === 'E_OFFLINE_UNAVAILABLE' && err.message.includes('visionModel'),
  );
  assert.equal(noVision.children.length, 0);

  const missingFile = await refBackend({ visionModel: join(noVision.dir, 'no-such-mmproj.gguf') });
  await assert.rejects(
    missingFile.backend.create(refReq([{ role: 'reference_image', dataUri: PNG_URI }]), new AbortController().signal),
    (err) => err.code === 'E_OFFLINE_UNAVAILABLE' && err.message.includes('visionModel not found'),
  );
  assert.equal(missingFile.children.length, 0);

  // A text-only submit on the same profile is unaffected by a missing mmproj.
  const plain = await refBackend({ visionModel: undefined });
  const { remoteId } = await plain.backend.create(refReq(undefined), new AbortController().signal);
  assert.ok(remoteId.startsWith('sdcli-'));
  assert.ok(!plain.children[0].args.includes('--llm_vision'));
  assert.ok(!plain.children[0].args.includes('--ref-image'));
});

test('reference image: referenceMode "init" emits --init-img plus an EXPLICIT --strength (sd-cli default 0.75 is a no-op)', async () => {
  const { dir, backend, children } = await refBackend({ referenceMode: 'init' });
  await backend.create(refReq([{ role: 'reference_image', dataUri: PNG_URI }]), new AbortController().signal);
  const args = children[0].args;
  const outPath = args[args.indexOf('-o') + 1];
  const refPath = join(dirname(outPath), 'ref-0.png');
  assert.equal(args[args.indexOf('--init-img') + 1], refPath);
  assert.equal(args[args.indexOf('--strength') + 1], '0.5');
  assert.ok(!args.includes('--ref-image'));
  assert.ok(!args.includes('--llm_vision'), 'init mode needs no vision projector');

  const strong = await refBackend({ referenceMode: 'init', referenceStrength: 0.8 });
  await strong.backend.create(refReq([{ role: 'reference_image', dataUri: PNG_URI }]), new AbortController().signal);
  assert.equal(strong.children[0].args[strong.children[0].args.indexOf('--strength') + 1], '0.8');
});

test('reference image: buildSdCliArgv keeps the reference flags in a stable order and adds nothing without references', async () => {
  const profile = {
    ...MODELS, steps: 4, cfgScale: 1.0, samplingMethod: 'er_sde', scheduler: 'simple',
    visionModel: '/w/mmproj.gguf', imageCfgScale: 1.5,
  };
  const req = { backend: REF_BACKEND, model: REF_MODEL, modality: 'image', prompt: 'x', size: '512x512' };
  const plain = buildSdCliArgv(profile, req, '/tmp/out.png');
  assert.ok(!plain.includes('--ref-image') && !plain.includes('--llm_vision') && !plain.includes('--img-cfg-scale'));
  const withRef = buildSdCliArgv(profile, req, '/tmp/out.png', ['/spool/ref-0.png']);
  assert.deepEqual(withRef.slice(-8), [
    '--ref-image', '/spool/ref-0.png',
    '--llm_vision', '/w/mmproj.gguf',
    '--img-cfg-scale', '1.5',
    '-o', '/tmp/out.png',
  ]);
});

test('reference image: purge removes the whole spool directory INCLUDING the written reference files', async () => {
  const { backend, children } = await refBackend();
  const { remoteId } = await backend.create(
    refReq([{ role: 'reference_image', dataUri: PNG_URI }]),
    new AbortController().signal,
  );
  const args = children[0].args;
  const runDir = dirname(args[args.indexOf('-o') + 1]);
  const refPath = join(runDir, 'ref-0.png');
  assert.ok(existsSync(refPath));
  children[0].finish(1);
  await backend.purge(remoteId);
  assert.equal(existsSync(runDir), false, 'the spool directory (output, log, state, refs) is gone');
});

test('reference image: the central registry gate lets sd-cli-image through and the per-MODEL check still refuses', async () => {
  const { createBackend } = await import('../lib/backends/index.js');
  const { dir } = await refBackend();
  const cfg = cfgWith({
    binary: join(dir, 'sd-cli'),
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    visionModel: join(dir, 'mmproj.gguf'),
    spoolDir: join(dir, 'spool'),
  }, { id: REF_BACKEND, model: REF_MODEL, models: [REF_MODEL] });
  const backend = createBackend(cfg);
  await assert.rejects(
    backend.create(
      { backend: REF_BACKEND, model: 'qwen-image', modality: 'image', prompt: 'x', images: [{ role: 'reference_image', dataUri: PNG_URI }] },
      new AbortController().signal,
    ),
    (err) => err.code === 'E_REFERENCE_IMAGES'
      // the MODEL gate, not the protocol gate
      && err.message.includes('does not declare reference-image support')
      && !err.message.includes('no reference-image wire field'),
  );
});
