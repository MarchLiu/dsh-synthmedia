/**
 * ProtocolAdapter for the LOCAL stable-diffusion.cpp image sidecar
 * (`sd-cli-image` protocol). This is the plugin's first process-adapter:
 * instead of speaking HTTP to a service it spawns the `sd-cli` binary in
 * `img_gen` mode (the default mode), one child process per generation job.
 *
 * Lifecycle mapping onto the unified GenerationBackend contract:
 *  - create(req)  → spawn `sd-cli --diffusion-model … --llm … --vae … -p …`
 *    asynchronously and return a synthetic remote id `sdcli-<uuid>` at once.
 *    The child writes its PNG into the per-run spool directory; stdout+stderr
 *    stream into a bounded ring buffer AND a spool log file.
 *  - poll(id)     → progress parsed from the child's progress-bar output
 *    (`|==> | 7/20 - 16.04s/it` carriage-return segments) plus the phase
 *    markers (`sample completed`, `vae_decode completed`); terminal state from
 *    the exit code and the output file's existence.
 *  - fetch(id)    → read the rendered PNG bytes from the spool file.
 *  - cancel(id)   → SIGTERM the child (SIGKILL after a grace period).
 *
 * Restart robustness: every run also writes a small `state.json` beside the
 * output (updated on close). After a plugin/host restart the in-memory handle
 * is gone, but poll/fetch can still settle terminal jobs from disk: a state
 * file that says exitCode 0 with an existing PNG completes normally, a
 * still-"running" state (the child died with the host) fails honestly instead
 * of hanging forever.
 *
 * Qwen Image facts (measured 2026-12-16 on Apple M3 Max/128 GiB, sd
 * master-1248-c48ce01, Metal): 1024x1024 / 20 steps ≈ 423 s per image, peak
 * RSS ≈ 15.5 GiB; `--offload-to-cpu` is a measurable pessimisation on unified
 * memory (slower AND more RAM) and is therefore OFF by default — it stays
 * available as `sdcli.offloadToCpu` / `SYNTHMEDIA_SDCLI_OFFLOAD_TO_CPU=1` for
 * smaller-RAM machines. Prompt/progress/output never carry credentials, but
 * the log tail is still sanitized on the error path like every other backend.
 * @module
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { createWriteStream, existsSync, statSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { modelCapabilitiesFor, PROTOCOL_SD_CLI_IMAGE } from '../presets.js';
import { SynthError, OfflineUnavailableError, sanitizeText } from '../errors.js';
import { assertReferenceImagesSupported, referenceCapabilityFor } from './reference.js';
const DEFAULT_SIZE = '1024x1024';
const SIZE_MIN = 256;
const SIZE_MAX = 2048;
/** Bounded ring of output segments kept in memory per live process. */
const LOG_RING_MAX = 240;
/** Bytes of the log tail embedded into a failure message (sanitized). */
const LOG_TAIL_CHARS = 1200;
/** SIGKILL grace after SIGTERM when cancelling. */
const KILL_GRACE_MS = 5_000;
/** One reference image, decoded bytes (same 8 MiB ceiling as the frame tools). */
const REFERENCE_MAX_BYTES = 8 * 1024 * 1024;
const REFERENCE_DATA_URI_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** `--strength` used by `referenceMode: 'init'` when the profile names none. */
const DEFAULT_INIT_STRENGTH = 0.5;
/** The exact shape this adapter mints; a purge never touches anything else. */
const REMOTE_ID_RE = /^sdcli-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Strip ANSI CSI sequences (the progress bar ends segments with `\x1b[K`). */
function stripAnsi(text) {
    // eslint-disable-next-line no-control-regex
    return text.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g, '');
}
/** Parse one output segment for the sampling progress bar: `| 7/20 - 16.04s/it - ETA 03:29`. */
function parseProgressSegment(seg) {
    const m = /\|\s*(\d+)\s*\/\s*(\d+)\s*-\s*[\d.]+s\/it(?:\s*-\s*ETA\s*([0-9:]+))?/.exec(seg);
    if (!m)
        return undefined;
    const step = Number(m[1]);
    const steps = Number(m[2]);
    if (!Number.isFinite(step) || !Number.isFinite(steps) || steps <= 0)
        return undefined;
    return { step, steps, ...(m[3] ? { eta: m[3] } : {}) };
}
/** Parse a "WxH" or "W*H" size with sd-cli-safe clamping (8-aligned, 256–2048). */
export function parseSdCliSize(size) {
    const raw = (size && size.trim().length > 0 ? size.trim() : DEFAULT_SIZE).toLowerCase();
    const m = /^(\d{3,4})\s*[x*]\s*(\d{3,4})$/.exec(raw);
    if (!m) {
        throw new SynthError('E_REQUEST', `size must look like "1024x1024" (got '${size}'); sd-cli-image accepts 8-aligned sides clamped to [${SIZE_MIN}, ${SIZE_MAX}]`, 'sd-cli-image');
    }
    const clamp = (v) => Math.max(SIZE_MIN, Math.min(SIZE_MAX, Math.floor(v / 8) * 8));
    return { width: clamp(Number(m[1])), height: clamp(Number(m[2])) };
}
function numOpt(v) {
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}
/**
 * Decode one `reference_image` data URI. Only inline base64 jpeg/png/webp is
 * accepted and the DECODED bytes must carry the matching magic bytes, so a
 * declared MIME can never be faked and a filesystem path can never be
 * smuggled in. The file name is generated by the adapter (never by the
 * caller) and the extension follows the verified magic bytes.
 */
