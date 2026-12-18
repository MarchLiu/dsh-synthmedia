import type { Modality, ProtocolKind } from './types.js';
/** Canonical wire-protocol id (legacy `kind` spellings are normalised). */
export type BackendKind = ProtocolKind;
/** Official Doubao async TTS request/response tunables (all overridable). */
export interface TtsProfile {
    /** Value of the resource-id header, e.g. `seed-tts-2.0`. */
    readonly resourceId?: string;
    /** Credit-card style speaker id; required by the official submit body. */
    readonly speaker?: string;
    /** Audio container: mp3 | pcm | ogg_opus | wav (Ark default mp3; CosyVoice wav). */
    readonly format?: 'mp3' | 'pcm' | 'ogg_opus' | 'wav';
    /** Sample rate in Hz (official default 24000). */
    readonly sampleRate?: number;
    /** Body `user.uid` (non-secret account label). */
    readonly uid?: string;
    /** Header carrying the API key (official: X-Api-Key). */
    readonly apiKeyHeader?: string;
    /** Header carrying the resource id (official: X-Api-Resource-Id). */
    readonly resourceHeader?: string;
    /** Header carrying the request id (official: X-Api-Request-Id). */
    readonly requestIdHeader?: string;
}
/**
 * stable-diffusion.cpp local sidecar tunables (`sd-cli-image` protocol).
 * Paths are plain filesystem paths (absolute or cwd-relative); the binary
 * may also be a bare command name resolved through PATH at spawn time.
 * Nothing here is a credential — there is no network surface at all.
 */
