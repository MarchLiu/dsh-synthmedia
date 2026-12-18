/**
 * sd-cli-video (stable-diffusion.cpp local H3 GGUF video sidecar) unit tests.
 * Process seam is injected: scripted fake child emits sd-cli progress output
 * and materializes the output MP4. No real diffusion process ever starts.
 * @module
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdCliVideoBackend, buildSdCliVideoArgv, parseSdCliVideoSize, resolveVideoFiles } from '../lib/backends/sd-cli-video.js';
import { defaultConfig } from '../lib/config.js';

const FILES = {
  diffusionModel: '/fake/sakura-h3.fl2va-q4km.gguf',
  llm: '/fake/sakura-h3.textenc-uncensored-q4km.gguf',
  vae: '/fake/sakura-h3.video-vae.safetensors',
  audioVae: '/fake/sakura-h3.audio-vae.safetensors',
};

function cfgWith(sdcli, over = {}) {
  return {
    id: 'local-h3-sakura',
    protocol: 'sd-cli-video',
    model: 'sakura-minimax-h3-uncensored-q4km',
    models: ['sakura-minimax-h3-uncensored-q4km'],
    modalities: ['video'],
    baseUrl: 'http://127.0.0.1',
    authStyle: 'none',
    online: false,
    timeoutMs: 1000,
    protocolVerified: true,
    liveVerified: false,
    sdcli,
    ...over,
  };
}

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = [];
  child.kill = (sig) => { child.killed.push(sig); return true; };
  child.emitErr = (text) => child.stderr.emit('data', Buffer.from(text));
  child.finish = (code) => child.emit('close', code);
  return child;
}

test('argv template: H3 vid_gen recipe with model-matched weight files', () => {
  const argv = buildSdCliVideoArgv(
    {
      ...FILES,
      modelFiles: {
        'sakura-minimax-h3-uncensored-q5km': {
          diffusionModel: '/fake/q5-denoiser.gguf',
          llm: '/fake/q5-encoder.gguf',
          vae: '/fake/video-vae.safetensors',
          audioVae: '/fake/audio-vae.safetensors',
        },
      },
      steps: 8, cfgScale: 1.0, fps: 24, videoFrames: 22, rng: 'cpu', diffusionFa: true,
    },
    { backend: 'local-h3-sakura', model: 'sakura-minimax-h3-uncensored-q5km', modality: 'video', prompt: 'a red fox', size: '480x288', seed: 42 },
    '/tmp/out/output.mp4',
  );
  const text = argv.join(' ');
  assert.ok(argv[0] === '-M' && argv[1] === 'vid_gen');
  assert.ok(text.includes('--diffusion-model /fake/q5-denoiser.gguf'));
  assert.ok(text.includes('--llm /fake/q5-encoder.gguf'));
  assert.ok(text.includes('--vae /fake/video-vae.safetensors'));
  assert.ok(text.includes('--audio-vae /fake/audio-vae.safetensors'));
  assert.ok(text.includes('-p a red fox'));
  assert.ok(argv[argv.indexOf('--cfg-scale') + 1] === '1');
  assert.ok(argv[argv.indexOf('--steps') + 1] === '8');
  assert.ok(argv[argv.indexOf('-W') + 1] === '480' && argv[argv.indexOf('-H') + 1] === '288');
  assert.ok(argv[argv.indexOf('--video-frames') + 1] === '22');
  assert.ok(argv[argv.indexOf('--fps') + 1] === '24');
  assert.ok(argv[argv.indexOf('--rng') + 1] === 'cpu');
  assert.ok(argv.includes('--diffusion-fa'));
  assert.ok(argv[argv.indexOf('-s') + 1] === '42');
  assert.ok(argv[argv.length - 2] === '-o' && argv[argv.length - 1] === '/tmp/out/output.mp4');
});

test('argv: durationSeconds maps to frames at fps; unknown model falls back to profile files', () => {
  const argv = buildSdCliVideoArgv(
    { ...FILES, steps: 8, cfgScale: 1, fps: 24, diffusionFa: true },
    { backend: 'local-h3-sakura', model: 'sakura-minimax-h3-uncensored-q4km', modality: 'video', prompt: 'x', durationSeconds: 2 },
    '/tmp/out.mp4',
  );
  assert.ok(argv[argv.indexOf('--video-frames') + 1] === '48');
  assert.deepEqual(resolveVideoFiles({ ...FILES, modelFiles: {} }, 'anything'), FILES);
});

test('parseSdCliVideoSize: default 480x288, 8-alignment, clamping', () => {
  assert.deepEqual(parseSdCliVideoSize(undefined), { width: 480, height: 288 });
  assert.deepEqual(parseSdCliVideoSize('1344x768'), { width: 1344, height: 768 });
  assert.deepEqual(parseSdCliVideoSize('672*384'), { width: 672, height: 384 });
  assert.deepEqual(parseSdCliVideoSize('100x100'), { width: 128, height: 128 });
  assert.deepEqual(parseSdCliVideoSize('513x519'), { width: 512, height: 512 });
  assert.throws(() => parseSdCliVideoSize('garbage'), /480x288/);
});

test('config: local-h3-sakura preset is an offline built-in video model with 4 quant variants', () => {
  const b = defaultConfig().backends['local-h3-sakura'];
  assert.ok(b, 'built-in profile missing');
  assert.equal(b.protocol, 'sd-cli-video');
  assert.equal(b.online, false);
  assert.equal(b.authStyle, 'none');
  assert.equal(b.protocolVerified, true);
  assert.equal(b.liveVerified, false);
  assert.deepEqual(b.models, [
    'sakura-minimax-h3-uncensored-q4km',
    'sakura-minimax-h3-uncensored-q5km',
    'sakura-minimax-h3-uncensored-q6k',
    'sakura-minimax-h3-uncensored-q8',
  ]);
  assert.equal(b.model, 'sakura-minimax-h3-uncensored-q4km');
  assert.ok(b.sdcli.modelFiles['sakura-minimax-h3-uncensored-q4km'].llm.includes('sakura-h3.textenc-uncensored-q4km'));
  assert.ok(b.sdcli.modelFiles['sakura-minimax-h3-uncensored-q8'].diffusionModel.includes('sakura-h3.fl2va-q8'));
  assert.equal(b.sdcli.cfgScale, 1);
  assert.equal(b.sdcli.steps, 8);
});

test('end-to-end: spawn → progress → success → fetch MP4 bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-video-'));
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors', 'avae.safetensors']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, '#!/bin/sh\n');
  const children = [];
  const spawnFn = (cmd, args) => { const c = fakeChild(); c.cmd = cmd; c.args = args; children.push(c); return c; };
  const backend = createSdCliVideoBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    audioVae: join(dir, 'avae.safetensors'),
    spoolDir: join(dir, 'spool'),
    steps: 8,
    cfgScale: 1,
    diffusionFa: true,
  }), { spawnFn });

  const { remoteId } = await backend.create(
    { backend: 'local-h3-sakura', model: 'sakura-minimax-h3-uncensored-q4km', modality: 'video', prompt: 'a cat' },
    new AbortController().signal,
  );
  assert.ok(remoteId.startsWith('sdcli-'));
  const child = children[0];
  const outPath = child.args[child.args.indexOf('-o') + 1];
  assert.ok(outPath.endsWith('output.mp4'));
  assert.equal(child.args[0], '-M');
  assert.equal(child.args[1], 'vid_gen');

  child.emitErr('  |==>                        |  1/8 -  10.0s/it - ETA 01:10\x1b[K\r');
  let poll = await backend.poll(remoteId);
  assert.equal(poll.status, 'running');
  assert.ok(poll.progress >= 10 && poll.progress < 90);
  child.emitErr('[I] sample completed in 100.0 s --- executor.cpp:22\n');
  poll = await backend.poll(remoteId);
  assert.ok(poll.progress >= 90);
  child.emitErr('[I] vae_decode completed in 10.0 s --- executor.cpp:22\n');
  poll = await backend.poll(remoteId);
  assert.ok(poll.progress >= 97);

  await mkdir(join(outPath, '..'), { recursive: true }).catch(() => undefined);
  await writeFile(outPath, Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]));
  child.finish(0);
  poll = await backend.poll(remoteId);
  assert.equal(poll.status, 'succeeded');
  assert.equal(poll.progress, 100);
  const got = await backend.fetch(remoteId);
  assert.equal(got.mimeType, 'video/mp4');
  assert.equal(got.bytes.subarray(4, 8).toString(), 'ftyp');
});

test('setup validation: missing weights fail as E_OFFLINE_UNAVAILABLE with sakura guidance', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-video-missing-'));
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const backend = createSdCliVideoBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'no-dm.gguf'),
    llm: join(dir, 'no-te.gguf'),
    spoolDir: join(dir, 'spool'),
  }), { spawnFn: () => fakeChild() });
  await assert.rejects(
    backend.create({ backend: 'local-h3-sakura', model: 'sakura-minimax-h3-uncensored-q4km', modality: 'video', prompt: 'x' }, new AbortController().signal),
    (err) => err.code === 'E_OFFLINE_UNAVAILABLE' && err.message.includes('sakura-h3.*'),
  );
  await assert.rejects(
    backend.create({ backend: 'local-h3-sakura', model: 'sakura-minimax-h3-uncensored-q4km', modality: 'image', prompt: 'x' }, new AbortController().signal),
    (err) => err.code === 'E_MODALITY',
  );
});

test('first/last frames: argv gets -i/--end-img and files are materialized in spool', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-video-frames-'));
  for (const f of ['dm.gguf', 'te.gguf', 'vae.safetensors', 'avae.safetensors']) await writeFile(join(dir, f), 'x');
  const bin = join(dir, 'sd-cli');
  await writeFile(bin, 'x');
  const children = [];
  const spawnFn = (cmd, args) => { const c = fakeChild(); c.args = args; children.push(c); return c; };
  const backend = createSdCliVideoBackend(cfgWith({
    binary: bin,
    diffusionModel: join(dir, 'dm.gguf'),
    llm: join(dir, 'te.gguf'),
    vae: join(dir, 'vae.safetensors'),
    audioVae: join(dir, 'avae.safetensors'),
    spoolDir: join(dir, 'spool'),
    steps: 8, cfgScale: 1, diffusionFa: true,
  }), { spawnFn });
  const pngUri = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
  const { remoteId } = await backend.create({
    backend: 'local-h3-sakura', model: 'sakura-minimax-h3-uncensored-q4km', modality: 'video', prompt: 'x',
    images: [{ role: 'first_frame', dataUri: pngUri }, { role: 'last_frame', dataUri: pngUri }],
  }, new AbortController().signal);
  assert.ok(remoteId.startsWith('sdcli-'));
  const args = children[0].args;
  const firstPath = args[args.indexOf('-i') + 1];
  const lastPath = args[args.indexOf('--end-img') + 1];
  assert.ok(firstPath.endsWith('frame-first.png'));
  assert.ok(lastPath.endsWith('frame-last.png'));
  assert.ok(existsSync(firstPath) && existsSync(lastPath), 'frame files written before spawn');
  assert.deepEqual([...readFileSync(firstPath).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('first/last frames: reference_image is refused instead of dropped; presets declare capability', async () => {
  const { MODEL_PRESETS } = await import('../lib/presets.js');
  for (const id of ['sakura-minimax-h3-uncensored-q4km', 'sakura-minimax-h3-uncensored-q5km', 'sakura-minimax-h3-uncensored-q6k', 'sakura-minimax-h3-uncensored-q8', 'MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Lite', 'MiniMax-H3-Max']) {
    assert.equal(MODEL_PRESETS[id].firstFrame, true, `${id} firstFrame`);
    assert.equal(MODEL_PRESETS[id].lastFrame, true, `${id} lastFrame`);
  }
  const dir = await mkdtemp(join(tmpdir(), 'sdcli-video-ref-'));
  const bin = join(dir, 'sd-cli'); await writeFile(bin, 'x');
  const backend = createSdCliVideoBackend(cfgWith({
    binary: bin, diffusionModel: join(dir, 'dm.gguf'), spoolDir: join(dir, 'spool'),
  }), { spawnFn: () => fakeChild() });
  const pngUri = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
  await writeFile(join(dir, 'dm.gguf'), 'x');
  await assert.rejects(
    backend.create({
      backend: 'local-h3-sakura', model: 'sakura-minimax-h3-uncensored-q4km', modality: 'video', prompt: 'x',
      images: [{ role: 'reference_image', dataUri: pngUri }],
    }, new AbortController().signal),
    (err) => err.code === 'E_REFERENCE_IMAGES',
  );
});
