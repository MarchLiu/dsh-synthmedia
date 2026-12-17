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
import { mkdtemp, readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdCliImageBackend, buildSdCliArgv, parseSdCliSize } from '../lib/backends/sd-cli-image.js';
import { defaultConfig } from '../lib/config.js';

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
  assert.ok(b.sdcli.diffusionModel.includes('qwen-image.diffusion-q4km.gguf.bin'));
  assert.ok(b.sdcli.spoolDir.includes('sd-cli'));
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
