import { appendFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_SESSION_CHARS, replyJson, tokenMatches } from './jobs-endpoint.js';
import { sanitizeText, sanitizeUnknown } from './errors.js';
/** Modalities the workbench serves (audio/text stay agent-tool only). */
export const WORKBENCH_MODALITIES = ['image', 'video'];
/** Server-side validation limits, echoed to the client so the form can mirror them. */
export const MAX_PROMPT_CHARS = 8000;
export const MAX_NEGATIVE_PROMPT_CHARS = 4000;
export const MAX_BODY_BYTES = 16 * 1024 * 1024;
export const MAX_FRAME_DATA_URI_CHARS = 700_000;
/** One reference image, as an inline data URI (≈2.5 MiB of base64 text). */
export const MAX_REFERENCE_IMAGE_DATA_URI_CHARS = 2_621_440;
/** Upper bound of the per-image data URI any role accepts. */
export const MAX_IMAGE_DATA_URI_CHARS = MAX_REFERENCE_IMAGE_DATA_URI_CHARS;
export const MAX_REFERENCE_IMAGES = 4;
/** first/last frame + reference images in ONE request. */
export const MAX_TOTAL_IMAGES = MAX_REFERENCE_IMAGES + 2;
export const MAX_OUTPUT_DIR_CHARS = 1024;
export const MAX_DURATION_SECONDS = 600;
export const MAX_SEED = 2_147_483_647;
/**
 * Body cap of `POST /synthmedia/api/cleanup`. A cleanup request carries a
 * handful of flags and one job id — anything bigger is refused before it is
 * buffered.
 */
export const MAX_CLEANUP_BODY_BYTES = 64 * 1024;
/**
 * Cleanup request debug log (repo root `cleanup-debug.log`), mirroring the
 * jobs endpoint's trace file. The absolute path is derived from this module's
 * location (lib/ → repo root), never hard-coded to a user home directory.
 *
 * Only routing facts are ever written: time, session, scope, jobId, the three
 * flags, result counts/sizes, skipped id:reason pairs and the error code.
 * Prompt text, artifact contents and credential material are never logged, and
 * a logging failure must never affect the response.
 */
export function cleanupDebugLogPath() {
    try {
        return resolve(dirname(fileURLToPath(import.meta.url)), '..', 'cleanup-debug.log');
    }
    catch {
        return resolve(process.cwd(), 'cleanup-debug.log');
    }
}
/** Single-line, bounded, control-character-free log value. */
function cleanupLogValue(value) {
    const text = typeof value === 'string' ? value : String(value ?? '');
    return text.replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 240);
}
function appendCleanupDebugLog(fields) {
    try {
        const line = [
            `[${new Date().toISOString()}]`,
            `session=${cleanupLogValue(fields.session)}`,
            `scope=${cleanupLogValue(fields.scope)}`,
            `jobId=${cleanupLogValue(fields.jobId)}`,
            `dryRun=${cleanupLogValue(fields.dryRun)}`,
            `confirm=${cleanupLogValue(fields.confirm)}`,
            `deleteRecords=${cleanupLogValue(fields.deleteRecords)}`,
            `jobs=${cleanupLogValue(fields.jobs)}`,
            `files=${cleanupLogValue(fields.files)}`,
            `bytes=${cleanupLogValue(fields.bytes)}`,
            `skipped=${cleanupLogValue(fields.skipped)}`,
            `reasons=${cleanupLogValue(fields.reasons)}`,
            `error=${cleanupLogValue(fields.error)}`,
        ].join(' ');
        appendFileSync(cleanupDebugLogPath(), line + '\n', 'utf8');
    }
    catch {
        // Debug logging is best-effort: never break the endpoint.
    }
}
/** Strict job-id shape (job ids are plugin-generated UUIDs). */
const JOB_UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const ID_RE = /^[A-Za-z0-9._:@+/-]{1,128}$/;
const SIZE_RE = /^[A-Za-z0-9][A-Za-z0-9._*x×: -]{0,63}$/;
const DATA_URI_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
/**
 * Magic bytes of the three accepted image types, checked on the DECODED
 * payload so a declared MIME can never be faked (`data:image/png;base64,…`
 * carrying JPEG bytes is refused).
 */
