// 「清理产物」round: POST /synthmedia/api/cleanup, JobManager.clearArtifacts
// (scope, fences, dry run, records, spool purge), the client confirm panel and
// the apply() registration with the shared page token.
//
// NOTHING here deletes anything outside a per-test tmp directory: every job
// directory is created by this file, and no real provider call is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync, existsSync, readdirSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { once } from 'node:events';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATE = readFileSync(join(root, 'client', 'client.js'), 'utf8');
const BUILT = readFileSync(join(root, 'lib', 'client.js'), 'utf8');

const {
  createCleanupRoute, parseCleanupRequest, MAX_CLEANUP_BODY_BYTES, cleanupDebugLogPath,
} = await import('../lib/workbench.js');
const { JobManager, JOB_INDEX_DIR } = await import('../lib/jobs.js');
const { SynthError } = await import('../lib/errors.js');

const TOKEN = 'e'.repeat(32);
const SESSION = 'session-a0b5117f-6444-4f44-afe0-d82e88b04b29';
const OTHER_SESSION = 'session-ffffffff-0000-4000-8000-000000000000';
const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const ID_C = '33333333-3333-4333-8333-333333333333';
const ID_D = '44444444-4444-4444-8444-444444444444';
const ID_E = '55555555-5555-4555-8555-555555555555';
const ID_F = '66666666-6666-4666-8666-666666666666';

