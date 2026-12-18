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
import { type ChildProcess } from 'node:child_process';
import type { GenerationBackend, GenerationRequest } from '../types.js';
import type { BackendConfig, SdCliProfile } from '../config.js';
/** Injectable spawn seam (tests never start a real diffusion process). */
export type SdCliSpawn = (cmd: string, args: readonly string[], opts: {
    cwd: string;
}) => ChildProcess;
/** Parse a "WxH" or "W*H" size with sd-cli-safe clamping (8-aligned, 256–2048). */
export declare function parseSdCliSize(size: string | undefined): {
    width: number;
    height: number;
};
/**
 * Absolute `--lora-model-dir` value. A relative profile path resolves against
 * the diffusion model's directory (weights live next to their LoRAs); the
 * child is spawned with the per-run spool directory as cwd, so a bare
 * relative path would never resolve there.
 */
export declare function resolveLoraModelDir(profile: SdCliProfile): string | undefined;
/**
 * Build the sd-cli argv for one generation. Order is stable so tests assert
 * exact templates; the mode is sd-cli's default `img_gen` (never passed
 * explicitly, and never user-controllable — this adapter is image-only).
 */
export declare function buildSdCliArgv(profile: SdCliProfile, req: GenerationRequest, outPath: string, referencePaths?: readonly string[]): string[];
export declare function createSdCliImageBackend(cfg: BackendConfig, opts?: {
    spawnFn?: SdCliSpawn;
}): GenerationBackend;
