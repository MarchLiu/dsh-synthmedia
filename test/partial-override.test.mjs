// Provider-card persistence semantics: partial overrides onto built-in
// presets (model toggles from the settings card) and the generic protocol
// knobs (extraBody/queryParams/headers/timeoutMs/…) that give multi-API
// combinations a non-hardcoded extension surface. Complements the parse
// tests in page.test.mjs with MERGE-level assertions — including the
// round-3 hardening: field-level patch semantics (absent ⇒ inherit, never
// clobber) for authStyle/authEnv/baseUrl/online/protocol.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { defaultConfig, validateBackend } from '../lib/config.js';
import { parseCustomProfiles, mergeCustomBackends } from '../lib/page/custom.js';
import { effectiveConfig } from '../lib/page/snapshot.js';

test('partial override: model toggle merges onto the preset, protocol fields survive', () => {
  const base = defaultConfig({});
  // bza-seed-tts is the sharp edge: preset carries raw authHeader + TTS paths.
  const cardToggle = parseCustomProfiles([{
    id: 'bza-seed-tts',
    partial: true,
    protocol: 'volcengine-ark-compatible',
    baseUrl: 'https://llm.inner.bza.edu.cn/plan/v3',
    models: ['doubao-seed-tts-2.0', 'doubao-seed-tts-2.5'],
    modalities: ['audio'],
    online: false,
  }]);
  assert.equal(cardToggle.error, undefined, 'partial entry validates');
  const merged = mergeCustomBackends({ ...base.backends }, cardToggle.profiles);
  const tts = merged['bza-seed-tts'];
  assert.deepEqual([...tts.models], ['doubao-seed-tts-2.0', 'doubao-seed-tts-2.5']);
  assert.equal(tts.model, 'doubao-seed-tts-2.0', 'default model re-derived from the checked list');
  assert.equal(tts.online, false);
  // Preset protocol fields preserved verbatim by the merge:
  assert.equal(tts.authHeader, 'X-Api-Key');
  assert.equal(tts.paths.submit, '/api/v3/tts/submit');
  assert.equal(tts.tts?.speaker, 'zh_female_xiaohe_uranus_bigtts');
  // And the merged backend still passes the strict server-side validation.
  assert.doesNotThrow(() => validateBackend(tts));
});

test('partial override never flips the safety flags, and drops fields stay preset', () => {
  const base = defaultConfig({});
  const refused = parseCustomProfiles([{
    id: 'minimax-relay', partial: true, protocol: 'minimax-video-compatible',
    baseUrl: 'https://minimax-relay.invalid', models: ['minimax-h3'], modalities: ['video'],
    liveVerified: true, // must be rejected: a partial merges after the flags
  }]);
  assert.ok(refused.error && refused.error.includes('partial'), 'flag flip via partial refused');
  assert.equal(refused.profiles.length, 0);
  // A full entry keeps its explicit flag semantics (existing behaviour).
  const full = parseCustomProfiles([{
    id: 'mine', protocol: 'openai-images-compatible', baseUrl: 'https://x.example',
    models: ['gpt-image-1'], modalities: ['image'], protocolVerified: true,
    paths: { submit: '/v1/images/generations' },
  }]);
  assert.equal(full.error, undefined);
  assert.equal(full.profiles[0].protocolVerified, true);
});

test('protocol knobs: whitelisted fields validate, carry through, and feed validateBackend', () => {
  const parsed = parseCustomProfiles([{
    id: 'combo-gateway', protocol: 'openai-video-compatible', baseUrl: 'https://gw.example',
    models: ['m-1'], modalities: ['video'],
    extraBody: { quality: 'hd', retries: 2 },
    queryParams: { 'api-version': '2024-10' },
    headers: { 'X-Trace': 'synthmedia' },
    timeoutMs: 900_000, pollIntervalMs: 4_000, defaultDurationSeconds: 5,
    syncEndpoint: '/v1/videos/sync', submitEncoding: 'multipart',
    secondsAsString: true, cancelMethod: 'DELETE',
  }]);
  assert.equal(parsed.error, undefined);
  const b = mergeCustomBackends({}, parsed.profiles)['combo-gateway'];
  assert.deepEqual(b.extraBody, { quality: 'hd', retries: 2 });
  assert.deepEqual(b.queryParams, { 'api-version': '2024-10' });
  assert.deepEqual(b.headers, { 'X-Trace': 'synthmedia' });
  assert.equal(b.timeoutMs, 900_000);
  assert.equal(b.submitEncoding, 'multipart');
  assert.doesNotThrow(() => validateBackend(b), 'knob-carrying backend validates');
});