function decodeReferenceImage(dataUri, backendId, index) {
    const label = `referenceImages[${index}]`;
    const match = REFERENCE_DATA_URI_RE.exec(dataUri);
    if (!match) {
        throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': ${label} must be an inline data:image/jpeg|png|webp;base64,… URI (filesystem paths and remote URLs are refused)`, backendId);
    }
    const mime = match[1];
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length === 0 || bytes.length > REFERENCE_MAX_BYTES) {
        throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': ${label} decodes to ${bytes.length} bytes (allowed 1..${REFERENCE_MAX_BYTES})`, backendId);
    }
    if (mime === 'image/png') {
        if (!bytes.subarray(0, 8).equals(PNG_MAGIC)) {
            throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': ${label} declares image/png but its bytes are not a PNG`, backendId);
        }
        return { bytes, ext: 'png' };
    }
    if (mime === 'image/jpeg') {
        if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
            throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': ${label} declares image/jpeg but its bytes are not a JPEG`, backendId);
        }
        return { bytes, ext: 'jpg' };
    }
    if (bytes.subarray(0, 4).toString('latin1') !== 'RIFF' || bytes.subarray(8, 12).toString('latin1') !== 'WEBP') {
        throw new SynthError('E_REFERENCE_IMAGES', `backend '${backendId}': ${label} declares image/webp but its bytes are not a WebP`, backendId);
    }
    return { bytes, ext: 'webp' };
}
function strOpt(v) {
    return typeof v === 'string' && v.length > 0 ? v : undefined;
}
/** LoRA tag name: the file's basename without a weight-file extension. */
function loraTagName(file) {
    return basename(file).replace(/\.(safetensors|gguf|bin|pt|pth)$/i, '');
}
/**
 * Absolute `--lora-model-dir` value. A relative profile path resolves against
 * the diffusion model's directory (weights live next to their LoRAs); the
 * child is spawned with the per-run spool directory as cwd, so a bare
 * relative path would never resolve there.
 */
export function resolveLoraModelDir(profile) {
    const dir = strOpt(profile.loraModelDir);
    if (!dir)
        return undefined;
    if (isAbsolute(dir))
        return dir;
    return resolve(dirname(profile.diffusionModel), dir);
}
/**
 * Build the sd-cli argv for one generation. Order is stable so tests assert
 * exact templates; the mode is sd-cli's default `img_gen` (never passed
 * explicitly, and never user-controllable — this adapter is image-only).
 */