function magicMatchesMime(mime, bytes) {
    if (bytes.length < 12)
        return false;
    if (mime === 'image/jpeg')
        return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (mime === 'image/png') {
        return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (mime === 'image/webp') {
        return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
    }
    return false;
}
function isWorkbenchModality(value) {
    return value === 'image' || value === 'video';
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function modelView(id, modality, rawSpec) {
    const spec = isRecord(rawSpec) ? rawSpec : {};
    const strList = (values) => Array.isArray(values) && values.length > 0 ? values.map((v) => sanitizeText(String(v))) : undefined;
    const numList = (values) => Array.isArray(values) && values.length > 0 ? values.filter((v) => typeof v === 'number' && Number.isFinite(v)) : undefined;
    return {
        id: sanitizeText(id),
        modality,
        ...(spec['referenceImages'] === true ? { supportsReferenceImages: true } : {}),
        ...(typeof spec['maxReferenceImages'] === 'number' && Number.isFinite(spec['maxReferenceImages'])
            ? { maxReferenceImages: spec['maxReferenceImages'] }
            : {}),
        ...(spec['firstFrame'] === true ? { supportsFirstFrame: true } : {}),
        ...(spec['lastFrame'] === true ? { supportsLastFrame: true } : {}),
        ...(strList(spec['sizes']) ? { sizes: strList(spec['sizes']) } : {}),
        ...(strList(spec['ratios']) ? { ratios: strList(spec['ratios']) } : {}),
        ...(numList(spec['durations']) ? { durations: numList(spec['durations']) } : {}),
        ...(typeof spec['minDurationSeconds'] === 'number' ? { minDurationSeconds: spec['minDurationSeconds'] } : {}),
        ...(typeof spec['maxDurationSeconds'] === 'number' ? { maxDurationSeconds: spec['maxDurationSeconds'] } : {}),
        ...(strList(spec['formats']) ? { formats: strList(spec['formats']) } : {}),
        ...(typeof spec['notes'] === 'string' && spec['notes'] !== '' ? { notes: sanitizeText(spec['notes']) } : {}),
    };
}
/**
 * Shape the workbench inventory from a backend list. Backends that serve no
 * image/video model are dropped entirely; a model whose capability spec names a
 * non-workbench modality is dropped too. Nothing but capability data leaves
 * this function: no base URL, no credential name, no credential value.
 */
export function buildWorkbenchPayload(backends, options = {}) {
    const out = [];
    for (const b of backends ?? []) {
        if (!b || typeof b.id !== 'string' || b.id === '')
            continue;
        const modalities = (Array.isArray(b.modalities) ? b.modalities : []).filter(isWorkbenchModality);
        if (modalities.length === 0)
            continue;
        const caps = b.modelCapabilities ?? {};
        const models = [];
        for (const id of Array.isArray(b.models) ? b.models : []) {
            if (typeof id !== 'string' || id === '')
                continue;
            const spec = caps[id];
            const declared = isRecord(spec) && typeof spec['modality'] === 'string' ? spec['modality'] : undefined;
            const modality = declared ?? modalities[0];
            if (!isWorkbenchModality(modality))
                continue;
            models.push(modelView(id, modality, spec));
        }
        if (models.length === 0)
            continue;
        out.push({
            id: sanitizeText(b.id),
            ...(typeof b.protocol === 'string' && b.protocol !== '' ? { protocol: sanitizeText(b.protocol) } : {}),
            modalities: [...new Set(models.map((m) => m.modality))],
            models,
            online: b.online === true,
            protocolVerified: b.protocolVerified === true,
            liveVerified: b.liveVerified === true,
            realSubmitAllowed: b.realSubmitAllowed === true,
            ...(typeof b.priority === 'number' ? { priority: b.priority } : {}),
            ...(b.effectiveDefault === true ? { effectiveDefault: true } : {}),
            ...(typeof b.ecosystem === 'string' && b.ecosystem !== '' ? { ecosystem: sanitizeText(b.ecosystem) } : {}),
            ...(typeof b.supported === 'boolean' ? { supported: b.supported } : {}),
            ...(typeof b.ecosystemReason === 'string' && b.ecosystemReason !== '' ? { ecosystemReason: sanitizeText(b.ecosystemReason) } : {}),
        });
    }
    // Ranked profiles first (1-based priority), unranked keep their config order.
    out.sort((a, b) => {
        const pa = typeof a.priority === 'number' ? a.priority : Number.MAX_SAFE_INTEGER;
        const pb = typeof b.priority === 'number' ? b.priority : Number.MAX_SAFE_INTEGER;
        return pa - pb;
    });
    const defaults = {};
    for (const modality of WORKBENCH_MODALITIES) {
        const candidates = out.filter((b) => b.models.some((m) => m.modality === modality));
        if (candidates.length === 0)
            continue;
        const configured = options.defaults?.[modality];
        const picked = candidates.find((b) => b.id === configured)
            ?? candidates.find((b) => b.realSubmitAllowed && b.online)
            ?? candidates[0];
        const model = picked.models.find((m) => m.modality === modality);
        defaults[modality] = { backend: picked.id, model: model.id };
    }
    return {
        modalities: [...WORKBENCH_MODALITIES],
        backends: out,
        defaults,
        ...(typeof options.defaultOutputDir === 'string' && options.defaultOutputDir !== ''
            ? { defaultOutputDir: options.defaultOutputDir }
            : {}),
        limits: {
            maxPromptChars: MAX_PROMPT_CHARS,
            maxNegativePromptChars: MAX_NEGATIVE_PROMPT_CHARS,
            maxBodyBytes: MAX_BODY_BYTES,
            maxFrameDataUriChars: MAX_FRAME_DATA_URI_CHARS,
            maxImageDataUriChars: MAX_IMAGE_DATA_URI_CHARS,
            maxReferenceImageDataUriChars: MAX_REFERENCE_IMAGE_DATA_URI_CHARS,
            maxReferenceImages: MAX_REFERENCE_IMAGES,
            maxTotalImages: MAX_TOTAL_IMAGES,
            maxOutputDirChars: MAX_OUTPUT_DIR_CHARS,
            maxDurationSeconds: MAX_DURATION_SECONDS,
            maxSeed: MAX_SEED,
        },
        ...(typeof options.artifactBase === 'string' && options.artifactBase !== '' ? { artifactBase: options.artifactBase } : {}),
    };
}
function unauthorized(res, deps) {
    if (deps.onUnauthorized) {
        deps.onUnauthorized(res);
        return;
    }
    replyJson(res, 403, { error: { code: 'E_UNAUTHORIZED', message: 'token required' } });
}
function badRequest(res) {
    try {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('bad request');
    }
    catch { /* response already gone */ }
}
function readSession(url) {
    const session = url.searchParams.get('session');
    if (typeof session !== 'string' || session.length === 0 || session.length > MAX_SESSION_CHARS)
        return undefined;
    // Control characters can never be a session id; refuse instead of forwarding.
    if (/[\u0000-\u001f\u007f]/.test(session))
        return undefined;
    return session;
}
/** Token from the query string, or the `x-synthmedia-token` header. */
function requestToken(req, url) {
    const query = url.searchParams.get('token');
    if (typeof query === 'string' && query !== '')
        return query;
    const header = req.headers?.['x-synthmedia-token'];
    const value = Array.isArray(header) ? header[0] : header;
    return typeof value === 'string' && value !== '' ? value : null;
}
/**
 * The `GET /synthmedia/api/workbench` route: the image/video inventory the
 * workbench form renders from.
 */
export function createWorkbenchRoute(deps) {
    return {
        kind: 'exact',
        path: '/synthmedia/api/workbench',
        handler: async (req, res) => {
            try {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('method not allowed');
                    return;
                }
                const url = new URL(req.url ?? '/', 'http://local');
                if (!tokenMatches(deps.token, requestToken(req, url))) {
                    unauthorized(res, deps);
                    return;
                }
                if (readSession(url) === undefined) {
                    replyJson(res, 400, { error: { code: 'E_SESSION', message: 'session query parameter required' } });
                    return;
                }
                const list = await deps.backends();
                const payload = buildWorkbenchPayload(list, {
                    ...(deps.defaults ? { defaults: deps.defaults() } : {}),
                    ...(deps.artifactBase ? { artifactBase: deps.artifactBase() } : {}),
                    ...(deps.defaultOutputDir ? { defaultOutputDir: deps.defaultOutputDir() } : {}),
                });
                replyJson(res, 200, payload);
            }
            catch {
                badRequest(res);
            }
        },
    };
}
/** Read at most `maxBytes` of the request body; never buffers more. */
function readBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        let tooLarge = false;
        req.on('data', (chunk) => {
            const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
            total += buf.length;
            if (total > maxBytes) {
                // Keep draining (so the response can still be written) but stop
                // buffering: an oversized body must never be held in memory.
                tooLarge = true;
                chunks.length = 0;
                return;
            }
            chunks.push(buf);
        });
        req.on('end', () => resolve({ text: tooLarge ? '' : Buffer.concat(chunks).toString('utf8'), tooLarge }));
        req.on('error', (err) => reject(err));
        req.on('aborted', () => reject(new Error('request aborted')));
    });
}
function fail(code, message) {
    return { ok: false, code, message };
}
function frameImage(role, raw) {
    if (raw === undefined || raw === null || raw === '')
        return { ok: true };
    if (typeof raw !== 'string')
        return { ok: false, message: `${role} must be an inline data URI string` };
    if (raw.length > MAX_FRAME_DATA_URI_CHARS) {
        return { ok: false, message: `${role} exceeds ${MAX_FRAME_DATA_URI_CHARS} characters` };
    }
    if (!DATA_URI_RE.test(raw)) {
        return { ok: false, message: `${role} must be data:image/jpeg|png|webp;base64,… (filesystem paths are not accepted)` };
    }
    return { ok: true, frame: { role, dataUri: raw } };
}
/**
 * One reference image: an INLINE data URI only (never a filesystem path),
 * length-capped, and validated on the DECODED bytes so a declared MIME cannot
 * be faked. A failure is always a structured `E_REFERENCE_IMAGES`.
 */