test('protocol knobs: bad shapes rejected, secret-smelling keys still refused', () => {
  const bad = parseCustomProfiles([{
    id: 'k1', protocol: 'openai-images-compatible', baseUrl: 'https://x.example',
    models: ['gpt-image-1'], modalities: ['image'], timeoutMs: -5,
  }]);
  assert.ok(bad.error && bad.error.includes('timeoutMs'));
  const badHeader = parseCustomProfiles([{
    id: 'k2', protocol: 'openai-images-compatible', baseUrl: 'https://x.example',
    models: ['gpt-image-1'], modalities: ['image'], headers: { A: 7 },
  }]);
  assert.ok(badHeader.error && badHeader.error.includes('headers'));
  const secret = parseCustomProfiles([{
    id: 'k3', protocol: 'openai-images-compatible', baseUrl: 'https://x.example',
    models: ['gpt-image-1'], modalities: ['image'], extraBody: { apikeyValue: 'sk-x' },
  }]);
  assert.ok(secret.error && secret.error.includes('不允许存储凭据值'), 'secret guard still applies');
});

// ---------------------------------------------------------------------------
// Round-3 hardening: field-level patch semantics. The sharp regression was
// two-fold: (1) a partial without credential fields rewrote the preset's
// authStyle into 'none' (Ark TTS lost raw, hubs lost bearer); (2) the card's
// pure model toggle carried the build-time baseUrl/protocol/online, pinning
// them over the operator's backends[]/env customizations.
// ---------------------------------------------------------------------------

// The exact shape the fixed client checkbox writes for a pristine preset:
// ONLY the toggle-managed fields — no connection fields at all.
const CLIENT_TOGGLE_SHAPE = {
  id: 'bza-seed-tts', partial: true,
  models: ['doubao-seed-tts-2.0'], modalities: ['audio'],
};

test('sparse partial: parse accepts absent protocol/baseUrl/online and preserves their missingness', () => {
  const parsed = parseCustomProfiles([CLIENT_TOGGLE_SHAPE]);
  assert.equal(parsed.error, undefined, 'sparse partial validates');
  const p = parsed.profiles[0];
  assert.equal('protocol' in p, false, 'protocol not invented by the parser');
  assert.equal('baseUrl' in p, false, 'baseUrl not invented by the parser');
  assert.equal('authStyle' in p, false, 'authStyle NOT defaulted for partials — the crux of defect 1');
  assert.equal('online' in p, false, 'online not invented by the parser');
});

test('merge: bza-seed-tts keeps authStyle raw + authHeader + paths + tts after a sparse toggle merge', () => {
  const base = defaultConfig({});
  const parsed = parseCustomProfiles([CLIENT_TOGGLE_SHAPE]);
  const merged = mergeCustomBackends({ ...base.backends }, parsed.profiles);
  const tts = merged['bza-seed-tts'];
  assert.equal(tts.authStyle, 'raw', 'preset authStyle raw survives (defect 1 merge-level assertion)');
  assert.equal(tts.authEnv, 'SYNTHMEDIA_BZA_API_KEY', 'preset credential NAME survives');
  assert.equal(tts.authHeader, 'X-Api-Key', 'preset authHeader survives');
  assert.equal(tts.paths.submit, '/api/v3/tts/submit', 'TTS submit path survives');
  assert.equal(tts.paths.status, '/api/v3/tts/query', 'TTS query path survives');
  assert.equal(tts.tts?.speaker, 'zh_female_xiaohe_uranus_bigtts', 'TTS tunables survive');
  assert.equal(tts.blockRealSubmit, true, 'safety block flag survives untouched');
  assert.deepEqual([...tts.models], ['doubao-seed-tts-2.0'], 'the toggle models still apply');
  assert.doesNotThrow(() => validateBackend(tts));
});

