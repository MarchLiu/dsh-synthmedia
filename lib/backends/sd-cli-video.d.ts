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
import { type ChildProcess } from 'node:child_process';
import type { GenerationBackend, GenerationRequest } from '../types.js';
import type { BackendConfig, SdCliProfile } from '../config.js';
/** Injectable spawn seam (tests never start a real diffusion process). */
export type SdCliSpawn = (cmd: string, args: readonly string[], opts: {
    cwd: string;
}) => ChildProcess;
/** Parse a "WxH" or "W*H" size for video (default 480x288, 8-aligned, 128–2048). */
export declare function parseSdCliVideoSize(size: string | undefined): {
    width: number;
    height: number;
};
/** Resolve the weight files for one model id (falls back to profile-level paths). */
export declare function resolveVideoFiles(profile: SdCliProfile, modelId: string): {
    diffusionModel: string;
    llm?: string;
    vae?: string;
    audioVae?: string;
};
/**
 * Build the sd-cli argv for one video generation. `-M vid_gen` is always
 * passed explicitly; output is a single MP4 written via sd-cli's FFmpeg path.
 */
export declare function buildSdCliVideoArgv(profile: SdCliProfile, req: GenerationRequest, outPath: string, framePaths?: {
    first?: string;
    last?: string;
}): string[];
export declare function createSdCliVideoBackend(cfg: BackendConfig, opts?: {
    spawnFn?: SdCliSpawn;
}): GenerationBackend;