function referenceImage(raw, index) {
    const label = `referenceImages[${index}]`;
    if (typeof raw !== 'string')
        return { ok: false, message: `${label} must be an inline data URI string` };
    if (raw.length > MAX_REFERENCE_IMAGE_DATA_URI_CHARS) {
        return { ok: false, message: `${label} exceeds ${MAX_REFERENCE_IMAGE_DATA_URI_CHARS} characters` };
    }
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(raw);
    if (!match) {
        return { ok: false, message: `${label} must be data:image/jpeg|png|webp;base64,… (filesystem paths and remote URLs are not accepted)` };
    }
    let bytes;
    try {
        bytes = Buffer.from(match[2], 'base64');
    }
    catch {
        return { ok: false, message: `${label} is not valid base64` };
    }
    if (!magicMatchesMime(match[1], bytes)) {
        return { ok: false, message: `${label} declares ${match[1]} but its bytes are not a ${match[1]} image` };
    }
    return { ok: true, image: { role: 'reference_image', dataUri: raw } };
}
/**
 * Validate one decoded generate body. Every rejection is a structured code the
 * form can render; nothing here touches the network or the JobManager.
 */
export function parseGenerateRequest(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return fail('E_BODY', 'request body must be a JSON object');
    }
    const b = body;
    const backend = typeof b['backend'] === 'string' ? b['backend'].trim() : '';
    if (backend === '' || !ID_RE.test(backend)) {
        return fail('E_BACKEND', 'backend is required (exact backend id from /synthmedia/api/workbench)');
    }
    const model = typeof b['model'] === 'string' ? b['model'].trim() : '';
    if (model === '' || !ID_RE.test(model)) {
        return fail('E_MODEL', 'model is required (exact model id served by the backend)');
    }
    const modality = b['modality'];
    if (!isWorkbenchModality(modality)) {
        return fail('E_MODALITY', "modality must be 'image' or 'video'");
    }
    const prompt = typeof b['prompt'] === 'string' ? b['prompt'].trim() : '';
    if (prompt === '')
        return fail('E_PROMPT', 'prompt is required');
    if (prompt.length > MAX_PROMPT_CHARS)
        return fail('E_PROMPT', `prompt exceeds ${MAX_PROMPT_CHARS} characters`);
    let negativePrompt;
    if (b['negativePrompt'] !== undefined && b['negativePrompt'] !== null && b['negativePrompt'] !== '') {
        if (typeof b['negativePrompt'] !== 'string')
            return fail('E_NEGATIVE_PROMPT', 'negativePrompt must be a string');
        if (b['negativePrompt'].length > MAX_NEGATIVE_PROMPT_CHARS) {
            return fail('E_NEGATIVE_PROMPT', `negativePrompt exceeds ${MAX_NEGATIVE_PROMPT_CHARS} characters`);
        }
        negativePrompt = b['negativePrompt'];
    }
    let size;
    if (b['size'] !== undefined && b['size'] !== null && b['size'] !== '') {
        if (typeof b['size'] !== 'string' || !SIZE_RE.test(b['size'].trim())) {
            return fail('E_SIZE', 'size must be a short size token (e.g. 1280x720, 720p, 2K)');
        }
        size = b['size'].trim();
    }
    let durationSeconds;
    if (b['durationSeconds'] !== undefined && b['durationSeconds'] !== null && b['durationSeconds'] !== '') {
        const raw = b['durationSeconds'];
        if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0 || raw > MAX_DURATION_SECONDS) {
            return fail('E_DURATION', `durationSeconds must be a number in (0, ${MAX_DURATION_SECONDS}]`);
        }
        durationSeconds = raw;
    }
    let seed;
    if (b['seed'] !== undefined && b['seed'] !== null && b['seed'] !== '') {
        const raw = b['seed'];
        if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > MAX_SEED) {
            return fail('E_SEED', `seed must be an integer in [0, ${MAX_SEED}]`);
        }
        seed = raw;
    }
    const first = frameImage('first_frame', b['firstFrame']);
    if (!first.ok)
        return fail('E_FRAMES', first.message);
    const last = frameImage('last_frame', b['lastFrame']);
    if (!last.ok)
        return fail('E_FRAMES', last.message);
    const frames = [first.frame, last.frame].filter((f) => f !== undefined);
    if (frames.length > 0 && modality !== 'video') {
        return fail('E_FRAMES', 'firstFrame / lastFrame conditioning is only supported for video');
    }
    // Optional per-request output directory (trimmed; empty ⇒ the default).
    let outputDir;
    if (b['outputDir'] !== undefined && b['outputDir'] !== null && b['outputDir'] !== '') {
        if (typeof b['outputDir'] !== 'string') {
            return fail('E_OUTPUT_DIR', 'outputDir must be a string path');
        }
        const trimmed = b['outputDir'].trim();
        if (trimmed !== '') {
            if (trimmed.length > MAX_OUTPUT_DIR_CHARS) {
                return fail('E_OUTPUT_DIR', `outputDir exceeds ${MAX_OUTPUT_DIR_CHARS} characters`);
            }
            // NUL / control characters can never be part of a path.
            if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
                return fail('E_OUTPUT_DIR', 'outputDir must not contain control characters');
            }
            outputDir = trimmed;
        }
    }
    // Reference images: inline data URIs only, magic-byte verified.
    const references = [];
    const rawReferences = b['referenceImages'];
    if (rawReferences !== undefined && rawReferences !== null) {
        if (!Array.isArray(rawReferences)) {
            return fail('E_REFERENCE_IMAGES', 'referenceImages must be an array of inline data URI strings');
        }
        if (rawReferences.length > MAX_REFERENCE_IMAGES) {
            return fail('E_REFERENCE_IMAGES', `at most ${MAX_REFERENCE_IMAGES} reference images are accepted`);
        }
        for (const [index, raw] of rawReferences.entries()) {
            const parsed = referenceImage(raw, index);
            if (!parsed.ok)
                return fail('E_REFERENCE_IMAGES', parsed.message);
            if (parsed.image)
                references.push(parsed.image);
        }
    }
    if (frames.length + references.length > MAX_TOTAL_IMAGES) {
        return fail('E_REFERENCE_IMAGES', `at most ${MAX_TOTAL_IMAGES} images (frames + references) are accepted per request`);
    }
    return {
        ok: true,
        request: {
            backend,
            model,
            modality,
            prompt,
            ...(negativePrompt !== undefined ? { negativePrompt } : {}),
            ...(size !== undefined ? { size } : {}),
            ...(durationSeconds !== undefined ? { durationSeconds } : {}),
            ...(seed !== undefined ? { seed } : {}),
            ...(frames.length + references.length > 0 ? { images: [...frames, ...references] } : {}),
            ...(outputDir !== undefined ? { outputDir } : {}),
        },
    };
}
/** Client-error codes; everything else from start() is a 500/503. */
const BAD_REQUEST_CODES = new Set([
    'E_NO_BACKEND', 'E_MODALITY', 'E_MODEL', 'E_REQUEST', 'E_SIZE', 'E_DURATION', 'E_RATIO',
    'E_PROTOCOL_UNVERIFIED', 'E_NO_CREDENTIAL', 'E_AUTH', 'E_CONFIG',
    'E_REFERENCE_IMAGES', 'E_OUTPUT_DIR',
]);
const UNAVAILABLE_CODES = new Set(['E_BUSY', 'E_OFFLINE_UNAVAILABLE', 'E_NETWORK', 'E_TIMEOUT']);
function statusForCode(code) {
    if (BAD_REQUEST_CODES.has(code))
        return 400;
    if (UNAVAILABLE_CODES.has(code))
        return 503;
    return 500;
}
/**
 * The `POST /synthmedia/api/generate` route: validate → start a job owned by
 * the calling session → answer `{ job }`. Never returns credential material.
 */