export interface SdCliProfile {
    /** sd-cli binary path or bare command name (default: 'sd-cli' via PATH). */
    readonly binary?: string;
    /** GGUF diffusion model, e.g. Qwen_Image-Q4_K_M.gguf (required). */
    readonly diffusionModel: string;
    /** Text encoder GGUF (--llm), e.g. Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf. */
    readonly llm?: string;
    /** VAE safetensors (--vae), e.g. qwen_image_vae.safetensors. */
    readonly vae?: string;
    /** Sampling steps override (default 20, sd-cli default). */
    readonly steps?: number;
    /** CFG scale (default 2.5 — the Qwen Image verified value). */
    readonly cfgScale?: number;
    /**
     * Flow shift. OPTIONAL: when neither the request nor the profile sets it,
     * NO `--flow-shift` flag is emitted and sd-cli's own default (`auto`) is
     * used. Profiles whose verified recipe needs an explicit value (e.g.
     * `local-qwen-image` with 3) keep it; recipes verified without the flag
     * (Qwen-Image-2.1 Uncensored: er_sde + simple, official recommendation)
     * must not get one.
     */
    readonly flowShift?: number;
    /** Sampler id (default 'euler'). */
    readonly samplingMethod?: string;
    /**
     * Denoiser sigma scheduler (`--scheduler`), e.g. `simple`. OPTIONAL: only
     * emitted when the profile (or `req.options.scheduler`) names one, so
     * profiles verified without the flag keep sd-cli's default.
     */
    readonly scheduler?: string;
    /** Static negative prompt merged when the request omits one. */
    readonly negativePrompt?: string;
    /**
     * LoRA directory passed as `--lora-model-dir`. A relative path is resolved
     * against the diffusion model's directory (the spawn cwd is the per-run
     * spool directory, so a bare relative path would never resolve).
     */
    readonly loraModelDir?: string;
    /**
     * LoRA file name inside `loraModelDir`. When set and the prompt does not
     * already start with `<lora:`, the adapter prefixes
     * `<lora:<name>:<strength>> ` to the prompt (the sd-cli LoRA tag syntax;
     * a trailing `.safetensors` / `.gguf` / `.bin` is stripped from the tag).
     */
    readonly loraFile?: string;
    /** LoRA tag strength (default 1.0). */
    readonly loraStrength?: number;
    /**
     * Pass `--offload-to-cpu`. Default FALSE: measured on Apple Silicon unified
     * memory it is a pessimisation (+24 s and +9.3 GiB RSS on 1024²/20 steps).
     * Enable only on small-RAM machines that cannot fit the working set.
     */
    readonly offloadToCpu?: boolean;
    /** Extra verbatim argv entries appended before `-o` (escape hatch). */
    readonly extraArgs?: readonly string[];
    /**
     * Vision projector (mmproj) passed as `--llm_vision`. REQUIRED by the
     * reference-image path (`--ref-image`) on Qwen-Image-2.1: sd-cli refuses the
     * run with "missing reference image slots" when no vision weights are
     * loaded. A configured path that does not exist fails the submit with
     * `E_OFFLINE_UNAVAILABLE` (never a silent text-to-image run).
     */
    readonly visionModel?: string;
    /**
     * How a `reference_image` is wired onto argv:
     * - `'ref'` (default) → `--ref-image <file>` (+ `--llm_vision`): the model's
     *   own reference/edit conditioning — subject/style follows the image while
     *   prompt + size still drive the composition. VERIFIED locally.
     * - `'init'` → `--init-img <file> --strength <n>`: plain img2img (the
     *   COMPOSITION follows the image). Only for profiles that ask for it.
     */
    readonly referenceMode?: 'ref' | 'init';
    /**
     * `--strength` used by `referenceMode: 'init'` (sd-cli's own default is
     * 0.75, which is a NO-OP on the verified turbo recipe — the adapter always
     * passes an explicit value when an init image is used).
     */
    readonly referenceStrength?: number;
    /** Optional `--img-cfg-scale` (defaults to sd-cli's own = `--cfg-scale`). */
    readonly imageCfgScale?: number;
    /** Spool directory root for runs (default '<dataDir>/sd-cli'). */
    readonly spoolDir?: string;
    /** Video mode (sd-cli-video): standalone audio VAE (--audio-vae). */
    readonly audioVae?: string;
    /** Video mode: output fps (default 24). */
    readonly fps?: number;
    /** Video mode: default frame count when no durationSeconds is given. */
    readonly videoFrames?: number;
    /** Video mode: RNG backend (default 'cpu', as the H3 reference command). */
    readonly rng?: string;
    /** Video mode: pass --diffusion-fa (flash attention for the diffusion model). */
    readonly diffusionFa?: boolean;
    /**
     * Video mode: per-model weight paths. Each model id picks its own quant
     * pair (text encoder + denoiser + VAEs); a missing entry falls back to the
     * profile-level diffusionModel/llm/vae/audioVae fields.
     */
    readonly modelFiles?: Readonly<Record<string, {
        readonly diffusionModel: string;
        readonly llm?: string;
        readonly vae?: string;
        readonly audioVae?: string;
    }>>;
}
export interface BackendConfig {
    readonly id: string;
    /** Wire protocol; selects the adapter. */
    readonly protocol: ProtocolKind;
    /** Default model id (must be in `models`). */
    readonly model: string;
    /** Every model id routable on this profile (default `[model]`). */
    readonly models?: readonly string[];
    readonly modalities: ReadonlyArray<Modality>;
    /** Base URL, no trailing slash. */
    readonly baseUrl: string;
    /**
     * Environment variable NAME holding the credential. Read at request time
     * (through the DSH credential provider when present) and never persisted.
     */
    readonly authEnv?: string;
    /** DSH credential reference; defaults to `authEnv`. Also just a name. */
    readonly credentialRef?: string;
    readonly authStyle: 'bearer' | 'basic' | 'raw' | 'none';
    /** Header that carries the credential (default `Authorization`). */
    readonly authHeader?: string;
    /** Static, non-secret headers merged into every request. */
    readonly headers?: Readonly<Record<string, string>>;
    /**
     * Static query parameters appended to every request URL. A generic protocol
     * knob, not a provider branch: gateways that require e.g. a `GroupId` or an
     * `api-version` query parameter are configured here.
     */
    readonly queryParams?: Readonly<Record<string, string>>;
    /**
     * Default video duration when a request omits `durationSeconds` and the
     * model has no capability preset (protocols that require a duration).
     */
    readonly defaultDurationSeconds?: number;
    readonly online: boolean;
    readonly timeoutMs: number;
    /** Async-task profiles: paths relative to baseUrl. */
    readonly paths?: {
        readonly submit: string;
        /** May contain {id} for task APIs; TTS query takes the id in the body. */
        readonly status: string;
        readonly content?: string;
        readonly cancel?: string;
    };
    readonly pollIntervalMs?: number;
    /** Submit body encoding: 'json' (default) or 'multipart' (vLLM-Omni form). */
    readonly submitEncoding?: 'json' | 'multipart';
    /** HTTP method for the cancel path (vLLM-Omni uses DELETE). Default POST. */
    readonly cancelMethod?: 'POST' | 'DELETE';
    /** Send `seconds` as a JSON string (hub /v1/videos verifies with "4"). */
    readonly secondsAsString?: boolean;
    /** Optional synchronous endpoint returning raw video bytes (/v1/videos/sync). */
    readonly syncEndpoint?: string;
    /** Extra static JSON body fields merged into submit payloads. */
    readonly extraBody?: Record<string, unknown>;
    /** Wire-shape verification (official docs / harness). Gates real submission. */
    readonly protocolVerified?: boolean;
    /**
     * A REAL call against THIS deployment has succeeded. Independent of
     * `protocolVerified`; false means "documented or mocked, never called live".
     */
    readonly liveVerified?: boolean;
    /** When true create() refuses to submit anything (guard). */
    readonly blockRealSubmit?: boolean;
    /** Volcengine Ark TTS tunables (voice async API). */
    readonly tts?: TtsProfile;
    /** stable-diffusion.cpp local sidecar tunables (`sd-cli-image` protocol). */
    readonly sdcli?: SdCliProfile;
}
export interface SynthMediaConfig {
    readonly outputDir: string;
    readonly backends: Readonly<Record<string, BackendConfig>>;
    readonly defaultTimeoutMs: number;
}
export declare const OUTPUT_DIR_ENV = "SYNTHMEDIA_OUTPUT_DIR";
/** Environment variable names documented in the README (names only). */
export declare const ENV_DOC: {
    readonly zgciApiKey: "SYNTHMEDIA_ZGCI_API_KEY";
    readonly bzaApiKey: "SYNTHMEDIA_BZA_API_KEY";
    readonly bzaBaseUrl: "SYNTHMEDIA_BZA_BASE_URL";
    readonly minimaxApiKey: "MINIMAX_API_KEY";
    readonly minimaxApiKeyEnv: "SYNTHMEDIA_MINIMAX_API_KEY_ENV";
    readonly minimaxBaseUrl: "SYNTHMEDIA_MINIMAX_BASE_URL";
    readonly minimaxModels: "SYNTHMEDIA_MINIMAX_MODELS";
    readonly minimaxModel: "SYNTHMEDIA_MINIMAX_MODEL";
    readonly minimaxRelayApiKey: "SYNTHMEDIA_MINIMAX_RELAY_API_KEY";
    readonly minimaxRelayBaseUrl: "SYNTHMEDIA_MINIMAX_RELAY_BASE_URL";
    readonly dashscopeApiKey: "SYNTHMEDIA_DASHSCOPE_API_KEY";
    readonly dashscopeApiKeyEnv: "SYNTHMEDIA_DASHSCOPE_API_KEY_ENV";
    readonly dashscopeBaseUrl: "SYNTHMEDIA_DASHSCOPE_BASE_URL";
    readonly dashscopeVideoModels: "SYNTHMEDIA_DASHSCOPE_VIDEO_MODELS";
    readonly dashscopeVideoModel: "SYNTHMEDIA_DASHSCOPE_VIDEO_MODEL";
    readonly dashscopeImageModels: "SYNTHMEDIA_DASHSCOPE_IMAGE_MODELS";
    readonly dashscopeImageModel: "SYNTHMEDIA_DASHSCOPE_IMAGE_MODEL";
    readonly geminiApiKey: "SYNTHMEDIA_GEMINI_API_KEY";
    readonly geminiApiKeyEnv: "SYNTHMEDIA_GEMINI_API_KEY_ENV";
    readonly geminiBaseUrl: "SYNTHMEDIA_GEMINI_BASE_URL";
    readonly geminiImageModels: "SYNTHMEDIA_GEMINI_IMAGE_MODELS";
    readonly geminiImageModel: "SYNTHMEDIA_GEMINI_IMAGE_MODEL";
    readonly geminiVideoModels: "SYNTHMEDIA_GEMINI_VIDEO_MODELS";
    readonly geminiVideoModel: "SYNTHMEDIA_GEMINI_VIDEO_MODEL";
    readonly openaiApiKey: "SYNTHMEDIA_OPENAI_API_KEY";
    readonly openaiApiKeyEnv: "SYNTHMEDIA_OPENAI_API_KEY_ENV";
    readonly openaiBaseUrl: "SYNTHMEDIA_OPENAI_BASE_URL";
    readonly openaiImageModels: "SYNTHMEDIA_OPENAI_IMAGE_MODELS";
    readonly openaiImageModel: "SYNTHMEDIA_OPENAI_IMAGE_MODEL";
    readonly localH3Auth: "SYNTHMEDIA_LOCAL_H3_AUTH";
    readonly localH3BaseUrl: "SYNTHMEDIA_LOCAL_H3_BASE_URL";
    readonly localH3SidecarBaseUrl: "SYNTHMEDIA_LOCAL_H3_SIDECAR_BASE_URL";
    readonly sdCliBin: "SYNTHMEDIA_SDCLI_BIN";
    readonly sdCliDiffusionModel: "SYNTHMEDIA_SDCLI_DIFFUSION_MODEL";
    readonly sdCliLlm: "SYNTHMEDIA_SDCLI_LLM";
    readonly sdCliVae: "SYNTHMEDIA_SDCLI_VAE";
    readonly sdCliVision: "SYNTHMEDIA_SDCLI_VISION";
    readonly sdCliSpoolDir: "SYNTHMEDIA_SDCLI_SPOOL_DIR";
    readonly sdCliOffloadToCpu: "SYNTHMEDIA_SDCLI_OFFLOAD_TO_CPU";
    readonly qwenUncensoredDir: "SYNTHMEDIA_QWEN_UNCENSORED_DIR";
    readonly qwenUncensoredDiffusionModel: "SYNTHMEDIA_QWEN_UNCENSORED_DIFFUSION_MODEL";
    readonly qwenUncensoredLlm: "SYNTHMEDIA_QWEN_UNCENSORED_LLM";
    readonly qwenUncensoredVae: "SYNTHMEDIA_QWEN_UNCENSORED_VAE";
    readonly qwenUncensoredVision: "SYNTHMEDIA_QWEN_UNCENSORED_VISION";
    readonly qwenUncensoredLora4Dir: "SYNTHMEDIA_QWEN_UNCENSORED_LORA4_DIR";
    readonly qwenUncensoredLora8Dir: "SYNTHMEDIA_QWEN_UNCENSORED_LORA8_DIR";
    readonly outputDir: "SYNTHMEDIA_OUTPUT_DIR";
};
/**
 * Default binary + weight paths for the LOCAL Qwen-Image-2.1 Uncensored
 * (ChatR Labs Omni) set. Everything is an ABSOLUTE path: the sd-cli adapter
 * spawns with the per-run spool directory as cwd, so the relative paths used
 * by the bench scripts (cwd = `models-uncensored`) would not resolve.
 *
 * Overrides are dedicated environment variables (names only) so they can
 * never move the existing `local-qwen-image` weights
 * (`SYNTHMEDIA_SDCLI_DIFFUSION_MODEL` / `_LLM` / `_VAE`).
 *
 * Vision projector (mmproj) resolution: the dedicated
 * `SYNTHMEDIA_QWEN_UNCENSORED_VISION` wins; the generic
 * `SYNTHMEDIA_SDCLI_VISION` is the fallback; with neither set the default
 * path under the uncensored set is used only when that file exists. The
 * generic variable never reaches `local-qwen-image` (that profile carries no
 * `visionModel`).
 *
 * `env` / `root` / `exists` are injectable for tests only; production calls
 * use `process.env`, `repoRoot()` and `existsSync`.
 */