export function buildSdCliArgv(profile, req, outPath, referencePaths = []) {
    const size = parseSdCliSize(req.size);
    const steps = numOpt(req.options?.['steps']) ?? profile.steps ?? 20;
    const cfgScale = numOpt(req.options?.['cfgScale']) ?? profile.cfgScale ?? 2.5;
    // flow-shift is OPTIONAL: a recipe verified without the flag (Qwen-Image-2.1
    // Uncensored: sd-cli's own `auto`) must not receive one. Profiles that set it
    // (local-qwen-image → 3) keep their exact argv.
    const flowShift = numOpt(req.options?.['flowShift']) ?? profile.flowShift;
    const sampling = strOpt(req.options?.['samplingMethod']) ?? profile.samplingMethod ?? 'euler';
    const scheduler = strOpt(req.options?.['scheduler']) ?? profile.scheduler;
    const loraDir = resolveLoraModelDir(profile);
    const loraFile = strOpt(profile.loraFile);
    const loraStrength = numOpt(profile.loraStrength) ?? 1.0;
    // The verified recipes use `1.0` (not `1`); keep the tag text identical.
    const loraStrengthText = Number.isInteger(loraStrength) ? loraStrength.toFixed(1) : String(loraStrength);
    const prompt = loraFile && !req.prompt.startsWith('<lora:')
        ? `<lora:${loraTagName(loraFile)}:${loraStrengthText}> ${req.prompt}`
        : req.prompt;
    const argv = [
        '--diffusion-model', profile.diffusionModel,
    ];
    if (profile.vae)
        argv.push('--vae', profile.vae);
    if (profile.llm)
        argv.push('--llm', profile.llm);
    if (loraDir)
        argv.push('--lora-model-dir', loraDir);
    argv.push('-p', prompt);
    const negative = req.negativePrompt ?? profile.negativePrompt;
    if (negative && negative.length > 0)
        argv.push('-n', negative);
    argv.push('--cfg-scale', String(cfgScale));
    argv.push('--sampling-method', sampling);
    if (scheduler)
        argv.push('--scheduler', scheduler);
    if (flowShift !== undefined)
        argv.push('--flow-shift', String(flowShift));
    argv.push('--steps', String(steps));
    argv.push('-H', String(size.height), '-W', String(size.width));
    if (typeof req.seed === 'number' && Number.isFinite(req.seed))
        argv.push('-s', String(Math.trunc(req.seed)));
    if (profile.offloadToCpu === true)
        argv.push('--offload-to-cpu');
    for (const extra of profile.extraArgs ?? [])
        argv.push(extra);
    // Reference images (already written into the run's spool directory by the
    // adapter — the file names are plugin-generated). Order is stable:
    // `--ref-image`/`--init-img` (+ `--strength`) → `--llm_vision` → `--img-cfg-scale`,
    // always immediately before `-o`.
    if (referencePaths.length > 0) {
        if ((profile.referenceMode ?? 'ref') === 'init') {
            argv.push('--init-img', referencePaths[0]);
            argv.push('--strength', String(numOpt(profile.referenceStrength) ?? DEFAULT_INIT_STRENGTH));
        }
        else {
            for (const path of referencePaths)
                argv.push('--ref-image', path);
            // The verified reference path needs the vision projector: sd-cli refuses
            // `--ref-image` with "missing reference image slots" without it.
            if (profile.visionModel)
                argv.push('--llm_vision', profile.visionModel);
        }
        const imgCfg = numOpt(profile.imageCfgScale);
        if (imgCfg !== undefined)
            argv.push('--img-cfg-scale', String(imgCfg));
    }
    argv.push('-o', outPath);
    return argv;
}
function missing(detail, backendId) {
    return new OfflineUnavailableError(backendId, detail);
}
/** Resolve a bare command name against PATH (no shell); undefined when absent. */
function whichLike(name) {
    const pathEnv = process.env['PATH'] ?? '';
    for (const dir of pathEnv.split(':')) {
        if (!dir)
            continue;
        const candidate = join(dir, name);
        try {
            if (existsSync(candidate) && statSync(candidate).isFile())
                return candidate;
        }
        catch { /* unreadable entry: keep scanning */ }
    }
    return undefined;
}
function validateSetup(cfg, profile) {
    const binary = profile.binary ?? 'sd-cli';
    // Bare command names resolve through PATH NOW so a missing binary fails
    // upfront with the offline guidance instead of an async spawn ENOENT.
    if (!binary.includes('/') && !binary.includes('\\')) {
        const found = whichLike(binary);
        if (!found) {
            throw missing(`sd-cli binary '${binary}' not found on PATH. Install stable-diffusion.cpp (pin release master-1248-c48ce01, ` +
                `commit c48ce0100162b7ee95638844b5d21602b5f7f4fc — the verified build) or point ` +
                `SYNTHMEDIA_SDCLI_BIN / sdcli.binary at it; the GitHub release zip is also in the downloads manifest.`, cfg.id);
        }
    }
    else if (!existsSync(binary)) {
        throw missing(`sd-cli binary not found at '${binary}'. Install stable-diffusion.cpp (pin release master-1248-c48ce01, ` +
            `commit c48ce0100162b7ee95638844b5d21602b5f7f4fc — the verified build) or point ` +
            `SYNTHMEDIA_SDCLI_BIN / sdcli.binary at it; the GitHub release zip is also in the downloads manifest.`, cfg.id);
    }
    if (!profile.diffusionModel) {
        throw missing(`backend '${cfg.id}': sdcli.diffusionModel is required (the Qwen Image GGUF path)`, cfg.id);
    }
    for (const [label, p] of [
        ['diffusionModel', profile.diffusionModel],
        ['llm', profile.llm],
        ['vae', profile.vae],
    ]) {
        if (p && !existsSync(p)) {
            throw missing(`sdcli.${label} not found at '${p}'. Download it via /synthmedia dl (manifest entries qwen-image.*), ` +
                `or point the SYNTHMEDIA_SDCLI_* environment variables / sdcli profile fields at existing files — ` +
                `already-downloaded weights are reused as-is, never re-downloaded.`, cfg.id);
        }
    }
    // Optional LoRA wiring: the directory must exist and, when a file is named,
    // the file must sit inside it — otherwise sd-cli silently renders without
    // the LoRA (a 4-step run that is really a 4-step base run).
    const loraDir = resolveLoraModelDir(profile);
    if (loraDir && !existsSync(loraDir)) {
        throw missing(`sdcli.loraModelDir not found at '${loraDir}'. Point SYNTHMEDIA_QWEN_UNCENSORED_LORA4_DIR / ` +
            `_LORA8_DIR (or the sdcli profile field) at the directory that holds the LoRA file.`, cfg.id);
    }
    if (loraDir && profile.loraFile) {
        const loraPath = join(loraDir, basename(profile.loraFile));
        if (!existsSync(loraPath)) {
            throw missing(`sdcli.loraFile not found at '${loraPath}'. Point SYNTHMEDIA_QWEN_UNCENSORED_LORA4_DIR / ` +
                `_LORA8_DIR (or the sdcli profile fields) at the directory that holds '${basename(profile.loraFile)}'.`, cfg.id);
        }
    }
    // The vision projector is part of the reference-image wiring: a configured
    // path that does not exist fails NOW instead of degrading a reference submit
    // into a text-only run (sd-cli itself refuses `--ref-image` without vision
    // weights, so this only makes the failure early and legible).
    if (profile.visionModel && !existsSync(profile.visionModel)) {
        throw missing(`sdcli.visionModel not found at '${profile.visionModel}'. Point SYNTHMEDIA_QWEN_UNCENSORED_VISION ` +
            `(takes precedence) or SYNTHMEDIA_SDCLI_VISION (fallback) — or the sdcli profile field — at the Qwen3-VL mmproj file.`, cfg.id);
    }
    return binary;
}
export function createSdCliImageBackend(cfg, opts = {}) {
    const profile = cfg.sdcli ?? { diffusionModel: '' };
    const spoolRoot = profile.spoolDir ?? 'synthmedia-data/sd-cli';
    const spawnFn = opts.spawnFn ?? ((cmd, args, o) => nodeSpawn(cmd, [...args], { cwd: o.cwd, stdio: ['ignore', 'pipe', 'pipe'] }));
    const runs = new Map();
    const writeState = async (state) => {
        const shape = {
            remoteId: state.remoteId,
            outPath: state.outPath,
            exitCode: state.exitCode,
            exited: state.exited,
            updatedAt: new Date().toISOString(),
        };
        state.stateWritten = true;
        await writeFile(state.statePath, JSON.stringify(shape, null, 2), 'utf8').catch(() => undefined);
    };
    const readStateFile = async (statePath) => {
        try {
            return JSON.parse(await readFile(statePath, 'utf8'));
        }
        catch {
            return undefined;
        }
    };
    const spoolPaths = (remoteId) => {
        const dir = join(resolve(spoolRoot), remoteId);
        return {
            dir,
            outPath: join(dir, 'output.png'),
            logPath: join(dir, 'sd-cli.log'),
            statePath: join(dir, 'state.json'),
        };
    };
    /** Progress mapping: load/encode ≈0–10, sampling 10–90, vae 90–97, write 97+. */
    const progressOf = (state) => {
        if (state.exited)
            return state.exitCode === 0 ? 100 : 0;
        if (state.phase === 'writing')
            return 97;
        if (state.phase === 'vae-decode')
            return 92;
        if (state.phase === 'sampling' && state.steps > 0) {
            return Math.min(90, Math.max(10, Math.round(10 + (state.step / state.steps) * 80)));
        }
        return 5;
    };
    const failLogTail = (state) => {
        const tail = state.ring.slice(-24).join('\n');
        return sanitizeText(tail.slice(-LOG_TAIL_CHARS));
    };
    const backend = {
        id: cfg.id,
        capabilities() {
            const models = cfg.models && cfg.models.length > 0 ? [...cfg.models] : [cfg.model];
            return {
                modalities: [...cfg.modalities],
                models,
                // Per-model capability data (sizes / formats / notes) so the
                // workbench can render the size chips and the model notes instead of
                // a bare id. Pure data: a missing binary or weight never hides the
                // backend from the inventory, it only fails at submit time.
                modelCapabilities: modelCapabilitiesFor(PROTOCOL_SD_CLI_IMAGE, cfg.modalities, models),
                online: false,
                protocolVerified: cfg.protocolVerified === true,
                liveVerified: cfg.liveVerified === true,
                realSubmitAllowed: cfg.blockRealSubmit !== true,
                protocol: cfg.protocol,
            };
        },
        async create(req, signal) {
            if (req.modality !== 'image') {
                throw new SynthError('E_MODALITY', `sd-cli-image serves image generation only (got '${req.modality}')`, cfg.id);
            }
            // Conditioned images are validated BEFORE anything is written or
            // spawned. first/last frames have no meaning for an image backend and
            // are refused instead of being dropped; reference images are accepted
            // only for models whose capability preset declares them.
            for (const img of req.images ?? []) {
                if (img === null || typeof img !== 'object')
                    continue;
                if (img.role !== 'reference_image') {
                    throw new SynthError('E_REQUEST', `backend '${cfg.id}': sd-cli-image accepts reference_image only; a '${sanitizeText(String(img.role))}' image is refused instead of being dropped`, cfg.id);
                }
            }
            const references = assertReferenceImagesSupported(req, cfg.id, PROTOCOL_SD_CLI_IMAGE, referenceCapabilityFor(req.model, PROTOCOL_SD_CLI_IMAGE));
            if (references.length > 0 && (profile.referenceMode ?? 'ref') === 'ref' && !profile.visionModel) {
                throw missing(`backend '${cfg.id}': a reference image needs sdcli.visionModel (--llm_vision, the Qwen3-VL mmproj); ` +
                    `sd-cli refuses --ref-image without vision weights. Point SYNTHMEDIA_QWEN_UNCENSORED_VISION ` +
                    `(takes precedence) or SYNTHMEDIA_SDCLI_VISION (fallback) — or the sdcli profile field — at it.`, cfg.id);
            }
            const binary = validateSetup(cfg, profile);
            const remoteId = `sdcli-${randomUUID()}`;
            const paths = spoolPaths(remoteId);
            await mkdir(paths.dir, { recursive: true });
            // The decoded reference bytes land in THIS run's spool directory under a
            // plugin-generated name (`ref-<index>.<ext>`); `purge()` removes the
            // whole directory, so a cleanup never leaves a reference copy behind.
            const referencePaths = [];
            for (let i = 0; i < references.length; i++) {
                const decoded = decodeReferenceImage(references[i].dataUri, cfg.id, i);
                const refPath = join(paths.dir, `ref-${i}.${decoded.ext}`);
                await writeFile(refPath, decoded.bytes);
                referencePaths.push(refPath);
            }
            const argv = buildSdCliArgv(profile, req, paths.outPath, referencePaths);
            const state = {
                remoteId,
                outPath: paths.outPath,
                logPath: paths.logPath,
                statePath: paths.statePath,
                exitCode: null,
                exited: false,
                phase: 'starting',
                step: 0,
                steps: 0,
                eta: '',
                ring: [],
                stateWritten: false,
            };
            runs.set(remoteId, { state });
            const logStream = createWriteStream(paths.logPath, { flags: 'w' });
            /** Carry-return aware splitting: the progress bar rewrites one line. */
            let pending = '';
            const ingest = (chunk) => {
                logStream.write(chunk);
                pending += chunk.toString('utf8');
                const parts = pending.split(/[\r\n]+/);
                pending = parts.pop() ?? '';
                for (const rawPart of parts) {
                    const seg = stripAnsi(rawPart).trim();
                    if (seg.length === 0)
                        continue;
                    state.ring.push(seg);
                    if (state.ring.length > LOG_RING_MAX)
                        state.ring.splice(0, state.ring.length - LOG_RING_MAX);
                    const bar = parseProgressSegment(seg);
                    if (bar) {
                        state.phase = 'sampling';
                        state.step = bar.step;
                        state.steps = bar.steps;
                        if (bar.eta)
                            state.eta = bar.eta;
                    }
                    if (/sample completed in/i.test(seg))
                        state.phase = 'vae-decode';
                    else if (/vae_decode completed in/i.test(seg))
                        state.phase = 'writing';
                }
            };
            let child;
            try {
                child = spawnFn(binary, argv, { cwd: paths.dir });
            }
            catch (err) {
                runs.delete(remoteId);
                logStream.end();
                throw missing(`failed to spawn sd-cli ('${binary}'): ${err?.message ?? String(err)}`, cfg.id);
            }
            runs.set(remoteId, { state, child });
            child.stdout?.on('data', ingest);
            child.stderr?.on('data', ingest);
            child.on('error', (err) => {
                state.ring.push(`spawn error: ${err.message}`);
                state.exitCode = 1;
                state.exited = true;
                void writeState(state);
            });
            child.on('close', (code) => {
                if (pending.trim().length > 0)
                    ingest(Buffer.from('\n'));
                state.exitCode = typeof code === 'number' ? code : 1;
                state.exited = true;
                state.phase = 'done';
                logStream.end();
                void writeState(state);
            });
            // Cooperative cancellation: the job manager aborts this signal; SIGTERM
            // first (sd-cli flushes nothing but dies cleanly), SIGKILL as the belt.
            let killTimer;
            const onAbort = () => {
                if (state.exited)
                    return;
                try {
                    child.kill('SIGTERM');
                }
                catch { /* already gone */ }
                killTimer = setTimeout(() => {
                    if (!state.exited) {
                        try {
                            child.kill('SIGKILL');
                        }
                        catch { /* already gone */ }
                    }
                }, KILL_GRACE_MS);
                killTimer.unref?.();
            };
            if (signal.aborted)
                onAbort();
            else
                signal.addEventListener('abort', onAbort, { once: true });
            child.on('close', () => {
                if (killTimer)
                    clearTimeout(killTimer);
                signal.removeEventListener('abort', onAbort);
            });
            await writeState(state);
            return { remoteId };
        },
        async poll(remoteId) {
            const live = runs.get(remoteId);
            if (live) {
                const { state } = live;
                if (!state.exited) {
                    return { status: 'running', progress: progressOf(state) };
                }
                if (state.exitCode === 0 && existsSync(state.outPath) && statSync(state.outPath).size > 0) {
                    return { status: 'succeeded', progress: 100 };
                }
                return {
                    status: 'failed',
                    progress: progressOf(state),
                    error: {
                        code: 'E_REMOTE',
                        message: `sd-cli exited with code ${String(state.exitCode)} without a complete output image. log tail: ${failLogTail(state)}`,
                    },
                };
            }
            // Cold path: no in-memory handle (plugin restarted mid-run). Settle from
            // the spool state file instead of hanging forever.
            const paths = spoolPaths(remoteId);
            const disk = await readStateFile(paths.statePath);
            if (disk?.exited && disk.exitCode === 0 && existsSync(paths.outPath) && statSync(paths.outPath).size > 0) {
                return { status: 'succeeded', progress: 100 };
            }
            if (disk?.exited) {
                return {
                    status: 'failed',
                    progress: 0,
                    error: { code: 'E_REMOTE', message: `sd-cli run ${remoteId} exited with code ${String(disk.exitCode)} (settled from spool state after restart)` },
                };
            }
            return {
                status: 'failed',
                progress: 0,
                error: {
                    code: 'E_OFFLINE_UNAVAILABLE',
                    message: `sd-cli run ${remoteId} is not tracked by this process (the plugin or host restarted); the child cannot be re-attached and was left behind. Re-submit the job.`,
                },
            };
        },
        async fetch(remoteId) {
            const live = runs.get(remoteId);
            const outPath = live?.state.outPath ?? spoolPaths(remoteId).outPath;
            let bytes;
            try {
                bytes = await readFile(outPath);
            }
            catch (err) {
                throw new SynthError('E_REMOTE', `sd-cli output missing at '${outPath}': ${err?.message ?? String(err)}`, cfg.id);
            }
            if (bytes.length === 0) {
                throw new SynthError('E_REMOTE', `sd-cli output at '${outPath}' is empty`, cfg.id);
            }
            return { bytes, mimeType: 'image/png' };
        },
        async cancel(remoteId) {
            const live = runs.get(remoteId);
            if (!live?.child || live.state.exited)
                return;
            try {
                live.child.kill('SIGTERM');
            }
            catch { /* already gone */ }
            setTimeout(() => {
                if (!live.state.exited) {
                    try {
                        live.child?.kill('SIGKILL');
                    }
                    catch { /* already gone */ }
                }
            }, KILL_GRACE_MS).unref?.();
        },
        /**
         * Drop everything this run left in the spool directory: the rendered
         * output, the full sd-cli log (which contains the prompt) and the state
         * file. Called by `JobManager.clearArtifacts` so「清空产物」does not leave
         * a copy behind. Fenced three ways — the id must match the exact
         * `sdcli-<uuid>` shape, the entry must be a REAL directory (never a
         * symlink) and its real path must be exactly `<real spool root>/<id>`.
         * An already-purged run is a no-op; a still-running one is refused.
         *
         * Cleanup statistics: the `totalFiles` / `totalBytes` returned by the
         * cleanup route / `JobManager.clearArtifacts` count only files inside the
         * job directory. Copies in this spool directory (including the
         * `ref-*.png` reference image copies) are NOT included in those totals,
         * even though `purge()` deletes them here.
         */
        async purge(remoteId) {
            if (!REMOTE_ID_RE.test(remoteId)) {
                throw new SynthError('E_REQUEST', `refusing to purge an unrecognized sd-cli run id '${sanitizeText(remoteId)}'`, cfg.id);
            }
            const live = runs.get(remoteId);
            if (live && !live.state.exited) {
                throw new SynthError('E_BUSY', `sd-cli run ${remoteId} is still running; cancel it before purging`, cfg.id);
            }
            const dir = spoolPaths(remoteId).dir;
            let st;
            try {
                st = await lstat(dir);
            }
            catch {
                runs.delete(remoteId);
                return;
            }
            if (!st.isDirectory()) {
                throw new SynthError('E_REQUEST', `sd-cli spool entry '${remoteId}' is not a directory (fence refused)`, cfg.id);
            }
            const realRoot = await realpath(resolve(spoolRoot));
            const realDir = await realpath(dir);
            if (realDir !== join(realRoot, remoteId) || !realDir.startsWith(realRoot + sep)) {
                throw new SynthError('E_REQUEST', `sd-cli spool directory for '${remoteId}' resolves outside the spool root (fence refused)`, cfg.id);
            }
            await rm(realDir, { recursive: true, force: true });
            runs.delete(remoteId);
        },
    };
    return backend;
}
//# sourceMappingURL=sd-cli-image.js.map