function tmp(prefix = 'synthmedia-cleanup-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Seed one finished job directory (record + one artifact file). */
function seedJob(base, id, extra = {}, files = { 'result.png': 4 }) {
  const dir = join(base, id);
  mkdirSync(dir, { recursive: true });
  const now = new Date().toISOString();
  const record = {
    id,
    backend: 'fake-image',
    model: 'm',
    modality: 'image',
    promptPreview: 'a boat',
    status: 'succeeded',
    progress: 100,
    createdAt: now,
    updatedAt: now,
    artifacts: [{ path: join(dir, 'result.png'), kind: 'image', mimeType: 'image/png', bytes: files['result.png'] ?? 0 }],
    owner: SESSION,
    ...extra,
  };
  writeFileSync(join(dir, 'job.json'), JSON.stringify(record, null, 2), 'utf8');
  for (const [name, size] of Object.entries(files)) writeFileSync(join(dir, name), Buffer.alloc(size, 0x61));
  return { dir, record };
}

function seedPointer(out, id, baseDir) {
  mkdirSync(join(out, JOB_INDEX_DIR), { recursive: true });
  writeFileSync(join(out, JOB_INDEX_DIR, `${id}.json`), JSON.stringify({ id, baseDir }), 'utf8');
}

function manager(out, backends = new Map()) {
  return new JobManager({ outputDir: out, defaultTimeoutMs: 5000, backends: {} }, backends);
}

function listing(dir) {
  try {
    return readdirSync(dir).sort();
  } catch {
    return null;
  }
}

async function serve(route) {
  const server = createServer((req, res) => { void route.handler(req, res); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// --- request validation (pure) --------------------------------------------------

test('parseCleanupRequest accepts the three scopes (job/session/all) and normalizes the flags', () => {
  const session = parseCleanupRequest({ scope: 'session', deleteRecords: true, dryRun: true });
  assert.equal(session.ok, true);
  assert.equal(session.request.scope, 'session');
  assert.equal(session.request.deleteRecords, true);
  assert.equal(session.request.dryRun, true);
  assert.equal(session.request.confirm, false);
  assert.equal('jobId' in session.request, false);

  const job = parseCleanupRequest({ scope: 'job', jobId: ID_A, confirm: true });
  assert.equal(job.ok, true);
  assert.equal(job.request.jobId, ID_A);
  assert.equal(job.request.confirm, true);

  const all = parseCleanupRequest({ scope: 'all', confirm: true });
  assert.equal(all.ok, true);
  assert.equal(all.request.scope, 'all');
  assert.equal(all.request.confirm, true);
  assert.equal(all.request.dryRun, false);
  assert.equal(all.request.deleteRecords, false);
  assert.equal('jobId' in all.request, false);
});

test('parseCleanupRequest rejects every malformed body with a structured code', () => {
  const cases = [
    [null, 'E_BODY'],
    [[], 'E_BODY'],
    [{ scope: 'history' }, 'E_SCOPE'],
    [{ scope: 'everything' }, 'E_SCOPE'],
    [{}, 'E_SCOPE'],
    [{ scope: 'job' }, 'E_JOB_ID'],
    [{ scope: 'job', jobId: 'not-a-uuid' }, 'E_JOB_ID'],
    [{ scope: 'job', jobId: '../../etc/passwd' }, 'E_JOB_ID'],
    [{ scope: 'job', jobId: `${ID_A}/../x` }, 'E_JOB_ID'],
    [{ scope: 'session', dryRun: 'yes' }, 'E_BODY'],
    [{ scope: 'session', confirm: 1 }, 'E_BODY'],
    [{ scope: 'session', deleteRecords: null }, 'E_BODY'],
  ];
  for (const [body, code] of cases) {
    const parsed = parseCleanupRequest(body);
    assert.equal(parsed.ok, false, JSON.stringify(body));
    assert.equal(parsed.code, code, JSON.stringify(body));
  }
});

// --- HTTP route ----------------------------------------------------------------

test('cleanup route: token gate, session, method, body cap, validation and confirm', async () => {
  const calls = [];
  const logPath = cleanupDebugLogPath();
  assert.equal(logPath, join(root, 'cleanup-debug.log'), 'the debug log lives at the repo root');
  const logOffset = existsSync(logPath) ? statSync(logPath).size : 0;
  const route = createCleanupRoute({
    token: TOKEN,
    clear: async (request, session) => {
      calls.push({ request, session });
      return { dryRun: request.dryRun, jobs: [], skipped: [], totalFiles: 0, totalBytes: 0 };
    },
  });
  const { server, base } = await serve(route);
  const url = (token = TOKEN, session = SESSION) =>
    `${base}/synthmedia/api/cleanup?${token === null ? '' : `token=${token}&`}session=${session}`;
  const post = (body, target = url()) => fetch(target, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  try {
    const noToken = await post({ scope: 'session', dryRun: true }, url(null));
    assert.equal(noToken.status, 403);
    assert.equal((await noToken.json()).error.code, 'E_UNAUTHORIZED');

    const forged = await post({ scope: 'session', dryRun: true }, url('f'.repeat(32)));
    assert.equal(forged.status, 403, 'a same-length forged token is refused');

    const noSession = await post({ scope: 'session', dryRun: true }, `${base}/synthmedia/api/cleanup?token=${TOKEN}`);
    assert.equal(noSession.status, 400);
    assert.equal((await noSession.json()).error.code, 'E_SESSION');

    const wrongMethod = await fetch(url(), { method: 'GET' });
    assert.equal(wrongMethod.status, 405);

    const badJson = await post('{not json');
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error.code, 'E_JSON');

    const badScope = await post({ scope: 'everything', dryRun: true });
    assert.equal(badScope.status, 400);
    assert.equal((await badScope.json()).error.code, 'E_SCOPE');

    const badJob = await post({ scope: 'job', dryRun: true });
    assert.equal(badJob.status, 400);
    assert.equal((await badJob.json()).error.code, 'E_JOB_ID');

    // A REAL deletion without confirm is refused and never reaches the manager.
    const unconfirmed = await post({ scope: 'session' });
    assert.equal(unconfirmed.status, 400);
    assert.equal((await unconfirmed.json()).error.code, 'E_CONFIRM');
    assert.equal(calls.length, 0, 'nothing reached the JobManager');

    // Body cap: content-length AND the streaming cap.
    const oversized = await post({ scope: 'session', dryRun: true, pad: 'x'.repeat(MAX_CLEANUP_BODY_BYTES + 64) });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).error.code, 'E_BODY_TOO_LARGE');

    const { request: httpRequest } = await import('node:http');
    const chunked = await new Promise((resolve, reject) => {
      const req = httpRequest(`${base}/synthmedia/api/cleanup?token=${TOKEN}&session=${SESSION}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
      }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      const chunk = Buffer.alloc(32 * 1024, 0x61);
      let sent = 0;
      const push = () => {
        while (sent < MAX_CLEANUP_BODY_BYTES + 64 * 1024) {
          sent += chunk.length;
          if (!req.write(chunk)) { req.once('drain', push); return; }
        }
        req.end();
      };
      push();
    });
    assert.equal(chunked, 413, 'a chunked oversized body is refused while streaming');
    assert.equal(calls.length, 0);

    // Dry run: planned, nothing confirmed.
    const planned = await post({ scope: 'session', deleteRecords: true, dryRun: true });
    assert.equal(planned.status, 200);
    assert.equal((await planned.json()).dryRun, true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].session, SESSION, 'the calling session is the scope');
    assert.equal(calls[0].request.dryRun, true);
    assert.equal(calls[0].request.deleteRecords, true);

    // Real cleanup needs confirm AND carries the job id for scope 'job'.
    const real = await post({ scope: 'job', jobId: ID_A, confirm: true });
    assert.equal(real.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(calls[1].request.scope, 'job');
    assert.equal(calls[1].request.jobId, ID_A);
    assert.equal(calls[1].request.confirm, true);
    assert.equal(calls[1].request.dryRun, false);

    // Whole-history scope is whitelisted, still needs confirm, and reaches
    // the manager as scope 'all' with no jobId.
    const allUnconfirmed = await post({ scope: 'all' });
    assert.equal(allUnconfirmed.status, 400);
    assert.equal((await allUnconfirmed.json()).error.code, 'E_CONFIRM');
    assert.equal(calls.length, 2, 'an unconfirmed all-scope deletion never reaches the manager');

    const allPlan = await post({ scope: 'all', deleteRecords: true, dryRun: true });
    assert.equal(allPlan.status, 200);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].request.scope, 'all');
    assert.equal(calls[2].request.dryRun, true);
    assert.equal(calls[2].request.deleteRecords, true);
    assert.equal('jobId' in calls[2].request, false);
    assert.equal(calls[2].session, SESSION);

    const allReal = await post({ scope: 'all', deleteRecords: true, confirm: true });
    assert.equal(allReal.status, 200);
    assert.equal(calls.length, 4);
    assert.equal(calls[3].request.scope, 'all');
    assert.equal(calls[3].request.confirm, true);
    assert.equal(calls[3].request.dryRun, false);

    // The header carries the token too.
    const headerToken = await fetch(`${base}/synthmedia/api/cleanup?session=${SESSION}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-synthmedia-token': TOKEN },
      body: JSON.stringify({ scope: 'session', dryRun: true }),
    });
    assert.equal(headerToken.status, 200);

    // Every cleanup request is traced to cleanup-debug.log: routing facts,
    // counts, skipped reasons and error codes — never the token.
    const logged = readFileSync(logPath, 'utf8').slice(logOffset);
    assert.match(logged, /scope=all jobId=- /, 'scope=all is logged');
    assert.match(logged, /scope=all .*dryRun=true confirm=false deleteRecords=true/, 'the dry-run plan is logged');
    assert.match(logged, /scope=all .*dryRun=false confirm=true deleteRecords=true/, 'the confirmed deletion is logged');
    assert.match(logged, /error=E_CONFIRM/, 'the refused unconfirmed deletion is logged with its code');
    assert.match(logged, /error=E_UNAUTHORIZED/, 'token refusals are logged');
    assert.equal(logged.includes(TOKEN), false, 'the page token is never logged');
  } finally {
    server.close();
  }
});

test('cleanup route: a manager failure is sanitized and never leaks a key', async () => {
  const logPath = cleanupDebugLogPath();
  const logOffset = existsSync(logPath) ? statSync(logPath).size : 0;
  const route = createCleanupRoute({
    token: TOKEN,
    clear: async () => { throw new SynthError('E_OUTPUT_DIR', 'cannot clean; token sk-super-secret-value-123', 'router'); },
  });
  const { server, base } = await serve(route);
  try {
    const res = await fetch(`${base}/synthmedia/api/cleanup?token=${TOKEN}&session=${SESSION}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'session', confirm: true }),
    });
    const text = await res.text();
    assert.ok(!text.includes('sk-super-secret-value-123'), 'credential-shaped text is redacted');
    assert.match(text, /E_OUTPUT_DIR/);
    const logged = readFileSync(logPath, 'utf8').slice(logOffset);
    assert.match(logged, /scope=session .*dryRun=false confirm=true deleteRecords=false .*error=E_OUTPUT_DIR/);
    assert.equal(logged.includes('sk-super-secret-value-123'), false, 'the debug log never records the error message body');
  } finally {
    server.close();
  }
});

// --- JobManager.clearArtifacts -------------------------------------------------

test('clearArtifacts deletes artifacts, rewrites job.json and keeps the base + record', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-cleanup-custom-');
  try {
    const jobs = manager(out);
    const a = seedJob(out, ID_A, { remoteId: 'remote-a' });
    const b = seedJob(custom, ID_B, { outputDir: custom });
    seedPointer(out, ID_B, custom);

    const report = await jobs.clearArtifacts({ session: SESSION });
    assert.equal(report.dryRun, false);
    assert.deepEqual(report.jobs.map((j) => j.id).sort(), [ID_A, ID_B]);
    assert.equal(report.totalFiles, 2, 'one artifact per job');
    assert.equal(report.totalBytes, 8);
    assert.equal(report.skipped.length, 0);

    for (const dir of [a.dir, b.dir]) {
      assert.deepEqual(listing(dir), ['job.json'], 'only the record is left');
    }
    const recordA = JSON.parse(readFileSync(join(a.dir, 'job.json'), 'utf8'));
    assert.deepEqual(recordA.artifacts, [], 'the record no longer advertises artifacts');
    assert.equal(typeof recordA.artifactsClearedAt, 'string');
    assert.equal(recordA.status, 'succeeded', 'status survives');
    assert.equal(recordA.owner, SESSION, 'owner survives');
    assert.equal(recordA.remoteId, 'remote-a', 'other fields survive');
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_B}.json`)), true, 'the pointer is kept');
    assert.equal(existsSync(custom), true, 'the base directory itself is never deleted');
    assert.equal(existsSync(out), true);

    // A second run has nothing left to delete.
    const again = await jobs.clearArtifacts({ session: SESSION });
    assert.equal(again.totalFiles, 0);
    assert.equal(again.jobs.length, 2);
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
  }
});

test('clearArtifacts with deleteRecords removes the job directory and its index pointer', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-cleanup-custom-');
  try {
    const jobs = manager(out);
    const a = seedJob(out, ID_A);
    const b = seedJob(custom, ID_B, { outputDir: custom });
    seedPointer(out, ID_B, custom);

    const report = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true });
    assert.equal(report.jobs.length, 2);
    assert.ok(report.jobs.every((j) => j.recordsDeleted === true));
    assert.equal(report.totalFiles, 4, 'artifact + job.json per job');
    assert.equal(existsSync(a.dir), false, 'the emptied job directory is removed');
    assert.equal(existsSync(b.dir), false);
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_B}.json`)), false, 'the index pointer is removed');
    assert.equal(existsSync(custom), true, 'the base directory survives');
    assert.deepEqual(listing(custom), [], 'only the job directory was removed from the base');
    // The job is gone from the manager's own reads.
    assert.equal(await jobs.get(ID_A), undefined);
    assert.equal(await jobs.get(ID_B), undefined);
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
  }
});

test('clearArtifacts keeps a job directory that still holds a subdirectory (skipped, never followed)', async () => {
  const out = tmp();
  try {
    const jobs = manager(out);
    const { dir } = seedJob(out, ID_A);
    mkdirSync(join(dir, 'nested'));
    writeFileSync(join(dir, 'nested', 'keep.txt'), 'keep');

    const report = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true });
    assert.equal(report.totalFiles, 2, 'artifact + job.json');
    assert.ok(report.skipped.some((s) => s.id === ID_A && s.reason.startsWith('entry-not-a-regular-file')));
    assert.equal(existsSync(join(dir, 'nested', 'keep.txt')), true, 'a subdirectory is never descended into');
    assert.equal(existsSync(dir), true, 'a non-empty job directory is not removed');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('clearArtifacts never follows a symlink planted inside a job directory', async () => {
  const out = tmp();
  const outside = tmp('synthmedia-cleanup-outside-');
  try {
    const secret = join(outside, 'secret.txt');
    writeFileSync(secret, 'do not delete me');
    const jobs = manager(out);
    const { dir } = seedJob(out, ID_A);
    symlinkSync(secret, join(dir, 'escape.txt'));

    const report = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true });
    assert.equal(report.totalFiles, 2, 'the symlink is not counted');
    assert.ok(report.skipped.some((s) => s.id === ID_A && s.reason.includes('escape.txt')));
    assert.equal(existsSync(secret), true, 'the symlink target survives');
    assert.equal(readFileSync(secret, 'utf8'), 'do not delete me');
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('clearArtifacts refuses a job directory that is itself a symlink (fence)', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-cleanup-custom-');
  const outside = tmp('synthmedia-cleanup-outside-');
  try {
    const jobs = manager(out);
    // The real job lives OUTSIDE the recorded base; `<base>/<id>` is a symlink
    // pointing at it. A pointer + a matching record must not be enough.
    const real = seedJob(outside, ID_B, { outputDir: custom });
    symlinkSync(real.dir, join(custom, ID_B));
    seedPointer(out, ID_B, custom);

    const report = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true });
    assert.deepEqual(report.jobs, []);
    assert.deepEqual(report.skipped, [{ id: ID_B, reason: 'fence-refused' }]);
    assert.equal(existsSync(join(real.dir, 'result.png')), true, 'nothing behind the symlink was touched');
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_B}.json`)), true);
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('clearArtifacts refuses a pointer that disagrees with the record (tampered index)', async () => {
  const out = tmp();
  const pointerBase = tmp('synthmedia-cleanup-pointer-');
  const realBase = tmp('synthmedia-cleanup-real-');
  try {
    const jobs = manager(out);
    // The pointer points at pointerBase, but the record there names realBase as
    // its output directory: the RECORD is the authority, the pointer is not.
    const { dir } = seedJob(pointerBase, ID_B, { outputDir: realBase });
    seedPointer(out, ID_B, pointerBase);

    const report = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true });
    assert.deepEqual(report.jobs, []);
    assert.deepEqual(report.skipped, [{ id: ID_B, reason: 'index-base-mismatch' }]);
    assert.equal(existsSync(join(dir, 'result.png')), true);
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(pointerBase, { recursive: true, force: true });
    rmSync(realBase, { recursive: true, force: true });
  }
});

