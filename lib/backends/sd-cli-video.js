/**
 * ProtocolAdapter for the LOCAL stable-diffusion.cpp VIDEO sidecar
 * (`sd-cli-video` protocol): spawns `sd-cli -M vid_gen` as a child process per
 * video-generation job (H3 GGUF family: Sakura MiniMax-H3 Uncensored).
 *
 * Lifecycle mapping onto the unified GenerationBackend contract mirrors
 * sd-cli-image: create() spawns and returns a synthetic `sdcli-<uuid>` id;
 * poll() parses the same progress-bar output and settles from spool state
 * after a restart; fetch() returns the rendered MP4 bytes; cancel() SIGTERMs
 * then SIGKILLs the child.
 *
 * The argv template follows the published Sakura / sd-cli MiniMax-H3 recipe:
 * `-M vid_gen --diffusion-model <denoiser.gguf> --llm <encoder.gguf>
 * --vae <video_vae> --audio-vae <audio_vae> -p ... --cfg-scale 1.0 --steps 8
 * -W .. -H .. --video-frames .. --fps 24 --rng cpu --diffusion-fa -s .. -o out.mp4`.
 * Profile `sdcli.modelFiles` selects the quant pair per model id, so all four
 * presets (q4km / q5km / q6k / q8) share one profile and one adapter.
 * No live run has been verified in this repo yet — setup failures surface as
 * E_OFFLINE_UNAVAILABLE with the missing path or manifest entry.
 * @module
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { createWriteStream, existsSync, statSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve, sep } from 'node:path';
import { modelCapabilitiesFor, PROTOCOL_SD_CLI_VIDEO } from '../presets.js';
import { SynthError, OfflineUnavailableError, sanitizeText } from '../errors.js';
const DEFAULT_SIZE = '480x288';
const SIZE_MIN = 128;
const SIZE_MAX = 2048;
/** Bounded ring of output segments kept in memory per live process. */
const LOG_RING_MAX = 240;
/** Bytes of the log tail embedded into a failure message (sanitized). */
const LOG_TAIL_CHARS = 1200;
/** SIGKILL grace after SIGTERM when cancelling. */
const KILL_GRACE_MS = 5_000;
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
/** Parse a "WxH" or "W*H" size for video (default 480x288, 8-aligned, 128–2048). */
export function parseSdCliVideoSize(size) {
    const raw = (size && size.trim().length > 0 ? size.trim() : DEFAULT_SIZE).toLowerCase();
    const m = /^(\d{3,4})\s*[x*]\s*(\d{3,4})$/.exec(raw);
    if (!m) {
        throw new SynthError('E_REQUEST', `size must look like "480x288" (got '${size}'); sd-cli-video accepts 8-aligned sides clamped to [${SIZE_MIN}, ${SIZE_MAX}]`, 'sd-cli-video');
    }
    const clamp = (v) => Math.max(SIZE_MIN, Math.min(SIZE_MAX, Math.floor(v / 8) * 8));
    return { width: clamp(Number(m[1])), height: clamp(Number(m[2])) };
}
function numOpt(v) {
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}
/** Resolve the weight files for one model id (falls back to profile-level paths). */
export function resolveVideoFiles(profile, modelId) {
    const m = profile.modelFiles?.[modelId];
    if (m)
        return m;
    return {
        diffusionModel: profile.diffusionModel,
        ...(profile.llm ? { llm: profile.llm } : {}),
        ...(profile.vae ? { vae: profile.vae } : {}),
        ...(profile.audioVae ? { audioVae: profile.audioVae } : {}),
    };
}
const FRAME_DATA_URI_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const FRAME_MAX_BYTES = 8 * 1024 * 1024;
/** Decode ONE first/last-frame inline data URI (magic bytes must match MIME). */
function decodeVideoFrame(dataUri, backendId, role) {
    const match = FRAME_DATA_URI_RE.exec(dataUri);
    if (!match) {
        throw new SynthError('E_FRAMES', `backend '${backendId}': ${role} must be an inline data:image/jpeg|png|webp;base64,… URI`, backendId);
    }
    const mime = match[1];
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length === 0 || bytes.length > FRAME_MAX_BYTES) {
        throw new SynthError('E_FRAMES', `backend '${backendId}': ${role} decodes to ${bytes.length} bytes (allowed 1..${FRAME_MAX_BYTES})`, backendId);
    }
    if (mime === 'image/png') {
        if (!(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
            throw new SynthError('E_FRAMES', `backend '${backendId}': ${role} declares image/png but its bytes are not a PNG`, backendId);
        }
        return { bytes, ext: 'png' };
    }
    if (mime === 'image/jpeg') {
        if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) {
            throw new SynthError('E_FRAMES', `backend '${backendId}': ${role} declares image/jpeg but its bytes are not a JPEG`, backendId);
        }
        return { bytes, ext: 'jpg' };
    }
    if (bytes.subarray(0, 4).toString('latin1') !== 'RIFF' || bytes.subarray(8, 12).toString('latin1') !== 'WEBP') {
        throw new SynthError('E_FRAMES', `backend '${backendId}': ${role} declares image/webp but its bytes are not a WebP`, backendId);
    }
    return { bytes, ext: 'webp' };
}
/**
 * Build the sd-cli argv for one video generation. `-M vid_gen` is always
 * passed explicitly; output is a single MP4 written via sd-cli's FFmpeg path.
 */