export declare function uncensoredDefaults(opts?: {
    readonly env?: Record<string, string | undefined>;
    readonly root?: string;
    readonly exists?: (path: string) => boolean;
}): {
    binary: string;
    diffusionModel: string;
    llm: string;
    vae: string;
    vision: string | undefined;
    lora4Dir: string;
    lora8Dir: string;
};
/** Resolved defaults of the built-in `local-qwen-image` profile. */
export interface LocalQwenDefaults {
    readonly binary: string;
    readonly diffusionModel: string;
    readonly llm: string;
    readonly vae: string;
}
/**
 * Binary + weight defaults of the built-in `local-qwen-image` profile.
 *
 * Resolution order — no download, no network, no cwd dependence for the
 * bench fallback (`repoRoot()` is derived from this module's own URL):
 *   1. the documented environment variable — always wins, even for an
 *      existing file (identical to the previous `process.env[…] ?? default`);
 *   2. the plugin's own download directory — when the file EXISTS the
 *      previous default path is kept verbatim;
 *   3. a file that already sits inside this checkout's bench directory — used
 *      only when it exists;
 *   4. the previous default path, so a missing weight still fails at submit
 *      with `E_OFFLINE_UNAVAILABLE` instead of pointing somewhere random.
 *
 * `env` / `root` / `exists` are injectable for tests only; production calls
 * use `process.env`, `repoRoot()` and `existsSync`.
 */
export declare function resolveLocalQwenDefaults(opts: {
    readonly dataDir: string;
    readonly env?: Record<string, string | undefined>;
    readonly root?: string;
    readonly exists?: (path: string) => boolean;
}): LocalQwenDefaults;
/**
 * Normalise a configured protocol id. Accepts the canonical ids plus the
 * legacy spellings used by earlier versions (`ark`, `task-api`,
 * `openai-compatible`). Unknown ids are a hard configuration error — never a
 * silent guess.
 */
export declare function normalizeProtocol(value: unknown, id?: string): ProtocolKind;
/**
 * Default ProviderProfiles. Every value is an example that a user overrides
 * through config/env — nothing here is required by the protocol adapters.
 */
export declare function defaultConfig(overrides?: Record<string, unknown>): SynthMediaConfig;
/** Validate one profile; throws SynthError('E_CONFIG') on problems. */
export declare function validateBackend(b: BackendConfig): void;
/** Resolve config with overrides; used by apply() and tests. */
export declare function resolveConfig(config?: Record<string, unknown>): SynthMediaConfig;