test('clearArtifacts reports a broken pointer only when the caller named that id', async () => {
  const out = tmp();
  try {
    const jobs = manager(out);
    mkdirSync(join(out, JOB_INDEX_DIR), { recursive: true });
    // A pointer whose target does not exist (unverifiable, unattributable).
    writeFileSync(join(out, JOB_INDEX_DIR, `${ID_C}.json`), JSON.stringify({ id: ID_C, baseDir: join(out, 'nowhere') }), 'utf8');

    const sessionScope = await jobs.clearArtifacts({ session: SESSION });
    assert.deepEqual(sessionScope.skipped, [], 'an unattributable pointer is never disclosed in session scope');

    const jobScope = await jobs.clearArtifacts({ session: SESSION, ids: [ID_C] });
    assert.deepEqual(jobScope.jobs, []);
    assert.deepEqual(jobScope.skipped, [{ id: ID_C, reason: 'index-unverified' }]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('clearArtifacts never touches another session and reports an unknown id as not-found', async () => {
  const out = tmp();
  try {
    const jobs = manager(out);
    const mine = seedJob(out, ID_A);
    const theirs = seedJob(out, ID_B, { owner: OTHER_SESSION });

    const report = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true });
    assert.deepEqual(report.jobs.map((j) => j.id), [ID_A]);
    assert.deepEqual(report.skipped, [], 'the other session\'s job is neither touched nor named');
    assert.equal(existsSync(join(theirs.dir, 'result.png')), true);
    assert.equal(existsSync(join(mine.dir, 'result.png')), false);

    const asked = await jobs.clearArtifacts({ session: SESSION, ids: [ID_B] });
    assert.deepEqual(asked.jobs, []);
    assert.deepEqual(asked.skipped, [{ id: ID_B, reason: 'not-found' }], 'existence is never confirmed');
    assert.equal(existsSync(join(theirs.dir, 'result.png')), true);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('clearArtifacts includes a job of a spawned agent (session tree) and skips a running one', async () => {
  const out = tmp();
  try {
    const jobs = manager(out);
    const child = seedJob(out, ID_A, { owner: 'child-agent', ancestors: [SESSION] });
    // A live job: create() resolves, poll() never settles.
    const backend = {
      id: 'never-settles',
      capabilities: () => ({
        modalities: ['image'], models: ['m'], online: true, protocolVerified: true,
        liveVerified: false, realSubmitAllowed: true,
      }),
      create: async () => ({ remoteId: 'remote-live' }),
      poll: () => new Promise(() => {}),
      fetch: async () => ({ bytes: Buffer.from('x'), mimeType: 'image/png' }),
    };
    const live = manager(out, new Map([[backend.id, backend]]));
    const started = await live.start({ backend: backend.id, model: 'm', modality: 'image', prompt: 'p' }, { owner: SESSION });

    const report = await live.clearArtifacts({ session: SESSION });
    assert.deepEqual(report.jobs.map((j) => j.id), [ID_A], 'the spawned agent\'s job is in the session tree');
    assert.ok(report.skipped.some((s) => s.id === started.id && s.reason === 'running'));
    assert.equal(existsSync(join(out, started.id, 'job.json')), true, 'a running job is never touched');
    assert.equal(existsSync(join(child.dir, 'result.png')), false);
    live.dispose();
    jobs.dispose();
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('clearArtifacts all scope clears every session\'s historical jobs (default + custom dirs), session scope stays own', async () => {
  const out = tmp();
  const customA = tmp('synthmedia-cleanup-custom-');
  const customB = tmp('synthmedia-cleanup-custom-');
  try {
    const jobs = manager(out);
    // A: this session, default root; B: another session, default root.
    const a = seedJob(out, ID_A);
    const b = seedJob(out, ID_B, { owner: OTHER_SESSION });
    // C: this session, custom root; D: another session, custom root.
    const c = seedJob(customB, ID_C, { outputDir: customB });
    seedPointer(out, ID_C, customB);
    const d = seedJob(customA, ID_D, { outputDir: customA, owner: OTHER_SESSION });
    seedPointer(out, ID_D, customA);

    // session scope: still only this session's own jobs, never the other one.
    const sessionPlan = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true, dryRun: true });
    assert.deepEqual(sessionPlan.jobs.map((j) => j.id).sort(), [ID_A, ID_C]);
    assert.equal(sessionPlan.skipped.length, 0);

    // job scope: still exactly the requested id.
    const jobPlan = await jobs.clearArtifacts({ session: SESSION, ids: [ID_A], deleteRecords: true, dryRun: true });
    assert.deepEqual(jobPlan.jobs.map((j) => j.id), [ID_A]);

    // all scope: every historical job, regardless of owner/session, custom dir
    // included via the verified .job-index pointers.
    const allPlan = await jobs.clearArtifacts({ all: true, deleteRecords: true, dryRun: true });
    assert.deepEqual(allPlan.jobs.map((j) => j.id).sort(), [ID_A, ID_B, ID_C, ID_D]);
    assert.ok(allPlan.jobs.every((j) => j.recordsDeleted === true));
    assert.equal(allPlan.totalFiles, 8, 'artifact + job.json for each of the 4 jobs');
    assert.equal(allPlan.totalBytes, allPlan.jobs.reduce((sum, j) => sum + j.bytes, 0));
    assert.ok(allPlan.totalBytes > 4 * 4, 'job.json bytes are counted too');
    assert.equal(existsSync(join(a.dir, 'result.png')), true, 'dry run never deletes');
    assert.equal(existsSync(join(b.dir, 'result.png')), true);

    const real = await jobs.clearArtifacts({ all: true, deleteRecords: true });
    assert.deepEqual(real.jobs.map((j) => j.id).sort(), [ID_A, ID_B, ID_C, ID_D]);
    assert.ok(real.jobs.every((j) => j.recordsDeleted === true));
    for (const dir of [a.dir, b.dir, c.dir, d.dir]) assert.equal(existsSync(dir), false, 'job dir removed');
    assert.equal(existsSync(customA), true, 'custom base directory survives');
    assert.equal(existsSync(customB), true, 'custom base directory survives');
    assert.equal(existsSync(out), true, 'default output root survives');
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_C}.json`)), false, 'index pointer removed');
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_D}.json`)), false, 'index pointer removed');
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(customA, { recursive: true, force: true });
    rmSync(customB, { recursive: true, force: true });
  }
});

test('clearArtifacts all scope: running skipped, bad pointers skipped, symlinks/subdirs skipped, base kept, spool purged, dry run writes nothing', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-cleanup-custom-');
  const outside = tmp('synthmedia-cleanup-outside-');
  try {
    const purged = [];
    const backend = {
      id: 'fake-image',
      capabilities: () => ({ modalities: ['image'], models: ['m'], online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true }),
      create: async () => ({ remoteId: 'r' }),
      poll: () => new Promise(() => {}),
      fetch: async () => ({ bytes: Buffer.from('x'), mimeType: 'image/png' }),
      purge: async (id) => { purged.push(id); },
    };
    const jobs = manager(out, new Map([[backend.id, backend]]));
    // A finished other-session job with a spool copy.
    const b = seedJob(out, ID_B, { owner: OTHER_SESSION, remoteId: 'sdcli-other' });
    // A finished custom-dir other-session job.
    const d = seedJob(custom, ID_D, { outputDir: custom, owner: OTHER_SESSION });
    seedPointer(out, ID_D, custom);
    // A job directory carrying a symlink (never followed) and a subdirectory.
    const c = seedJob(out, ID_C, { owner: OTHER_SESSION });
    const secret = join(outside, 'secret.txt');
    writeFileSync(secret, 'keep me');
    symlinkSync(secret, join(c.dir, 'escape.txt'));
    mkdirSync(join(c.dir, 'nested'));
    writeFileSync(join(c.dir, 'nested', 'keep.txt'), 'keep');
    // Bad/tampered pointers: malformed JSON, unverifiable target, non-UUID name.
    mkdirSync(join(out, JOB_INDEX_DIR), { recursive: true });
    writeFileSync(join(out, JOB_INDEX_DIR, `${ID_E}.json`), '{not json', 'utf8');
    writeFileSync(join(out, JOB_INDEX_DIR, `${ID_F}.json`), JSON.stringify({ id: ID_F, baseDir: join(out, 'nowhere') }), 'utf8');
    writeFileSync(join(out, JOB_INDEX_DIR, 'not-a-uuid.json'), JSON.stringify({ id: 'not-a-uuid', baseDir: out }), 'utf8');
    // A live job owned by another session.
    const live = await jobs.start({ backend: 'fake-image', model: 'm', modality: 'image', prompt: 'p' }, { owner: OTHER_SESSION });
    const liveDir = join(out, live.id);

    const beforeB = readFileSync(join(b.dir, 'job.json'), 'utf8');
    const plan = await jobs.clearArtifacts({ all: true, deleteRecords: true, dryRun: true });
    assert.equal(plan.dryRun, true);
    assert.deepEqual(plan.jobs.map((j) => j.id).sort(), [ID_B, ID_C, ID_D]);
    assert.ok(plan.skipped.some((s) => s.id === live.id && s.reason === 'running'));
    assert.ok(plan.skipped.some((s) => s.id === ID_E && s.reason === 'index-invalid'));
    assert.ok(plan.skipped.some((s) => s.id === ID_F && s.reason === 'index-unverified'));
    assert.ok(plan.skipped.some((s) => s.id === 'not-a-uuid' && s.reason === 'index-bad-id'));
    assert.ok(plan.skipped.some((s) => s.id === ID_C && s.reason.startsWith('entry-not-a-regular-file') && s.reason.includes('escape.txt')));
    assert.ok(plan.skipped.some((s) => s.id === ID_C && s.reason.includes('nested')));
    assert.deepEqual(purged, [], 'a dry run never purges a spool');
    assert.equal(existsSync(join(b.dir, 'result.png')), true, 'dry run deletes nothing');
    assert.equal(readFileSync(join(b.dir, 'job.json'), 'utf8'), beforeB, 'dry run rewrites nothing');
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_D}.json`)), true);

    const real = await jobs.clearArtifacts({ all: true, deleteRecords: true });
    assert.deepEqual(real.jobs.map((j) => j.id).sort(), [ID_B, ID_C, ID_D]);
    assert.equal(existsSync(join(b.dir, 'result.png')), false);
    assert.deepEqual(purged, ['sdcli-other'], 'the spool of another session\'s job is purged in all scope');
    assert.equal(existsSync(join(d.dir, 'job.json')), false);
    assert.equal(existsSync(custom), true, 'the custom base directory is never deleted');
    assert.equal(existsSync(join(c.dir, 'escape.txt')), true, 'the symlink itself is not deleted');
    assert.equal(readFileSync(secret, 'utf8'), 'keep me', 'the symlink target is never followed');
    assert.equal(existsSync(join(c.dir, 'nested', 'keep.txt')), true, 'a subdirectory is never descended into');
    assert.equal(existsSync(join(c.dir, 'job.json')), false, 'job.json removed even when entries are skipped; dir stays non-empty');
    assert.equal(existsSync(liveDir), true, 'a running job is never touched');
    assert.equal(existsSync(join(liveDir, 'job.json')), true);
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_E}.json`)), true, 'a broken pointer is not deleted');
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_F}.json`)), true);
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, 'not-a-uuid.json')), true);
    assert.equal(existsSync(out), true);
    jobs.dispose();
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('clearArtifacts asks the backend to purge its spool and survives a purge failure', async () => {
  const out = tmp();
  try {
    const purged = [];
    const ok = {
      id: 'fake-image',
      capabilities: () => ({ modalities: ['image'], models: ['m'], online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true }),
      create: async () => ({ remoteId: 'r' }),
      poll: async () => ({ status: 'succeeded', progress: 100 }),
      fetch: async () => ({ bytes: Buffer.from('x'), mimeType: 'image/png' }),
      purge: async (remoteId) => { purged.push(remoteId); },
    };
    const failing = {
      ...ok,
      id: 'fake-broken',
      purge: async () => { throw new Error('spool is gone'); },
    };
    const jobs = manager(out, new Map([[ok.id, ok], [failing.id, failing]]));
    seedJob(out, ID_A, { remoteId: 'sdcli-aaaa' });
    seedJob(out, ID_B, { backend: 'fake-broken', remoteId: 'sdcli-bbbb' });
    seedJob(out, ID_C, { remoteId: undefined });

    const report = await jobs.clearArtifacts({ session: SESSION });
    assert.deepEqual(purged, ['sdcli-aaaa'], 'only a job with a remoteId and a purging backend is purged');
    assert.equal(report.jobs.length, 3, 'a purge failure never fails the cleanup');
    assert.ok(report.skipped.some((s) => s.id === ID_B && s.reason === 'spool-purge-failed'));
    assert.equal(existsSync(join(out, ID_A, 'result.png')), false);
    assert.equal(existsSync(join(out, ID_B, 'result.png')), false);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('clearArtifacts dry run writes nothing at all', async () => {
  const out = tmp();
  const custom = tmp('synthmedia-cleanup-custom-');
  try {
    const purged = [];
    const backend = {
      id: 'fake-image',
      capabilities: () => ({ modalities: ['image'], models: ['m'], online: true, protocolVerified: true, liveVerified: false, realSubmitAllowed: true }),
      create: async () => ({ remoteId: 'r' }),
      poll: async () => ({ status: 'succeeded', progress: 100 }),
      fetch: async () => ({ bytes: Buffer.from('x'), mimeType: 'image/png' }),
      purge: async (id) => { purged.push(id); },
    };
    const jobs = manager(out, new Map([[backend.id, backend]]));
    const a = seedJob(out, ID_A, { remoteId: 'sdcli-aaaa' });
    const b = seedJob(custom, ID_B, { outputDir: custom });
    seedPointer(out, ID_B, custom);
    const before = readFileSync(join(a.dir, 'job.json'), 'utf8');
    const beforeB = readFileSync(join(b.dir, 'job.json'), 'utf8');

    const report = await jobs.clearArtifacts({ session: SESSION, deleteRecords: true, dryRun: true });
    assert.equal(report.dryRun, true);
    assert.equal(report.jobs.length, 2);
    assert.equal(report.totalFiles, 4);
    assert.ok(report.jobs.every((j) => j.recordsDeleted === true));
    assert.deepEqual(report.skipped, []);
    assert.deepEqual(purged, [], 'a dry run never purges a spool');

    assert.equal(existsSync(join(a.dir, 'result.png')), true);
    assert.equal(existsSync(join(b.dir, 'result.png')), true);
    assert.equal(readFileSync(join(a.dir, 'job.json'), 'utf8'), before, 'job.json is untouched');
    assert.equal(readFileSync(join(b.dir, 'job.json'), 'utf8'), beforeB);
    assert.equal(existsSync(join(out, JOB_INDEX_DIR, `${ID_B}.json`)), true);
    assert.equal(report.jobs[0].dir.endsWith(ID_A) || report.jobs[1].dir.endsWith(ID_B), true, 'the caller\'s own directory is reported');
  } finally {
    rmSync(out, { recursive: true, force: true });
    rmSync(custom, { recursive: true, force: true });
  }
});

test('clearArtifacts refuses a traversal id and a non-UUID directory name', async () => {
  const out = tmp();
  try {
    const jobs = manager(out);
    seedJob(out, ID_A);
    // A stray directory in the output root that is not a job of this plugin.
    mkdirSync(join(out, 'not-a-job'));
    writeFileSync(join(out, 'not-a-job', 'keep.txt'), 'keep');

    const report = await jobs.clearArtifacts({ session: SESSION, ids: ['../../etc', '..', 'not-a-job'] });
    assert.deepEqual(report.jobs, []);
    assert.deepEqual(report.skipped.map((s) => s.reason), ['not-found', 'not-found', 'not-found']);
    assert.equal(existsSync(join(out, 'not-a-job', 'keep.txt')), true);
    assert.equal(existsSync(join(out, ID_A, 'result.png')), true, 'a scoped cleanup never widens');

    const sessionScope = await jobs.clearArtifacts({ session: SESSION, dryRun: true });
    assert.deepEqual(sessionScope.jobs.map((j) => j.id), [ID_A], 'a stray directory is not a job');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// --- sd-cli spool purge --------------------------------------------------------

test('sd-cli backends purge their spool directory (fenced) and ignore an unknown id', async () => {
  const { createSdCliImageBackend } = await import('../lib/backends/sd-cli-image.js');
  const { createSdCliVideoBackend } = await import('../lib/backends/sd-cli-video.js');
  const spool = tmp('synthmedia-cleanup-spool-');
  const outside = tmp('synthmedia-cleanup-outside-');
  try {
    const cfg = { id: 'sd', sdcli: { diffusionModel: '/nonexistent/model.gguf', spoolDir: spool } };
    const backends = [
      createSdCliImageBackend({ ...cfg, modalities: ['image'], model: 'm', models: ['m'] }),
      createSdCliVideoBackend({ ...cfg, modalities: ['video'], model: 'm', models: ['m'] }),
    ];
    for (const backend of backends) {
      const remoteId = `sdcli-${ID_A}`;
      const dir = join(spool, remoteId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'output.png'), Buffer.alloc(8));
      writeFileSync(join(dir, 'sd-cli.log'), 'prompt: a boat');
      writeFileSync(join(dir, 'state.json'), '{}');

      await backend.purge(remoteId);
      assert.equal(existsSync(dir), false, `${backend.id} purged the spool run`);
      await backend.purge(remoteId); // idempotent: an already-purged run is a no-op

      await assert.rejects(() => backend.purge('../escape'), /unrecognized sd-cli run id/);
      await assert.rejects(() => backend.purge('sdcli-nope'), /unrecognized sd-cli run id/);

      // A spool entry that is a symlink is refused, never followed.
      const target = join(outside, 'real');
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, 'output.png'), 'x');
      symlinkSync(target, join(spool, `sdcli-${ID_B}`));
      await assert.rejects(() => backend.purge(`sdcli-${ID_B}`), /fence refused/);
      assert.equal(existsSync(join(target, 'output.png')), true);
      rmSync(join(spool, `sdcli-${ID_B}`));
    }
  } finally {
    rmSync(spool, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

// --- apply(): the route is really registered with the shared token --------------

test('apply(): the cleanup route is registered with the same page token', async () => {
  const { apply } = await import('../lib/index.js');
  const out = tmp('synthmedia-cleanup-apply-');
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
    apply(ctx, { outputDir: out, backends: {} });
    const cleanup = routes.find((r) => r.path === '/synthmedia/api/cleanup');
    assert.ok(cleanup, 'the cleanup route is registered');
    assert.equal(cleanup.kind, 'exact');

    const table = [];
    for (const listener of injectListeners) if (listener.name === 'webserver/index-inject') listener.fn(table);
    const token = String(table.find((row) => row && row.name === '__SYNTHMEDIA_JOBS_TOKEN__').value);

    // A job owned by another session is invisible to this one through the route.
    const { dir } = seedJob(out, ID_B, { owner: OTHER_SESSION });
    const { server, base } = await serve(cleanup);
    try {
      const res = await fetch(`${base}/synthmedia/api/cleanup?token=${token}&session=${SESSION}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'session', dryRun: true }),
      });
      assert.equal(res.status, 200);
      const plan = await res.json();
      assert.equal(plan.dryRun, true);
      assert.deepEqual(plan.jobs, []);
      assert.equal(existsSync(join(dir, 'result.png')), true);

      const denied = await fetch(`${base}/synthmedia/api/cleanup?session=${SESSION}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'session', confirm: true }),
      });
      assert.equal(denied.status, 403, 'the route needs the injected page token');

      // scope:'all' is wired to clearArtifacts({ all:true }): the other
      // session's job IS included, and a real deletion needs confirm:true.
      const allPlan = await fetch(`${base}/synthmedia/api/cleanup?token=${token}&session=${SESSION}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'all', deleteRecords: true, dryRun: true }),
      });
      assert.equal(allPlan.status, 200);
      const allPlanJson = await allPlan.json();
      assert.deepEqual(allPlanJson.jobs.map((j) => j.id), [ID_B], 'all scope includes the other session\'s job');
      assert.equal(existsSync(join(dir, 'result.png')), true, 'the dry run deletes nothing');

      const allUnconfirmed = await fetch(`${base}/synthmedia/api/cleanup?token=${token}&session=${SESSION}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'all', deleteRecords: true }),
      });
      assert.equal(allUnconfirmed.status, 400);
      assert.equal((await allUnconfirmed.json()).error.code, 'E_CONFIRM');
      assert.equal(existsSync(join(dir, 'result.png')), true);

      const allReal = await fetch(`${base}/synthmedia/api/cleanup?token=${token}&session=${SESSION}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'all', deleteRecords: true, confirm: true }),
      });
      assert.equal(allReal.status, 200);
      const allRealJson = await allReal.json();
      assert.deepEqual(allRealJson.jobs.map((j) => j.id), [ID_B]);
      assert.equal(allRealJson.jobs[0].recordsDeleted, true);
      assert.equal(existsSync(join(dir, 'result.png')), false, 'all scope really deleted the other session\'s artifact');
      assert.equal(existsSync(dir), false, 'the job directory is removed too');
    } finally {
      server.close();
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

// --- client template ------------------------------------------------------------

test('client template: cleanup button, confirm panel, scope switch and bilingual keys', () => {
  const zhBlock = TEMPLATE.slice(0, TEMPLATE.indexOf('const en ='));
  const enBlock = TEMPLATE.slice(TEMPLATE.indexOf('const en ='));
  for (const key of [
    'wb.cleanup', 'wb.cleanupTitle', 'wb.cleanupPlan', 'wb.cleanupScope', 'wb.cleanupScopeAll',
    'wb.cleanupScopeJob', 'wb.cleanupScopeSession', 'wb.cleanupIrreversible',
    'wb.cleanupDeleteRecords', 'wb.cleanupConfirm', 'wb.cleanupCancel',
    'wb.cleanupError', 'wb.cleanupDone', 'wb.cleanupDoneRecords', 'wb.cleanupPlanRecords',
    'wb.cleanupPlanKeepRecords', 'wb.cleanupSkipped', 'wb.cleanupNone', 'wb.cleanupRouteUnavailable',
  ]) {
    assert.ok(zhBlock.includes(`'${key}':`), `${key} zh`);
    assert.ok(enBlock.includes(`'${key}':`), `${key} en`);
  }
  // The workbench clears history by default; the checkbox is an opt-out.
  assert.match(TEMPLATE, /const \[cleanupDeleteRecords, setCleanupDeleteRecords\] = react\.useState\(true\)/);
  // The default cleanup scope is the whole history (including other sessions).
  assert.match(TEMPLATE, /const \[cleanupScope, setCleanupScope\] = react\.useState\('all'\)/);
  assert.match(TEMPLATE, /'data-action': 'synthmedia-wb-cleanup-scope-all'/);
  assert.match(TEMPLATE, /'wb\.cleanupIrreversible'/);
  assert.match(TEMPLATE, /t\('wb\.cleanupConfirm', \{ n: String\(planJobs\) \}\)/);
  assert.match(TEMPLATE, /checked: !cleanupDeleteRecords/);
  assert.match(TEMPLATE, /'\/synthmedia\/api\/cleanup\?token=' \+ encodeURIComponent\(jobsToken\)/);
  assert.match(TEMPLATE, /'data-action': 'synthmedia-wb-cleanup'/);
  assert.match(TEMPLATE, /'data-panel': 'synthmedia-wb-cleanup-panel'/);
  assert.match(TEMPLATE, /'data-action': 'synthmedia-wb-cleanup-scope-job'/);
  assert.match(TEMPLATE, /'data-action': 'synthmedia-wb-cleanup-scope-session'/);
  assert.match(TEMPLATE, /'data-field': 'synthmedia-wb-cleanup-records'/);
  assert.match(TEMPLATE, /'data-action': 'synthmedia-wb-cleanup-confirm'/);
  assert.match(TEMPLATE, /'data-action': 'synthmedia-wb-cleanup-cancel'/);
  // The plan is always a dry run and the real cleanup always confirms.
  assert.match(TEMPLATE, /dryRun: true/);
  assert.match(TEMPLATE, /confirm: true/);
  // The draft still stores text parameters only.
  assert.match(TEMPLATE, /writeWorkbenchDraft\(\{ modality, backend: backendId, model: modelId, prompt, negativePrompt, size, duration, seed, outputDir, jobId, recent \}\)/);
});

// --- client activation + rendered cleanup flow ---------------------------------

function walk(node, visit) {
  if (node === null || node === undefined || node === true || node === false) return;
  if (typeof node === 'string' || typeof node === 'number') { visit(node); return; }
  if (Array.isArray(node)) { for (const c of node) walk(c, visit); return; }
  if (typeof node === 'object' && node.props !== undefined) {
    visit(node);
    walk(node.props.children, visit);
  }
}
function findByType(tree, type, pred = () => true) {
  const hits = [];
  walk(tree, (n) => { if (n && typeof n === 'object' && n.type === type && pred(n)) hits.push(n); });
  return hits;
}
function textOf(node) {
  const out = [];
  walk(node, (n) => { if (typeof n === 'string' || typeof n === 'number') out.push(String(n)); });
  return out.join('');
}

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

const fmtT = (key, params) => (params === undefined
  ? key
  : key + '(' + Object.entries(params).map(([k, v]) => k + '=' + v).join(',') + ')');

test('client activation: the workbench receives the cleanup endpoint', () => {
  const { views } = activate('a'.repeat(32));
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const injected = wb.def.inject('sess-42');
  assert.equal(injected.cleanupEndpoint, '/synthmedia/api/cleanup?token=' + 'a'.repeat(32));
});

test('rendered workbench: cleanup button → dry-run plan → scope/records → confirmed cleanup', async () => {
  const { views, runtime } = activate('b'.repeat(32));
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const calls = [];
  const INVENTORY = {
    modalities: ['image', 'video'],
    backends: [{
      id: 'bza-seedream', modalities: ['image'],
      models: [{ id: 'doubao-seedream-5.0-pro', modality: 'image' }],
      online: true, protocolVerified: true, liveVerified: true, realSubmitAllowed: true,
    }],
    defaults: { image: { backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro' } },
    limits: {},
    artifactBase: 'http://127.0.0.1:3080/synthmedia/api/artifact',
  };
  const JOB = {
    id: ID_A, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image',
    status: 'succeeded', progress: 100, createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    artifacts: [{ path: '/out/' + ID_A + '/result.jpg', kind: 'image', bytes: 2048 }],
  };
  const plan = (scope, deleteRecords) => ({
    dryRun: true,
    jobs: [{ id: ID_A, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', status: 'succeeded', dir: '/out/' + ID_A, files: deleteRecords ? 2 : 1, bytes: 4096, ...(deleteRecords ? { recordsDeleted: true } : {}) }],
    skipped: [],
    totalFiles: deleteRecords ? 2 : 1,
    totalBytes: 4096,
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target.includes('/synthmedia/api/workbench')) return { ok: true, status: 200, json: async () => INVENTORY };
    if (target.includes('/synthmedia/api/cleanup')) {
      const body = JSON.parse(init.body);
      if (body.dryRun) return { ok: true, status: 200, json: async () => plan(body.scope, body.deleteRecords) };
      return {
        ok: true, status: 200,
        json: async () => ({
          dryRun: false,
          jobs: [{ id: ID_A, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', status: 'succeeded', dir: '/out/' + ID_A, files: 2, bytes: 4096, recordsDeleted: true }],
          skipped: [{ id: ID_B, reason: 'running' }],
          totalFiles: 2,
          totalBytes: 4096,
        }),
      };
    }
    if (target.includes('/synthmedia/api/jobs')) {
      return { ok: true, status: 200, json: async () => ({ jobs: [JOB], downloadBase: 'http://127.0.0.1:3080/synthmedia/api/artifact' }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let cleanups = [];
  const render = () => {
    runtime.reuse();
    const tree = wb.component({ ...wb.def.inject('sess-9'), t: fmtT });
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    cleanups = [];
    for (const effect of runtime.drain()) {
      const dispose = effect();
      if (typeof dispose === 'function') cleanups.push(dispose);
    }
    return tree;
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const byAction = (tree, action) => findByType(tree, 'button', (b) => b.props['data-action'] === action)[0];
  try {
    let tree = render();
    await flush();
    tree = render();
    await flush();
    tree = render();

    // No current job yet: the button is there, the panel is not.
    const button = byAction(tree, 'synthmedia-wb-cleanup');
    assert.ok(button, 'the cleanup button renders');
    assert.equal(findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel').length, 0);

    button.props.onClick();
    await flush();
    tree = render();
    const panel = findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel')[0];
    assert.ok(panel, 'the confirm panel opens after the dry run');
    const dryRun = calls.find((c) => c.url.includes('/synthmedia/api/cleanup'));
    assert.deepEqual(JSON.parse(dryRun.init.body), { scope: 'all', deleteRecords: true, dryRun: true });
    assert.ok(dryRun.url.includes('session=sess-9'));
    assert.match(textOf(panel), /wb\.cleanupPlan\(jobs=1,files=2,size=4\.0 KB\)/);
    assert.match(textOf(panel), /wb\.cleanupPlanRecords\(n=1\)/, 'the plan names how many records go');
    assert.match(textOf(panel), /wb\.cleanupIrreversible/, 'the panel warns that cleanup cannot be undone');
    assert.match(textOf(panel), /wb\.cleanupConfirm\(n=1\)/, 'the confirm button names the job count');
    assert.equal(byAction(tree, 'synthmedia-wb-cleanup-scope-job').props.disabled, true, 'no current job ⇒ scope "job" is disabled');

    // Three scopes: switching to「本会话」re-plans with scope "session", and
    // switching back to「全部历史」re-plans with scope "all".
    byAction(tree, 'synthmedia-wb-cleanup-scope-session').props.onClick();
    await flush();
    tree = render();
    assert.deepEqual(
      JSON.parse(calls.filter((c) => c.url.includes('/synthmedia/api/cleanup')).pop().init.body),
      { scope: 'session', deleteRecords: true, dryRun: true },
    );
    byAction(tree, 'synthmedia-wb-cleanup-scope-all').props.onClick();
    await flush();
    tree = render();
    assert.deepEqual(
      JSON.parse(calls.filter((c) => c.url.includes('/synthmedia/api/cleanup')).pop().init.body),
      { scope: 'all', deleteRecords: true, dryRun: true },
    );

    // The checkbox is an OPT-OUT: checking「保留任务记录」re-plans with
    // deleteRecords:false (artifact files only).
    const checkbox = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-cleanup-records')[0];
    assert.ok(checkbox);
    assert.equal(checkbox.props.checked, false, 'records are deleted by default, so the keep-records box is unchecked');
    checkbox.props.onChange({ target: { checked: true } });
    await flush();
    tree = render();
    const replan = calls.filter((c) => c.url.includes('/synthmedia/api/cleanup')).pop();
    assert.deepEqual(JSON.parse(replan.init.body), { scope: 'all', deleteRecords: false, dryRun: true });
    assert.match(textOf(tree), /files=1/);
    assert.match(textOf(tree), /wb\.cleanupPlanKeepRecords/);
    assert.equal(textOf(tree).includes('wb.cleanupPlanRecords'), false, 'keeping records ⇒ no record-deletion line');

    // Cancel closes the panel without any deletion.
    byAction(tree, 'synthmedia-wb-cleanup-cancel').props.onClick();
    tree = render();
    assert.equal(findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel').length, 0);
    assert.equal(calls.filter((c) => c.url.includes('/synthmedia/api/cleanup')).length, 4, 'cancel never confirms');

    // Reopen (still no selected job): uncheck the opt-out to clear history again.
    tree = render();
    await flush();
    byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
    await flush();
    tree = render();
    assert.equal(byAction(tree, 'synthmedia-wb-cleanup-scope-job').props.disabled, true, 'still no selected job');
    const keepBox = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-cleanup-records')[0];
    assert.equal(keepBox.props.checked, true, 'the opt-out choice survives reopening the panel');
    keepBox.props.onChange({ target: { checked: false } });
    await flush();
    tree = render();
    assert.deepEqual(
      JSON.parse(calls.filter((c) => c.url.includes('/synthmedia/api/cleanup')).pop().init.body),
      { scope: 'all', deleteRecords: true, dryRun: true },
    );
    assert.match(textOf(tree), /wb\.cleanupPlanRecords\(n=1\)/);

    // Confirm: a real cleanup with confirm:true and the default deleteRecords:true.
    byAction(tree, 'synthmedia-wb-cleanup-confirm').props.onClick();
    await flush();
    tree = render();
    const real = calls.filter((c) => c.url.includes('/synthmedia/api/cleanup')).pop();
    const realBody = JSON.parse(real.init.body);
    assert.equal(realBody.confirm, true);
    assert.equal(realBody.dryRun, undefined);
    assert.equal(realBody.scope, 'all');
    assert.equal(realBody.deleteRecords, true, 'the default cleanup clears history');
    assert.match(textOf(tree), /wb\.cleanupDone\(files=2,size=4\.0 KB\)/);
    assert.match(textOf(tree), /wb\.cleanupDoneRecords\(records=1\)/, 'the result names the deleted records');
    assert.match(textOf(tree), /wb\.cleanupSkipped\(n=1,reasons=22222222:running\)/);
    assert.equal(findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel').length, 0, 'the panel closes');
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
  }
});

test('rendered workbench: a selected job cleans up with scope "job" (dry run → confirm → refreshed artifacts) and a deleted record clears the panel', async () => {
  // A selected job id comes from the text-only localStorage draft.
  const previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map([['dsh-synthmedia:workbench-draft', JSON.stringify({ jobId: ID_A, recent: [ID_A, ID_B] })]]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
      setItem: (k, v) => { store.set(String(k), String(v)); },
      removeItem: (k) => { store.delete(String(k)); },
    },
  });
  const previousFetch = globalThis.fetch;
  let cleanups = [];
  try {
    const { views, runtime } = activate('d'.repeat(32));
    const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
    const calls = [];
    const INVENTORY = {
      modalities: ['image'],
      backends: [{
        id: 'bza-seedream', modalities: ['image'],
        models: [{ id: 'doubao-seedream-5.0-pro', modality: 'image' }],
        online: true, protocolVerified: true, liveVerified: true, realSubmitAllowed: true,
      }],
      defaults: { image: { backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro' } },
      limits: {},
      artifactBase: 'http://127.0.0.1:3080/synthmedia/api/artifact',
    };
    const jobAnswer = (artifacts) => ({
      jobs: [{
        id: ID_A, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', modality: 'image',
        status: 'succeeded', progress: 100,
        createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
        artifacts,
      }],
      downloadBase: 'http://127.0.0.1:3080/synthmedia/api/artifact',
    });
    const ARTIFACT = { path: '/out/' + ID_A + '/result.jpg', kind: 'image', bytes: 2048 };
    // The job list answers with one artifact first; after a records-kept
    // cleanup the same job answers with an empty artifact list.
    let artifacts = [ARTIFACT];
    let cleanupAnswer = null;
    globalThis.fetch = async (url, init) => {
      const target = String(url);
      calls.push({ url: target, init });
      if (target.includes('/synthmedia/api/workbench')) return { ok: true, status: 200, json: async () => INVENTORY };
      if (target.includes('/synthmedia/api/cleanup')) {
        const body = JSON.parse(init.body);
        if (body.dryRun) {
          return {
            ok: true, status: 200,
            json: async () => ({
              dryRun: true,
              jobs: [{ id: ID_A, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', status: 'succeeded', dir: '/out/' + ID_A, files: body.deleteRecords ? 2 : 1, bytes: 4096 }],
              skipped: [], totalFiles: body.deleteRecords ? 2 : 1, totalBytes: 4096,
            }),
          };
        }
        return cleanupAnswer;
      }
      if (target.includes('/synthmedia/api/jobs')) return { ok: true, status: 200, json: async () => jobAnswer(artifacts) };
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const render = () => {
      runtime.reuse();
      const tree = wb.component({ ...wb.def.inject('sess-9'), t: fmtT });
      for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
      cleanups = [];
      for (const effect of runtime.drain()) {
        const dispose = effect();
        if (typeof dispose === 'function') cleanups.push(dispose);
      }
      return tree;
    };
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const byAction = (tree, action) => findByType(tree, 'button', (b) => b.props['data-action'] === action)[0];
    const byKey = (tree, key) => {
      const hits = [];
      walk(tree, (n) => { if (n && typeof n === 'object' && n.key === key) hits.push(n); });
      return hits;
    };
    const cleanupCalls = () => calls.filter((c) => c.url.includes('/synthmedia/api/cleanup'));
    const jobsCalls = () => calls.filter((c) => c.url.includes('/synthmedia/api/jobs'));

    let tree = render();
    await flush();
    tree = render();
    await flush();
    tree = render();

    // The draft selected a job: the panel shows it with its artifact preview.
    assert.equal(byKey(tree, 'wb:job').length, 1, 'the selected job panel renders');
    assert.equal(byKey(tree, 'wb:img:0').length, 1, 'the artifact preview renders before the cleanup');
    assert.equal(byKey(tree, 'wb:download:0').length, 1, 'the artifact download link renders before the cleanup');

    // 1) Opening the panel plans the default「全部历史（含其它会话）」scope
    //    with deleteRecords:true; switching to「当前任务」carries the job id.
    byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
    await flush();
    tree = render();
    const sessionPlan = cleanupCalls().pop();
    assert.deepEqual(JSON.parse(sessionPlan.init.body), { scope: 'all', deleteRecords: true, dryRun: true },
      'scope defaults to all history (including other sessions) and records are deleted by default');
    const scopeJob = byAction(tree, 'synthmedia-wb-cleanup-scope-job');
    assert.notEqual(scopeJob.props.disabled, true, 'a selected job enables scope "job"');
    scopeJob.props.onClick();
    await flush();
    tree = render();
    const jobPlan = cleanupCalls().pop();
    assert.deepEqual(JSON.parse(jobPlan.init.body), { scope: 'job', jobId: ID_A, deleteRecords: true, dryRun: true });
    assert.ok(jobPlan.url.includes('session=sess-9'));
    assert.match(textOf(tree), /wb\.cleanupPlan\(jobs=1,files=2,size=4\.0 KB\)/);
    assert.match(textOf(tree), /wb\.cleanupPlanRecords\(n=1\)/);

    // 2) Opt out of record deletion: checking「保留任务记录」re-plans with
    //    deleteRecords:false (artifact files only, records kept).
    const keepBox = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-cleanup-records')[0];
    assert.equal(keepBox.props.checked, false);
    keepBox.props.onChange({ target: { checked: true } });
    await flush();
    tree = render();
    const keepPlan = cleanupCalls().pop();
    assert.deepEqual(JSON.parse(keepPlan.init.body), { scope: 'job', jobId: ID_A, deleteRecords: false, dryRun: true });
    assert.match(textOf(tree), /files=1/);
    assert.match(textOf(tree), /wb\.cleanupPlanKeepRecords/);

    // 3) Confirm sends scope 'job' + jobId + confirm: true, deleteRecords:false
    //    and no dryRun.
    cleanupAnswer = {
      ok: true, status: 200,
      json: async () => ({
        dryRun: false,
        jobs: [{ id: ID_A, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', status: 'succeeded', dir: '/out/' + ID_A, files: 1, bytes: 4096 }],
        skipped: [], totalFiles: 1, totalBytes: 4096,
      }),
    };
    const jobsBefore = jobsCalls().length;
    artifacts = [];
    byAction(tree, 'synthmedia-wb-cleanup-confirm').props.onClick();
    await flush();
    tree = render();
    const confirmed = cleanupCalls().pop();
    const confirmedBody = JSON.parse(confirmed.init.body);
    assert.equal(confirmedBody.scope, 'job');
    assert.equal(confirmedBody.jobId, ID_A);
    assert.equal(confirmedBody.confirm, true);
    assert.equal(confirmedBody.deleteRecords, false);
    assert.equal('dryRun' in confirmedBody, false, 'a real cleanup never carries dryRun');
    assert.match(textOf(tree), /wb\.cleanupDone\(files=1,size=4\.0 KB\)/);
    assert.equal(textOf(tree).includes('wb.cleanupDoneRecords'), false, 'no record was deleted');

    // 4) Records kept ⇒ the job list is re-requested and artifacts: [] removes
    //    the preview / download nodes while the job panel stays.
    assert.ok(jobsCalls().length > jobsBefore, 'the job list is re-requested after the cleanup');
    assert.equal(byKey(tree, 'wb:job').length, 1, 'the record is kept, so the job panel stays');
    assert.equal(byKey(tree, 'wb:img:0').length, 0, 'the artifact preview is gone');
    assert.equal(byKey(tree, 'wb:download:0').length, 0, 'the artifact download link is gone');
    assert.equal(textOf(tree).includes('wb.artifacts'), false, 'no artifact header for an empty list');
    assert.equal(textOf(tree).includes('wb.jobMissing'), false, 'the kept record is not reported as missing');

    // 5) A records-deleted cleanup that hits the selected job clears the panel
    //    without ever showing「任务未出现在本会话列表」, and removes every
    //    cleared id from the draft's recent list (not just the selected one).
    byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
    await flush();
    tree = render();
    const keepBox2 = findByType(tree, 'input', (i) => i.props['data-field'] === 'synthmedia-wb-cleanup-records')[0];
    assert.equal(keepBox2.props.checked, true, 'the opt-out is still selected');
    keepBox2.props.onChange({ target: { checked: false } });
    await flush();
    tree = render();
    const deletePlan = cleanupCalls().pop();
    assert.deepEqual(JSON.parse(deletePlan.init.body), { scope: 'job', jobId: ID_A, deleteRecords: true, dryRun: true });
    cleanupAnswer = {
      ok: true, status: 200,
      json: async () => ({
        dryRun: false,
        jobs: [{ id: ID_A, backend: 'bza-seedream', model: 'doubao-seedream-5.0-pro', status: 'succeeded', dir: '/out/' + ID_A, files: 2, bytes: 4096, recordsDeleted: true }],
        skipped: [], totalFiles: 2, totalBytes: 4096,
      }),
    };
    byAction(tree, 'synthmedia-wb-cleanup-confirm').props.onClick();
    await flush();
    tree = render();
    const deletedBody = JSON.parse(cleanupCalls().pop().init.body);
    assert.equal(deletedBody.scope, 'job');
    assert.equal(deletedBody.jobId, ID_A);
    assert.equal(deletedBody.deleteRecords, true);
    assert.equal(deletedBody.confirm, true);
    assert.equal(byKey(tree, 'wb:job').length, 0, 'the job panel is cleared');
    assert.equal(textOf(tree).includes('wb.jobMissing'), false, 'no "job is not in this session" notice');
    assert.equal(textOf(tree).includes(ID_A), false, 'the cleared job id is not shown any more');
    assert.equal(textOf(tree).includes(ID_B.slice(0, 8)), true, 'an unrelated recent id stays');
    assert.match(textOf(tree), /wb\.cleanupDone\(files=2,size=4\.0 KB\)/);
    assert.match(textOf(tree), /wb\.cleanupDoneRecords\(records=1\)/);
    const savedDraft = JSON.parse(store.get('dsh-synthmedia:workbench-draft'));
    assert.deepEqual(savedDraft.recent, [ID_B], 'the cleared id left the persisted recent list');
    assert.equal(savedDraft.jobId, '');
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
    if (previousLocalStorage === undefined) delete globalThis.localStorage;
    else Object.defineProperty(globalThis, 'localStorage', previousLocalStorage);
  }
});

test('rendered workbench: a cleanup error is shown as [E_CODE] message and a deleted record clears the job', async () => {
  const { views, runtime } = activate('c'.repeat(32));
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const calls = [];
  const previousFetch = globalThis.fetch;
  let cleanupAnswer = { ok: false, status: 400, json: async () => ({ error: { code: 'E_CONFIRM', message: 'a real cleanup requires confirm: true' } }) };
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target.includes('/synthmedia/api/workbench')) {
      return { ok: true, status: 200, json: async () => ({ modalities: ['image'], backends: [], defaults: {}, limits: {} }) };
    }
    if (target.includes('/synthmedia/api/cleanup')) return cleanupAnswer;
    if (target.includes('/synthmedia/api/jobs')) return { ok: true, status: 200, json: async () => ({ jobs: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let cleanups = [];
  const render = () => {
    runtime.reuse();
    const tree = wb.component({ ...wb.def.inject('sess-9'), t: fmtT });
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    cleanups = [];
    for (const effect of runtime.drain()) {
      const dispose = effect();
      if (typeof dispose === 'function') cleanups.push(dispose);
    }
    return tree;
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const byAction = (tree, action) => findByType(tree, 'button', (b) => b.props['data-action'] === action)[0];
  try {
    let tree = render();
    await flush();
    tree = render();
    await flush();
    tree = render();

    byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
    await flush();
    tree = render();
    assert.match(textOf(tree), /wb\.cleanupError\[E_CONFIRM\] a real cleanup requires confirm: true/, 'the structured code is shown');
    assert.equal(findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel').length, 0, 'no panel without a plan');

    // A successful cleanup that deleted the record must not leave the panel on
    // the「任务未出现在本会话列表」notice.
    cleanupAnswer = {
      ok: true, status: 200,
      json: async () => ({
        dryRun: false,
        jobs: [{ id: ID_A, backend: 'b', model: 'm', status: 'succeeded', dir: '/out/' + ID_A, files: 2, bytes: 10, recordsDeleted: true }],
        skipped: [], totalFiles: 2, totalBytes: 10,
      }),
    };
    byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
    await flush();
    tree = render();
    assert.ok(byAction(tree, 'synthmedia-wb-cleanup-confirm'), 'the plan opened');
    byAction(tree, 'synthmedia-wb-cleanup-confirm').props.onClick();
    await flush();
    tree = render();
    assert.match(textOf(tree), /wb\.cleanupDone/);
    assert.equal(textOf(tree).includes('wb.jobMissing'), false, 'no "job is not in this session" notice');
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
  }
});

test('rendered workbench: an unavailable cleanup route (404/401/403 or fetch throw) renders the restart hint', async () => {
  const { views, runtime } = activate('f'.repeat(32));
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const previousFetch = globalThis.fetch;
  let mode = '404';
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    if (target.includes('/synthmedia/api/workbench')) {
      return { ok: true, status: 200, json: async () => ({ modalities: ['image'], backends: [], defaults: {}, limits: {} }) };
    }
    if (target.includes('/synthmedia/api/cleanup')) {
      if (mode === 'throw') throw new TypeError('network down');
      if (mode === '403') return { ok: false, status: 403, json: async () => ({ error: { code: 'E_UNAUTHORIZED', message: 'bad token' } }) };
      if (mode === '401') return { ok: false, status: 401, json: async () => ({ error: { code: 'E_UNAUTHORIZED', message: 'bad token' } }) };
      if (mode === 'ok') {
        return {
          ok: true, status: 200,
          json: async () => ({ dryRun: true, jobs: [], skipped: [], totalFiles: 0, totalBytes: 0 }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (target.includes('/synthmedia/api/jobs')) return { ok: true, status: 200, json: async () => ({ jobs: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let cleanups = [];
  const render = () => {
    runtime.reuse();
    const tree = wb.component({ ...wb.def.inject('sess-9'), t: fmtT });
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    cleanups = [];
    for (const effect of runtime.drain()) {
      const dispose = effect();
      if (typeof dispose === 'function') cleanups.push(dispose);
    }
    return tree;
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const byAction = (tree, action) => findByType(tree, 'button', (b) => b.props['data-action'] === action)[0];
  try {
    let tree = render();
    await flush();
    tree = render();
    await flush();
    tree = render();
    for (const next of ['404', '401', '403', 'throw']) {
      mode = next;
      byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
      await flush();
      tree = render();
      assert.match(textOf(tree), /wb\.cleanupRouteUnavailable/, `${next}: the restart hint is rendered`);
      assert.equal(textOf(tree).includes('wb.cleanupError'), false, `${next}: no bare "Cleanup failed: http …" line`);
      assert.equal(
        findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel').length, 0,
        `${next}: no confirm panel without a plan`,
      );
      assert.equal(byAction(tree, 'synthmedia-wb-cleanup').props.disabled, false, `${next}: the view is not stuck`);
    }
    // The route comes back (host restarted + page reloaded): the next plan works
    // and the unavailable notice disappears.
    mode = 'ok';
    byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
    await flush();
    tree = render();
    assert.equal(textOf(tree).includes('wb.cleanupRouteUnavailable'), false, 'the hint clears after a reachable route');
    assert.ok(findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel')[0], 'the panel opens');
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
  }
});

test('rendered workbench: an empty plan says there is nothing to clear and keeps confirm disabled', async () => {
  const { views, runtime } = activate('9'.repeat(32));
  const wb = views.find((v) => v.def.name === 'conversation.view' && v.def.id === 'synthmedia-workbench');
  const calls = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target.includes('/synthmedia/api/workbench')) {
      return { ok: true, status: 200, json: async () => ({ modalities: ['image'], backends: [], defaults: {}, limits: {} }) };
    }
    if (target.includes('/synthmedia/api/cleanup')) {
      return {
        ok: true, status: 200,
        json: async () => ({ dryRun: true, jobs: [], skipped: [], totalFiles: 0, totalBytes: 0 }),
      };
    }
    if (target.includes('/synthmedia/api/jobs')) return { ok: true, status: 200, json: async () => ({ jobs: [] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  let cleanups = [];
  const render = () => {
    runtime.reuse();
    const tree = wb.component({ ...wb.def.inject('sess-9'), t: fmtT });
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    cleanups = [];
    for (const effect of runtime.drain()) {
      const dispose = effect();
      if (typeof dispose === 'function') cleanups.push(dispose);
    }
    return tree;
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const byAction = (tree, action) => findByType(tree, 'button', (b) => b.props['data-action'] === action)[0];
  try {
    let tree = render();
    await flush();
    tree = render();
    await flush();
    tree = render();
    byAction(tree, 'synthmedia-wb-cleanup').props.onClick();
    await flush();
    tree = render();
    const panel = findByType(tree, 'div', (d) => d.props['data-panel'] === 'synthmedia-wb-cleanup-panel')[0];
    assert.ok(panel, 'the panel opens even for an empty plan');
    assert.match(textOf(panel), /wb\.cleanupNone/, 'an empty plan is explicit, never blank');
    assert.match(textOf(panel), /wb\.cleanupPlan\(jobs=0,files=0,size=0 B\)/);
    assert.match(textOf(panel), /wb\.cleanupIrreversible/);
    const confirm = byAction(tree, 'synthmedia-wb-cleanup-confirm');
    assert.equal(confirm.props.disabled, true, 'nothing to clean ⇒ confirm stays disabled');
    assert.equal(
      JSON.parse(calls.filter((c) => c.url.includes('/synthmedia/api/cleanup')).pop().init.body).scope,
      'all',
      'even an empty plan is requested for the default all-history scope',
    );
  } finally {
    for (const dispose of cleanups) { try { dispose(); } catch { /* ignore */ } }
    globalThis.fetch = previousFetch;
  }
});