export function buildSdCliVideoArgv(profile, req, outPath, framePaths = {}) {
    const files = resolveVideoFiles(profile, req.model);
    if (!files.diffusionModel) {
        throw new SynthError('E_REQUEST', `sd-cli-video has no diffusion model configured for '${req.model}'`, 'sd-cli-video');
    }
    const size = parseSdCliVideoSize(req.size);
    const steps = numOpt(req.options?.['steps']) ?? profile.steps ?? 8;
    const cfgScale = numOpt(req.options?.['cfgScale']) ?? profile.cfgScale ?? 1.0;
    const fps = Math.trunc(numOpt(req.options?.['fps']) ?? profile.fps ?? 24);
    let frames = numOpt(req.options?.['videoFrames']);
    if (frames === undefined && typeof req.durationSeconds === 'number' && Number.isFinite(req.durationSeconds)) {
        frames = Math.max(1, Math.round(req.durationSeconds * fps));
    }
    if (frames === undefined)
        frames = profile.videoFrames ?? 22;
    const rng = typeof req.options?.['rng'] === 'string' ? String(req.options['rng']) : profile.rng ?? 'cpu';
    const argv = [
        '-M', 'vid_gen',
        '--diffusion-model', files.diffusionModel,
    ];
    if (files.llm)
        argv.push('--llm', files.llm);
    if (files.vae)
        argv.push('--vae', files.vae);
    if (files.audioVae)
        argv.push('--audio-vae', files.audioVae);
    argv.push('-p', req.prompt);
    const negative = req.negativePrompt ?? profile.negativePrompt;
    if (negative && negative.length > 0)
        argv.push('-n', negative);
    argv.push('--cfg-scale', String(cfgScale));
    argv.push('--steps', String(steps));
    argv.push('-H', String(size.height), '-W', String(size.width));
    argv.push('--video-frames', String(Math.max(1, Math.trunc(frames))));
    argv.push('--fps', String(fps));
    argv.push('--rng', rng);
    if (profile.diffusionFa === true)
        argv.push('--diffusion-fa');
    if (typeof req.seed === 'number' && Number.isFinite(req.seed))
        argv.push('-s', String(Math.trunc(req.seed)));
    if (profile.offloadToCpu === true)
        argv.push('--offload-to-cpu');
    for (const extra of profile.extraArgs ?? [])
        argv.push(extra);
    // MiniMax-H3 FL2VA first/last-frame conditioning (sd-cli: -i / --end-img).
    if (framePaths.first)
        argv.push('-i', framePaths.first);
    if (framePaths.last)
        argv.push('--end-img', framePaths.last);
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
function validateSetup(cfg, profile, files) {
    const binary = profile.binary ?? 'sd-cli';
    if (!binary.includes('/') && !binary.includes('\\')) {
        const found = whichLike(binary);
        if (!found) {
            throw missing(`sd-cli binary '${binary}' not found on PATH. Install stable-diffusion.cpp (the pinned master-1248-c48ce01 build ` +
                `supports H3 vid_gen) or point SYNTHMEDIA_SDCLI_BIN / sdcli.binary at it; the release zip is in the downloads manifest.`, cfg.id);
        }
    }
    else if (!existsSync(binary)) {
        throw missing(`sd-cli binary not found at '${binary}'. Install stable-diffusion.cpp (the pinned master-1248-c48ce01 build ` +
            `supports H3 vid_gen) or point SYNTHMEDIA_SDCLI_BIN / sdcli.binary at it; the release zip is in the downloads manifest.`, cfg.id);
    }
    if (!files.diffusionModel) {
        throw missing(`backend '${cfg.id}': sdcli.diffusionModel is required (the H3 GGUF denoiser path)`, cfg.id);
    }
    for (const [label, p] of [
        ['diffusionModel', files.diffusionModel],
        ['llm', files.llm],
        ['vae', files.vae],
        ['audioVae', files.audioVae],
    ]) {
        if (p && !existsSync(p)) {
            throw missing(`sdcli.${label} not found at '${p}'. Download it via /synthmedia dl (manifest entries sakura-h3.* — ` +
                `text encoder from webmp3/Sakura-MiniMax-H3-Uncensored-GGUF, denoiser + VAEs from webmp3/Sakura-MiniMax-H3-GGUF), ` +
                `or point the sdcli profile fields at existing files — already-downloaded weights are reused as-is, never re-downloaded.`, cfg.id);
        }
    }
    return binary;
}
export function createSdCliVideoBackend(cfg, opts = {}) {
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
            outPath: join(dir, 'output.mp4'),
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
                online: false,
                protocolVerified: cfg.protocolVerified === true,
                liveVerified: cfg.liveVerified === true,
                realSubmitAllowed: cfg.blockRealSubmit !== true,
                protocol: cfg.protocol,
                modelCapabilities: modelCapabilitiesFor(PROTOCOL_SD_CLI_VIDEO, cfg.modalities, models),
            };
        },
        async create(req, signal) {
            if (req.modality !== 'video') {
                throw new SynthError('E_MODALITY', `sd-cli-video serves video generation only (got '${req.modality}')`, cfg.id);
            }
            const files = resolveVideoFiles(profile, req.model);
            const binary = validateSetup(cfg, profile, files);
            const remoteId = `sdcli-${randomUUID()}`;
            const paths = spoolPaths(remoteId);
            await mkdir(paths.dir, { recursive: true });
            // Optional first/last-frame conditioning (FL2VA). Reference images are
            // a DIFFERENT H3 mode (Ref2VA) and are refused rather than dropped.
            const framePaths = {};
            const seenRoles = new Set();
            for (const img of req.images ?? []) {
                if (!img || typeof img !== 'object')
                    continue;
                if (img.role === 'reference_image') {
                    throw new SynthError('E_REFERENCE_IMAGES', `backend '${cfg.id}': sd-cli-video (FL2VA) does not support reference_image; use a Ref2VA denoiser or omit the reference image`, cfg.id);
                }
                if (img.role !== 'first_frame' && img.role !== 'last_frame') {
                    throw new SynthError('E_FRAMES', `backend '${cfg.id}': unsupported image role '${sanitizeText(String(img.role))}'`, cfg.id);
                }
                if (seenRoles.has(img.role)) {
                    throw new SynthError('E_FRAMES', `backend '${cfg.id}': at most one ${img.role} image is accepted`, cfg.id);
                }
                seenRoles.add(img.role);
                const decoded = decodeVideoFrame(img.dataUri, cfg.id, img.role);
                const file = join(paths.dir, `${img.role === 'first_frame' ? 'frame-first' : 'frame-last'}.${decoded.ext}`);
                await writeFile(file, decoded.bytes);
                if (img.role === 'first_frame')
                    framePaths.first = file;
                else
                    framePaths.last = file;
            }
            const argv = buildSdCliVideoArgv(profile, req, paths.outPath, framePaths);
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
                        message: `sd-cli exited with code ${String(state.exitCode)} without a complete output video. log tail: ${failLogTail(state)}`,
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
            return { bytes, mimeType: 'video/mp4' };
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
//# sourceMappingURL=sd-cli-video.js.map