test('merge: zgci-h3 keeps authStyle bearer + secondsAsString + hub paths after a sparse toggle merge', () => {
  const base = defaultConfig({});
  const parsed = parseCustomProfiles([{ id: 'zgci-h3', partial: true, models: ['minimax-h3', 'minimax-h3-xl'], modalities: ['video'] }]);
  const merged = mergeCustomBackends({ ...base.backends }, parsed.profiles);
  const hub = merged['zgci-h3'];
  assert.equal(hub.authStyle, 'bearer', 'preset authStyle bearer survives (defect 1 merge-level assertion)');
  assert.equal(hub.authEnv, 'SYNTHMEDIA_ZGCI_API_KEY');
  assert.equal(hub.online, true, 'preset online survives — absence no longer forces online:true nor false');
  assert.equal(hub.secondsAsString, true, 'protocol knob from the preset survives');
  assert.equal(hub.paths.submit, '/v1/videos');
  assert.equal(hub.paths.content, '/v1/videos/{id}/content');
  assert.deepEqual([...hub.models], ['minimax-h3', 'minimax-h3-xl']);
  assert.doesNotThrow(() => validateBackend(hub));
});

test('merge: operator backends[]/env baseUrl survives a sparse toggle; explicit baseUrl still wins when present', () => {
  // Operator customization path: the plugin config backends map (or env,
  // same effect inside defaultConfig) rewrote the preset's deployment URL.
  const operatorBase = defaultConfig({ backends: { 'zgci-h3': { baseUrl: 'https://operator-gw.example.com' } } });
  assert.equal(operatorBase.backends['zgci-h3'].baseUrl, 'https://operator-gw.example.com', 'fixture: operator URL applied');
  const sparse = parseCustomProfiles([{ id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'] }]);
  const mergedSparse = mergeCustomBackends({ ...operatorBase.backends }, sparse.profiles);
  assert.equal(
    mergedSparse['zgci-h3'].baseUrl, 'https://operator-gw.example.com',
    'sparse toggle must NOT clobber the operator baseUrl (defect 2 merge-level assertion)',
  );
  // Field-level semantics cut both ways: an EXPLICIT baseUrl in the stored
  // entry is a deliberate edit and still wins (legacy-shape entries keep
  // their meaning).
  const explicit = parseCustomProfiles([{
    id: 'zgci-h3', partial: true, protocol: 'openai-video-compatible',
    baseUrl: 'https://hub.zgci.org', models: ['minimax-h3'], modalities: ['video'],
  }]);
  const mergedExplicit = mergeCustomBackends({ ...operatorBase.backends }, explicit.profiles);
  assert.equal(mergedExplicit['zgci-h3'].baseUrl, 'https://hub.zgci.org', 'explicit baseUrl is an operator/edit decision and wins');
});

test('merge: explicit authEnv+authStyle in a partial DO override (field-level semantics, not blanket inheritance)', () => {
  const base = defaultConfig({});
  const parsed = parseCustomProfiles([{
    id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'],
    authEnv: 'MY_RELAY_KEY', authStyle: 'raw', authHeader: 'X-Relay-Key',
  }]);
  assert.equal(parsed.error, undefined);
  const merged = mergeCustomBackends({ ...base.backends }, parsed.profiles);
  assert.equal(merged['zgci-h3'].authStyle, 'raw', 'explicit authStyle applies');
  assert.equal(merged['zgci-h3'].authEnv, 'MY_RELAY_KEY', 'explicit authEnv applies');
  // authHeader remains unpatchable through partials (protocol-surface field).
  assert.equal(merged['zgci-h3'].authHeader, undefined, 'partial never rewrites the auth header surface');
});

test('merge: authStyle rejection without authEnv still enforced for partials (strict pairing)', () => {
  const parsed = parseCustomProfiles([{
    id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'], authStyle: 'bearer',
  }]);
  assert.ok(parsed.error && parsed.error.includes('authEnv'), 'explicit non-none authStyle requires authEnv');
  assert.equal(parsed.profiles.length, 0);
  // …but explicit 'none' needs no credential name.
  const none = parseCustomProfiles([{
    id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'], authStyle: 'none',
  }]);
  assert.equal(none.error, undefined, "authStyle 'none' pairs without authEnv");
});

test('merge: explicit online:false still applies; absent online inherits the preset value', () => {
  const base = defaultConfig({});
  const off = parseCustomProfiles([{ id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'], online: false }]);
  const mergedOff = mergeCustomBackends({ ...base.backends }, off.profiles);
  assert.equal(mergedOff['zgci-h3'].online, false, 'explicit online:false applies');
  const sparse = parseCustomProfiles([{ id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'] }]);
  const mergedSparse = mergeCustomBackends({ ...base.backends }, sparse.profiles);
  assert.equal(mergedSparse['zgci-h3'].online, true, 'absent online inherits preset (true)');
  // …and an operator-disabled preset stays off: no resurrection through a toggle.
  const opOff = defaultConfig({ backends: { 'zgci-h3': { online: false } } });
  const mergedOpOff = mergeCustomBackends({ ...opOff.backends }, sparse.profiles);
  assert.equal(mergedOpOff['zgci-h3'].online, false, 'operator-disabled preset not resurrected by a model toggle');
});

test('merge: sparse orphan partial (no matching preset) is skipped instead of corrupting the config', () => {
  const parsed = parseCustomProfiles([{ id: 'no-such-preset', partial: true, models: ['m'], modalities: ['video'] }]);
  assert.equal(parsed.error, undefined, 'sparse orphan still parses (shape is valid)');
  const merged = mergeCustomBackends({}, parsed.profiles);
  assert.equal(merged['no-such-preset'], undefined, 'unmaterializable sparse partial skipped, never a broken backend');
  // A fully-specified orphan partial CAN materialize (documented fallback).
  const full = parseCustomProfiles([{
    id: 'self-hosted', partial: true, protocol: 'openai-video-compatible',
    baseUrl: 'http://127.0.0.1:8000', models: ['m'], modalities: ['video'],
  }]);
  const mergedFull = mergeCustomBackends({}, full.profiles);
  assert.equal(mergedFull['self-hosted']?.baseUrl, 'http://127.0.0.1:8000', 'fully-specified orphan materializes');
});

test('integration: client toggle JSON round-trips through effectiveConfig with every preset surface intact', () => {
  // The REAL server path: JSON string → parseCustomProfiles →
  // mergeCustomBackends → resolveConfig (validation + second-pass override
  // application), exactly what apply()/buildSnapshot run.
  const storedJson = JSON.stringify([
    // What the fixed card writes for a pristine preset toggle:
    { id: 'bza-seed-tts', partial: true, models: ['doubao-seed-tts-2.0'], modalities: ['audio'] },
    // A knob-carrying partial a previous editor save produced:
    { id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'], timeoutMs: 900000, extraBody: { quality: 'hd' } },
  ]);
  const { config, customError } = effectiveConfig({ customProfiles: storedJson });
  assert.equal(customError, undefined, 'no parse diagnostics');
  const tts = config.backends['bza-seed-tts'];
  assert.equal(tts.authStyle, 'raw');
  assert.equal(tts.authHeader, 'X-Api-Key');
  assert.equal(tts.tts?.resourceId, 'seed-tts-2.0');
  assert.equal(tts.blockRealSubmit, true, 'still blocked — a toggle never opens real submit');
  const hub = config.backends['zgci-h3'];
  assert.equal(hub.authStyle, 'bearer');
  assert.equal(hub.baseUrl, 'https://hub.zgci.org', 'preset default baseUrl when the operator customized nothing');
  assert.equal(hub.timeoutMs, 900000, 'knob from the editor partial applies');
  assert.deepEqual(hub.extraBody, { quality: 'hd' });
  assert.equal(hub.paths.status, '/v1/videos/{id}');
  assert.equal(hub.liveVerified, true, 'preset verification flags survive (partials may not set them)');
  // Validation of the merged set passed implicitly: effectiveConfig would
  // have thrown otherwise. And the preset count is unchanged.
  assert.equal(Object.keys(config.backends).length, Object.keys(defaultConfig({}).backends).length);
});

// ---------------------------------------------------------------------------
// Round-4 hardening: authentication header names in free-form knobs. The old
// guard only matched apikey/secret/token/password, so the most common auth
// header spellings — Authorization: Bearer sk-…, X-Api-Key: sk-…,
// Proxy-Authorization, api-key — could persist static credential VALUES into
// customProfiles, violating the "credentials are env-var NAMES only" rule.
// ---------------------------------------------------------------------------

/** Build a valid full entry with one knob overridden. */
function knobEntry(knob) {
  return [{
    id: 'hdr-test', protocol: 'openai-images-compatible', baseUrl: 'https://x.example',
    models: ['gpt-image-1'], modalities: ['image'], paths: { submit: '/v1/images/generations' },
    ...knob,
  }];
}

test('secret guard: authentication header names refused in headers — every common spelling variant', () => {
  const refused = [
    'Authorization', 'authorization', 'AUTHORIZATION', 'proxy-authorization', 'Proxy-Authorization',
    'X-Api-Key', 'x-api-key', 'X-API-KEY', 'api-key', 'apikey', 'api_key', 'x_api_key',
    'X-Auth-Token', 'auth-token', 'access-token', 'Access-Token',
  ];
  for (const name of refused) {
    const parsed = parseCustomProfiles(knobEntry({ headers: { [name]: 'Bearer sk-live-value' } }));
    assert.ok(
      parsed.error && parsed.error.includes('不允许存储凭据值'),
      `headers['${name}'] must be refused (credential value smuggling), got error=${parsed.error ?? 'none'}`,
    );
    assert.equal(parsed.profiles.length, 0, `headers['${name}'] entry dropped entirely`);
  }
});

test('secret guard: same auth key names refused in queryParams and extraBody', () => {
  for (const name of ['Authorization', 'X-Api-Key', 'api-key', 'access_token']) {
    const qp = parseCustomProfiles(knobEntry({ queryParams: { [name]: 'sk-live-value' } }));
    assert.ok(qp.error && qp.error.includes('不允许存储凭据值'), `queryParams['${name}'] refused`);
    const eb = parseCustomProfiles(knobEntry({ extraBody: { [name]: 'sk-live-value' } }));
    assert.ok(eb.error && eb.error.includes('不允许存储凭据值'), `extraBody['${name}'] refused`);
  }
  // …and as a top-level field name.
  const top = parseCustomProfiles([{
    ...knobEntry({})[0], 'Authorization': 'Bearer sk-x',
  }]);
  assert.ok(top.error && top.error.includes('不允许存储凭据值'), 'top-level Authorization field refused');
});

test('secret guard: legitimate non-secret headers still pass', () => {
  const parsed = parseCustomProfiles(knobEntry({
    headers: {
      'User-Agent': 'synthmedia/1.0',
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'X-Request-Id': 'trace-42',
      'X-Trace': 'synthmedia',
    },
    queryParams: { 'api-version': '2024-10' },
    extraBody: { quality: 'hd' },
  }));
  assert.equal(parsed.error, undefined, `legit knobs must pass, got: ${parsed.error}`);
  assert.equal(parsed.profiles.length, 1);
  assert.equal(parsed.profiles[0].headers['X-Request-Id'], 'trace-42');
  // Near-miss spellings that are NOT authentication headers pass — the new
  // catalogue is normalization + exact-match (`X-Authorized-Party` squashes
  // to xauthorizedparty, not in the list). NOTE: the pre-existing generic
  // /token/i heuristic stays deliberately strict (a 'token'-bearing key is
  // treated as credential-adjacent); that legacy posture is unchanged here.
  const nearMiss = parseCustomProfiles(knobEntry({
    headers: { 'X-Authorized-Party': 'internal', 'X-Auth-Method': 'mtls' },
  }));
  assert.equal(nearMiss.error, undefined, `near-miss headers pass, got: ${nearMiss.error}`);
});

test('secret guard: auth keys refused on partial overrides too (not only full entries)', () => {
  const parsed = parseCustomProfiles([{
    id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'],
    headers: { 'Authorization': 'Bearer sk-sneaky' },
  }]);
  assert.ok(parsed.error && parsed.error.includes('不允许存储凭据值'), 'partial headers guard');
  const qp = parseCustomProfiles([{
    id: 'zgci-h3', partial: true, models: ['minimax-h3'], modalities: ['video'],
    queryParams: { 'x-api-key': 'sk-sneaky' },
  }]);
  assert.ok(qp.error && qp.error.includes('不允许存储凭据值'), 'partial queryParams guard');
});