export function createGenerateRoute(deps) {
    return {
        kind: 'exact',
        path: '/synthmedia/api/generate',
        handler: async (req, res) => {
            try {
                if (req.method !== 'POST') {
                    res.writeHead(405, { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('method not allowed');
                    return;
                }
                const url = new URL(req.url ?? '/', 'http://local');
                if (!tokenMatches(deps.token, requestToken(req, url))) {
                    unauthorized(res, deps);
                    return;
                }
                const session = readSession(url);
                if (session === undefined) {
                    replyJson(res, 400, { error: { code: 'E_SESSION', message: 'session query parameter required' } });
                    return;
                }
                const declared = Number(req.headers?.['content-length']);
                if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
                    // Refuse before reading a single byte; drain so the socket stays sane.
                    req.resume();
                    replyJson(res, 413, { error: { code: 'E_BODY_TOO_LARGE', message: `request body exceeds ${MAX_BODY_BYTES} bytes` } });
                    return;
                }
                const { text, tooLarge } = await readBody(req, MAX_BODY_BYTES);
                if (tooLarge) {
                    replyJson(res, 413, { error: { code: 'E_BODY_TOO_LARGE', message: `request body exceeds ${MAX_BODY_BYTES} bytes` } });
                    return;
                }
                let decoded;
                try {
                    decoded = JSON.parse(text);
                }
                catch {
                    replyJson(res, 400, { error: { code: 'E_JSON', message: 'request body is not valid JSON' } });
                    return;
                }
                const parsed = parseGenerateRequest(decoded);
                if (!parsed.ok) {
                    replyJson(res, 400, { error: { code: parsed.code, message: parsed.message } });
                    return;
                }
                // Reference images: refuse an unsupported model BEFORE the job (and
                // its directory) exists. Never a silent drop.
                const wantsReference = (parsed.request.images ?? []).some((img) => img?.role === 'reference_image');
                if (wantsReference && deps.referenceSupport) {
                    const supported = deps.referenceSupport(parsed.request.backend, parsed.request.model);
                    if (supported === false) {
                        replyJson(res, 400, {
                            error: {
                                code: 'E_REFERENCE_IMAGES',
                                message: `model '${sanitizeText(parsed.request.model)}' on backend '${sanitizeText(parsed.request.backend)}' does not support reference images`,
                            },
                        });
                        return;
                    }
                }
                try {
                    const record = await deps.start(parsed.request, session);
                    replyJson(res, 201, {
                        job: {
                            id: record.id,
                            backend: record.backend,
                            model: record.model,
                            modality: record.modality,
                            status: record.status,
                            progress: record.progress,
                            ...(record.createdAt !== undefined ? { createdAt: record.createdAt } : {}),
                            ...(record.owner !== undefined ? { owner: record.owner } : {}),
                            ...(record.promptPreview !== undefined ? { promptPreview: record.promptPreview } : {}),
                            ...(record.outputDir !== undefined ? { outputDir: record.outputDir } : {}),
                        },
                    });
                }
                catch (err) {
                    const sanitized = sanitizeUnknown(err, parsed.request.backend);
                    replyJson(res, statusForCode(sanitized.code), { error: sanitized });
                }
            }
            catch {
                badRequest(res);
            }
        },
    };
}
function cleanupFail(code, message) {
    return { ok: false, code, message };
}
/**
 * Validate one decoded cleanup body. Nothing here touches the filesystem:
 * scope is whitelisted, `scope: 'job'` demands a strict UUID, and the three
 * flags must be booleans when present.
 */
export function parseCleanupRequest(body) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return cleanupFail('E_BODY', 'request body must be a JSON object');
    }
    const b = body;
    const scope = b['scope'];
    if (scope !== 'job' && scope !== 'session' && scope !== 'all') {
        return cleanupFail('E_SCOPE', "scope must be 'job', 'session' or 'all'");
    }
    let jobId;
    if (scope === 'job') {
        const raw = b['jobId'];
        if (typeof raw !== 'string' || !JOB_UUID_RE.test(raw)) {
            return cleanupFail('E_JOB_ID', 'jobId must be a job UUID when scope is "job"');
        }
        jobId = raw;
    }
    for (const flag of ['deleteRecords', 'dryRun', 'confirm']) {
        const value = b[flag];
        if (value !== undefined && typeof value !== 'boolean') {
            return cleanupFail('E_BODY', `${flag} must be a boolean`);
        }
    }
    return {
        ok: true,
        request: {
            scope,
            ...(jobId !== undefined ? { jobId } : {}),
            deleteRecords: b['deleteRecords'] === true,
            dryRun: b['dryRun'] === true,
            confirm: b['confirm'] === true,
        },
    };
}
/**
 * The `POST /synthmedia/api/cleanup` route: validate → plan (`dryRun`) or
 * delete → answer the plan/result. A real deletion demands `confirm: true`
 * (400 `E_CONFIRM` otherwise); a dry run never writes anything. With
 * `scope: 'session'` / `'job'` the answer only describes the CALLING
 * session's own jobs — another session's job is neither touched nor named.
 * The explicit `scope: 'all'`（「全部历史（含其它会话）」）covers every job under
 * the default output root and every verified custom job, regardless of owner;
 * each request is traced to `cleanup-debug.log` (counts, skipped reasons,
 * error code — never prompts, artifact contents or credentials).
 */
