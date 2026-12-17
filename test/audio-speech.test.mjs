/**
 * OpenAI Audio Speech (CosyVoice / `cosy-voice`) contract test.
 *
 * Shape per the provider docs (2026-12-16):
 * - POST {base}/v1/audio/speech, Authorization: Bearer <key>,
 *   body {model, input, voice?, instructions?, response_format?, speed?}
 * - 200 → raw audio bytes (wav 24 kHz mono for CosyVoice)
 * - errors: {error:{message, code, type}} with a real HTTP status.
 *
 * All requests hit a local mock server. NO real vendor call is made.
 * @module
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

// Minimal RIFF/WAVE container bytes (24 kHz mono PCM header + payload).
const WAV_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
  0x66, 0x6d, 0x74, 0x20, 0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
  0x80, 0x3e, 0x00, 0x00, 0x00, 0x7d, 0x00, 0x00, 0x02, 0x00, 0x10, 0x00,
  0x64, 0x61, 0x74, 0x61, 0x00, 0x00, 0x00, 0x00,
]);

test('openai audio speech: sync POST /v1/audio/speech returns wav inline, bytes intact', async () => {
  const seen = { url: null, auth: null, body: null };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      seen.url = req.url;
      seen.auth = req.headers['authorization'] ?? null;
      seen.body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'Content-Type': 'audio/wav' });
      res.end(WAV_BYTES);
    });
  });
  const base = await listen(server);
  try {
    process.env.SYNTHMEDIA_SPEECH_TEST_KEY = 'speech-test-key-7a7a';
    const { resolveConfig } = await import('../lib/config.js');
    const { createBackendRegistry } = await import('../lib/backends/index.js');
    const { JobManager } = await import('../lib/jobs.js');
    const cfg = resolveConfig({
      outputDir: await mkdtemp(join(tmpdir(), 'synth-speech-')),
      backends: {
        'my-tts': {
          protocol: 'openai-audio-speech-compatible', model: 'cosy-voice', models: ['cosy-voice'],
          modalities: ['audio'], baseUrl: base, authStyle: 'bearer',
          authEnv: 'SYNTHMEDIA_SPEECH_TEST_KEY', online: true, timeoutMs: 20_000,
          protocolVerified: true, liveVerified: true,
          paths: { submit: '/v1/audio/speech', status: '/v1/audio/speech' },
          tts: { speaker: 'vc_zh_female_yingyujiaoxue', format: 'wav' },
        },
      },
    });
    const jobs = new JobManager(cfg, createBackendRegistry(cfg));
    const rec = await jobs.wait((await jobs.start({ backend: 'my-tts', model: 'cosy-voice', modality: 'audio', prompt: '今天下午三点开会，地点在二楼会议室。' })).id);
    assert.equal(rec.status, 'succeeded');
    assert.equal(rec.artifacts.length, 1);
    assert.equal(rec.artifacts[0].kind, 'audio');
    assert.equal(rec.artifacts[0].mimeType, 'audio/wav');
    assert.equal(seen.url, '/v1/audio/speech');
    assert.equal(seen.auth, 'Bearer speech-test-key-7a7a');
    assert.equal(seen.body.model, 'cosy-voice');
    assert.equal(seen.body.input, '今天下午三点开会，地点在二楼会议室。');
    assert.equal(seen.body.voice, 'vc_zh_female_yingyujiaoxue');
    assert.equal(seen.body.response_format, 'wav');
    const bytes = await readFile(rec.artifacts[0].path);
    assert.ok(bytes.equals(WAV_BYTES), 'wav bytes must survive byte-for-byte');
    assert.ok(!JSON.stringify(rec).includes('speech-test-key-7a7a'), 'secret never appears in the record');
  } finally {
    server.close();
    delete process.env.SYNTHMEDIA_SPEECH_TEST_KEY;
  }
});

test('openai audio speech: HTTP errors are structured and sanitized', async () => {
  let mode = 'bad-voice';
  const server = createServer((req, res) => {
    if (mode === 'bad-voice') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'invalid_voice', message: 'voice not found; key=sk-leak-me-1234567890', type: 'invalid_request_error' } }));
    } else {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'model_not_found', message: 'No available channel', type: 'new_api_error' } }));
    }
  });
  const base = await listen(server);
  try {
    process.env.SYNTHMEDIA_SPEECH_TEST_KEY = 'speech-test-key-7a7a';
    const { resolveConfig } = await import('../lib/config.js');
    const { createBackendRegistry } = await import('../lib/backends/index.js');
    const { JobManager } = await import('../lib/jobs.js');
    const cfg = resolveConfig({
      outputDir: await mkdtemp(join(tmpdir(), 'synth-speech-')),
      backends: {
        'my-tts': {
          protocol: 'openai-audio-speech-compatible', model: 'cosy-voice', models: ['cosy-voice'],
          modalities: ['audio'], baseUrl: base, authStyle: 'bearer',
          authEnv: 'SYNTHMEDIA_SPEECH_TEST_KEY', online: true, timeoutMs: 20_000,
          protocolVerified: true,
          paths: { submit: '/v1/audio/speech', status: '/v1/audio/speech' },
          tts: { speaker: 'alloy', format: 'wav' },
        },
      },
    });
    const jobs = new JobManager(cfg, createBackendRegistry(cfg));
    const first = await jobs.wait((await jobs.start({ backend: 'my-tts', model: 'cosy-voice', modality: 'audio', prompt: 'x' })).id);
    assert.equal(first.status, 'failed');
    assert.equal(first.error.code, 'E_REQUEST');
    assert.ok(first.error.message.includes('invalid_voice'));
    assert.ok(!first.error.message.includes('sk-leak-me'), 'credential-shaped text is redacted');
    mode = 'no-channel';
    const second = await jobs.wait((await jobs.start({ backend: 'my-tts', model: 'cosy-voice', modality: 'audio', prompt: 'x' })).id);
    assert.equal(second.status, 'failed');
    assert.equal(second.error.code, 'E_REMOTE');
    assert.equal(second.error.retriable, true);
  } finally {
    server.close();
    delete process.env.SYNTHMEDIA_SPEECH_TEST_KEY;
  }
});

test('openai audio speech: unverified profile blocks before any network I/O', async () => {
  let requests = 0;
  const server = createServer(() => { requests += 1; });
  const base = await listen(server);
  try {
    process.env.SYNTHMEDIA_SPEECH_TEST_KEY = 'speech-test-key-7a7a';
    const { resolveConfig } = await import('../lib/config.js');
    const { createBackendRegistry } = await import('../lib/backends/index.js');
    const { JobManager } = await import('../lib/jobs.js');
    const cfg = resolveConfig({
      outputDir: await mkdtemp(join(tmpdir(), 'synth-speech-')),
      backends: {
        'my-tts': {
          protocol: 'openai-audio-speech-compatible', model: 'cosy-voice', models: ['cosy-voice'],
          modalities: ['audio'], baseUrl: base, authStyle: 'bearer',
          authEnv: 'SYNTHMEDIA_SPEECH_TEST_KEY', online: true, timeoutMs: 20_000,
          protocolVerified: false,
          paths: { submit: '/v1/audio/speech', status: '/v1/audio/speech' },
          tts: { speaker: 'v1', format: 'wav' },
        },
      },
    });
    const jobs = new JobManager(cfg, createBackendRegistry(cfg));
    const rec = await jobs.wait((await jobs.start({ backend: 'my-tts', model: 'cosy-voice', modality: 'audio', prompt: 'x' })).id);
    assert.equal(rec.status, 'failed');
    assert.equal(rec.error.code, 'E_PROTOCOL_UNVERIFIED');
    assert.equal(requests, 0);
  } finally {
    server.close();
    delete process.env.SYNTHMEDIA_SPEECH_TEST_KEY;
  }
});

test('default config exposes bza-hub-tts / cosy-voice for the bza hub', async () => {
  const { defaultConfig, ENV_DOC } = await import('../lib/config.js');
  const cfg = defaultConfig();
  const b = cfg.backends['bza-hub-tts'];
  assert.ok(b, 'bza-hub-tts preset exists');
  assert.equal(b.protocol, 'openai-audio-speech-compatible');
  assert.equal(b.model, 'cosy-voice');
  assert.deepEqual(b.modalities, ['audio']);
  assert.equal(b.baseUrl, 'https://llm.inner.bza.edu.cn/hub');
  assert.equal(b.authEnv, 'SYNTHMEDIA_ZGCI_API_KEY');
  assert.equal(b.paths.submit, '/v1/audio/speech');
  assert.equal(b.tts.speaker, 'vc_zh_female_yingyujiaoxue');
  assert.equal(b.tts.format, 'wav');
  assert.equal(b.protocolVerified, true);
  assert.equal(b.liveVerified, true);
  assert.ok(ENV_DOC);
});