export function createCleanupRoute(deps) {
    return {
        kind: 'exact',
        path: '/synthmedia/api/cleanup',
        handler: async (req, res) => {
            const log = {
                session: '-', scope: '-', jobId: '-', dryRun: '-', confirm: '-', deleteRecords: '-',
                jobs: '-', files: '-', bytes: '-', skipped: '-', reasons: '-', error: '-',
            };
            const logAndReplyError = (code) => {
                log.error = code;
                appendCleanupDebugLog(log);
            };
            try {
                if (req.method !== 'POST') {
                    res.writeHead(405, { Allow: 'POST', 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('method not allowed');
                    logAndReplyError('E_METHOD');
                    return;
                }
                const url = new URL(req.url ?? '/', 'http://local');
                const probedSession = readSession(url);
                if (probedSession !== undefined)
                    log.session = probedSession;
                if (!tokenMatches(deps.token, requestToken(req, url))) {
                    unauthorized(res, deps);
                    logAndReplyError('E_UNAUTHORIZED');
                    return;
                }
                const session = probedSession;
                if (session === undefined) {
                    replyJson(res, 400, { error: { code: 'E_SESSION', message: 'session query parameter required' } });
                    logAndReplyError('E_SESSION');
                    return;
                }
                const declared = Number(req.headers?.['content-length']);
                if (Number.isFinite(declared) && declared > MAX_CLEANUP_BODY_BYTES) {
                    req.resume();
                    replyJson(res, 413, { error: { code: 'E_BODY_TOO_LARGE', message: `request body exceeds ${MAX_CLEANUP_BODY_BYTES} bytes` } });
                    logAndReplyError('E_BODY_TOO_LARGE');
                    return;
                }
                const { text, tooLarge } = await readBody(req, MAX_CLEANUP_BODY_BYTES);
                if (tooLarge) {
                    replyJson(res, 413, { error: { code: 'E_BODY_TOO_LARGE', message: `request body exceeds ${MAX_CLEANUP_BODY_BYTES} bytes` } });
                    logAndReplyError('E_BODY_TOO_LARGE');
                    return;
                }
                let decoded;
                try {
                    decoded = JSON.parse(text);
                }
                catch {
                    replyJson(res, 400, { error: { code: 'E_JSON', message: 'request body is not valid JSON' } });
                    logAndReplyError('E_JSON');
                    return;
                }
                if (decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded)) {
                    const raw = decoded;
                    if (typeof raw['scope'] === 'string')
                        log.scope = raw['scope'];
                    if (typeof raw['jobId'] === 'string')
                        log.jobId = raw['jobId'];
                    for (const flag of ['dryRun', 'confirm', 'deleteRecords']) {
                        const value = raw[flag];
                        if (value !== undefined)
                            log[flag] = typeof value === 'boolean' ? String(value) : typeof value === 'string' ? value : typeof value;
                    }
                }
                const parsed = parseCleanupRequest(decoded);
                if (!parsed.ok) {
                    replyJson(res, 400, { error: { code: parsed.code, message: parsed.message } });
                    logAndReplyError(parsed.code);
                    return;
                }
                log.scope = parsed.request.scope;
                log.jobId = parsed.request.jobId ?? '-';
                log.dryRun = String(parsed.request.dryRun);
                log.confirm = String(parsed.request.confirm);
                log.deleteRecords = String(parsed.request.deleteRecords);
                if (!parsed.request.dryRun && !parsed.request.confirm) {
                    replyJson(res, 400, { error: { code: 'E_CONFIRM', message: 'a real cleanup requires confirm: true (use dryRun to preview)' } });
                    logAndReplyError('E_CONFIRM');
                    return;
                }
                try {
                    const answer = await deps.clear(parsed.request, session);
                    log.jobs = String(answer.jobs.length);
                    log.files = String(answer.totalFiles);
                    log.bytes = String(answer.totalBytes);
                    log.skipped = String(answer.skipped.length);
                    log.reasons = answer.skipped.length === 0
                        ? '-'
                        : answer.skipped.slice(0, 12).map((s) => `${s.id}:${s.reason}`).join('|');
                    log.error = '-';
                    appendCleanupDebugLog(log);
                    replyJson(res, 200, answer);
                }
                catch (err) {
                    const sanitized = sanitizeUnknown(err, 'router');
                    logAndReplyError(sanitized.code);
                    replyJson(res, statusForCode(sanitized.code), { error: sanitized });
                }
            }
            catch {
                logAndReplyError('E_BAD_REQUEST');
                badRequest(res);
            }
        },
    };
}
//# sourceMappingURL=workbench.js.map