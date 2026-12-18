/**
 * ProviderProfile layer: connection + deployment configuration. A profile
 * says WHERE a protocol is spoken (baseURL), HOW it is authenticated (an
 * environment-variable name or a DSH credential reference — never a value),
 * WHICH paths and timeouts apply, and WHICH model ids it serves. It contains
 * no provider-specific branching: the protocol id selects the adapter, the
 * profile only parameterises it.
 *
 * Defaults below are PRESETS (examples), not special cases:
 * - zgci-h3            → openai-video-compatible `/v1/videos` (hub.zgci.org, third-party relay)
 * - minimax-official   → minimax-video-compatible `/v2/video_generation` (api.minimax.io)
 * - minimax-relay      → minimax-video-compatible (third-party relay; blocked until verified)
 * - local-h3-sidecar   → openai-video-compatible (vLLM-Omni / SGLang)
 * - local-h3           → videogen-task-api (PhotoStory intranet videogen)
 * - bza-*              → volcengine-ark-compatible (Seedance/Seedream/Seed TTS)
 *
 * Secrets are NEVER stored here. `authEnv` / `credentialRef` hold NAMES that
 * are resolved per call through the host credential provider or process.env.
 * @module
 */
import { SynthError } from './errors.js';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Modality, ProtocolKind } from './types.js';
import {
  PROTOCOL_ARK,
  PROTOCOL_MINIMAX_VIDEO,
  PROTOCOL_OPENAI_CHAT,
  PROTOCOL_OPENAI_VIDEO,
  PROTOCOL_VIDEOGEN,
  PROTOCOL_DASHSCOPE_WAN,
  PROTOCOL_GOOGLE_GENMEDIA,
  PROTOCOL_OPENAI_IMAGES,
  PROTOCOL_OPENAI_AUDIO_SPEECH,
  PROTOCOL_SD_CLI_IMAGE,
  PROTOCOL_SD_CLI_VIDEO,
  PROTOCOLS,
  LEGACY_PROTOCOL_ALIASES,
  presetModels,
} from './presets.js';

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

export const OUTPUT_DIR_ENV = 'SYNTHMEDIA_OUTPUT_DIR';

/** Environment variable names documented in the README (names only). */
export const ENV_DOC = {
  zgciApiKey: 'SYNTHMEDIA_ZGCI_API_KEY',
  bzaApiKey: 'SYNTHMEDIA_BZA_API_KEY',
  bzaBaseUrl: 'SYNTHMEDIA_BZA_BASE_URL',
  minimaxApiKey: 'MINIMAX_API_KEY',
  minimaxApiKeyEnv: 'SYNTHMEDIA_MINIMAX_API_KEY_ENV',
  minimaxBaseUrl: 'SYNTHMEDIA_MINIMAX_BASE_URL',
  minimaxModels: 'SYNTHMEDIA_MINIMAX_MODELS',
  minimaxModel: 'SYNTHMEDIA_MINIMAX_MODEL',
  minimaxRelayApiKey: 'SYNTHMEDIA_MINIMAX_RELAY_API_KEY',
  minimaxRelayBaseUrl: 'SYNTHMEDIA_MINIMAX_RELAY_BASE_URL',
  dashscopeApiKey: 'SYNTHMEDIA_DASHSCOPE_API_KEY',
  dashscopeApiKeyEnv: 'SYNTHMEDIA_DASHSCOPE_API_KEY_ENV',
  dashscopeBaseUrl: 'SYNTHMEDIA_DASHSCOPE_BASE_URL',
  dashscopeVideoModels: 'SYNTHMEDIA_DASHSCOPE_VIDEO_MODELS',
  dashscopeVideoModel: 'SYNTHMEDIA_DASHSCOPE_VIDEO_MODEL',
  dashscopeImageModels: 'SYNTHMEDIA_DASHSCOPE_IMAGE_MODELS',
  dashscopeImageModel: 'SYNTHMEDIA_DASHSCOPE_IMAGE_MODEL',
  geminiApiKey: 'SYNTHMEDIA_GEMINI_API_KEY',
  geminiApiKeyEnv: 'SYNTHMEDIA_GEMINI_API_KEY_ENV',
  geminiBaseUrl: 'SYNTHMEDIA_GEMINI_BASE_URL',
  geminiImageModels: 'SYNTHMEDIA_GEMINI_IMAGE_MODELS',
  geminiImageModel: 'SYNTHMEDIA_GEMINI_IMAGE_MODEL',
  geminiVideoModels: 'SYNTHMEDIA_GEMINI_VIDEO_MODELS',
  geminiVideoModel: 'SYNTHMEDIA_GEMINI_VIDEO_MODEL',
  openaiApiKey: 'SYNTHMEDIA_OPENAI_API_KEY',
  openaiApiKeyEnv: 'SYNTHMEDIA_OPENAI_API_KEY_ENV',
  openaiBaseUrl: 'SYNTHMEDIA_OPENAI_BASE_URL',
  openaiImageModels: 'SYNTHMEDIA_OPENAI_IMAGE_MODELS',
  openaiImageModel: 'SYNTHMEDIA_OPENAI_IMAGE_MODEL',
  localH3Auth: 'SYNTHMEDIA_LOCAL_H3_AUTH',
  localH3BaseUrl: 'SYNTHMEDIA_LOCAL_H3_BASE_URL',
  localH3SidecarBaseUrl: 'SYNTHMEDIA_LOCAL_H3_SIDECAR_BASE_URL',
  sdCliBin: 'SYNTHMEDIA_SDCLI_BIN',
  sdCliDiffusionModel: 'SYNTHMEDIA_SDCLI_DIFFUSION_MODEL',
  sdCliLlm: 'SYNTHMEDIA_SDCLI_LLM',
  sdCliVae: 'SYNTHMEDIA_SDCLI_VAE',
  sdCliVision: 'SYNTHMEDIA_SDCLI_VISION',
  sdCliSpoolDir: 'SYNTHMEDIA_SDCLI_SPOOL_DIR',
  sdCliOffloadToCpu: 'SYNTHMEDIA_SDCLI_OFFLOAD_TO_CPU',
  qwenUncensoredDir: 'SYNTHMEDIA_QWEN_UNCENSORED_DIR',
  qwenUncensoredDiffusionModel: 'SYNTHMEDIA_QWEN_UNCENSORED_DIFFUSION_MODEL',
  qwenUncensoredLlm: 'SYNTHMEDIA_QWEN_UNCENSORED_LLM',
  qwenUncensoredVae: 'SYNTHMEDIA_QWEN_UNCENSORED_VAE',
  qwenUncensoredVision: 'SYNTHMEDIA_QWEN_UNCENSORED_VISION',
  qwenUncensoredLora4Dir: 'SYNTHMEDIA_QWEN_UNCENSORED_LORA4_DIR',
  qwenUncensoredLora8Dir: 'SYNTHMEDIA_QWEN_UNCENSORED_LORA8_DIR',
  outputDir: OUTPUT_DIR_ENV,
} as const;

function num(v: unknown, dflt: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : dflt;
}

function str(v: unknown, dflt: string): string {
  return typeof v === 'string' && v.length > 0 ? v : dflt;
}

function csvModels(value: string | undefined, dflt: string[]): string[] {
  if (!value) return dflt;
  const parsed = value.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  return parsed.length > 0 ? parsed : dflt;
}

function normalizeBase(v: unknown, id: string): string {
  if (typeof v !== 'string' || v.length === 0) {
    throw new SynthError('E_CONFIG', `backend '${id}': baseUrl is required`, 'config');
  }
  if (!/^https?:\/\//.test(v)) {
    throw new SynthError('E_CONFIG', `backend '${id}': baseUrl must be http(s)`, 'config');
  }
  return v.replace(/\/+$/, '');
}

/**
 * Repository root of THIS plugin, derived from the module's own URL
 * (`src/config.ts` in sources, `lib/config.js` when built) — never from
 * `process.cwd()`, because the sd-cli adapter spawns children with the
 * per-run spool directory as cwd and the host may run from anywhere.
 */
function repoRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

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
export function uncensoredDefaults(opts: {
  readonly env?: Record<string, string | undefined>;
  readonly root?: string;
  readonly exists?: (path: string) => boolean;
} = {}): {
  binary: string;
  diffusionModel: string;
  llm: string;
  vae: string;
  vision: string | undefined;
  lora4Dir: string;
  lora8Dir: string;
} {
  const env = opts.env ?? process.env;
  const root = opts.root ?? repoRoot();
  const exists = opts.exists ?? ((p: string): boolean => existsSync(p));
  const dir = str(
    env[ENV_DOC.qwenUncensoredDir],
    join(root, '.bench-qwen-image', 'models-uncensored'),
  );
  const bundledBin = join(root, '.bench-qwen-image', 'sd-dist', 'sd-cli');
  // The Qwen3-VL vision projector (mmproj). It is only a DEFAULT when the file
  // is really there: a reference-image submit without vision weights would
  // otherwise point at a missing file.
  const visionDefault = join(dir, 'qwen3vl-gguf', 'mmproj-Qwen3VL-8B-Instruct-F16.gguf');
  // Dedicated variable first, generic sd-cli variable as fallback.
  const visionFromEnv = env[ENV_DOC.qwenUncensoredVision] ?? env[ENV_DOC.sdCliVision];
  return {
    // A bare `sd-cli` (PATH) is the fallback when this checkout carries no
    // verified binary; validateSetup reports E_OFFLINE_UNAVAILABLE on submit.
    binary: env[ENV_DOC.sdCliBin] ?? (exists(bundledBin) ? bundledBin : 'sd-cli'),
    diffusionModel: str(
      env[ENV_DOC.qwenUncensoredDiffusionModel],
      join(dir, 'chatrlabs-omni', 'qwen-image-2.1-step90000-Q4_K_M.gguf'),
    ),
    llm: str(
      env[ENV_DOC.qwenUncensoredLlm],
      join(dir, 'qwen3vl-gguf', 'Qwen3VL-8B-Instruct-Q4_K_M.gguf'),
    ),
    vae: str(
      env[ENV_DOC.qwenUncensoredVae],
      join(dir, 'vae', 'comfy', 'qwen_image_2.1_vae_bf16.safetensors'),
    ),
    vision: visionFromEnv !== undefined
      ? visionFromEnv
      : (exists(visionDefault) ? visionDefault : undefined),
    lora4Dir: str(env[ENV_DOC.qwenUncensoredLora4Dir], join(dir, 'chatrlabs-omni')),
    lora8Dir: str(env[ENV_DOC.qwenUncensoredLora8Dir], join(dir, 'chatrlabs-lora')),
  };
}

/**
 * Files this checkout already carries for the OFFICIAL Qwen Image recipe
 * (`.bench-qwen-image/…`): the pinned sd-cli build and the QuantStack
 * Q4_K_M weights the downloads manifest targets. Used ONLY as a fallback when
 * the file exists — never downloaded, never a network call.
 */
const LOCAL_QWEN_BENCH_FILES = {
  binary: ['.bench-qwen-image', 'sd-dist', 'sd-cli'],
  diffusionModel: ['.bench-qwen-image', 'models', 'Qwen_Image-Q4_K_M.gguf'],
  llm: ['.bench-qwen-image', 'models', 'Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf'],
  vae: ['.bench-qwen-image', 'models', 'qwen_image_vae.safetensors'],
} as const;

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
export function resolveLocalQwenDefaults(opts: {
  readonly dataDir: string;
  readonly env?: Record<string, string | undefined>;
  readonly root?: string;
  readonly exists?: (path: string) => boolean;
}): LocalQwenDefaults {
  const env = opts.env ?? process.env;
  const root = opts.root ?? repoRoot();
  const exists = opts.exists ?? ((p: string): boolean => existsSync(p));
  const dl = `${opts.dataDir.replace(/\/+$/, '')}/downloads`;
  const bench = (parts: readonly string[]): string => join(root, ...parts);
  const weight = (envName: string, download: string, parts: readonly string[]): string => {
    const fromEnv = env[envName];
    if (fromEnv !== undefined) return fromEnv;
    if (exists(download)) return download;
    const inBench = bench(parts);
    return exists(inBench) ? inBench : download;
  };
  const binaryFromEnv = env[ENV_DOC.sdCliBin];
  const bundledBin = bench(LOCAL_QWEN_BENCH_FILES.binary);
  return {
    binary: binaryFromEnv !== undefined ? binaryFromEnv : (exists(bundledBin) ? bundledBin : 'sd-cli'),
    diffusionModel: weight(
      ENV_DOC.sdCliDiffusionModel,
      `${dl}/qwen-image.diffusion-q4km.gguf.bin`,
      LOCAL_QWEN_BENCH_FILES.diffusionModel,
    ),
    llm: weight(
      ENV_DOC.sdCliLlm,
      `${dl}/qwen-image.textenc-qwen25vl-q4km.gguf.bin`,
      LOCAL_QWEN_BENCH_FILES.llm,
    ),
    vae: weight(
      ENV_DOC.sdCliVae,
      `${dl}/qwen-image.vae.safetensors.bin`,
      LOCAL_QWEN_BENCH_FILES.vae,
    ),
  };
}

/**
 * Normalise a configured protocol id. Accepts the canonical ids plus the
 * legacy spellings used by earlier versions (`ark`, `task-api`,
 * `openai-compatible`). Unknown ids are a hard configuration error — never a
 * silent guess.
 */
export function normalizeProtocol(value: unknown, id = 'config'): ProtocolKind {
  if (typeof value === 'string') {
    if ((PROTOCOLS as readonly string[]).includes(value)) return value as ProtocolKind;
    const alias = LEGACY_PROTOCOL_ALIASES[value];
    if (alias) return alias;
  }
  throw new SynthError(
    'E_CONFIG',
    `backend '${id}': unknown protocol '${String(value)}'; supported: ${PROTOCOLS.join(', ')}`,
    'config',
  );
}

/**
 * Default ProviderProfiles. Every value is an example that a user overrides
 * through config/env — nothing here is required by the protocol adapters.
 */
export function defaultConfig(overrides: Record<string, unknown> = {}): SynthMediaConfig {
  const raw = overrides.backends as Record<string, Record<string, unknown>> | undefined;

  const seedanceModels = csvModels(
    process.env['SYNTHMEDIA_BZA_SEEDANCE_MODELS'],
    presetModels(PROTOCOL_ARK, 'video'),
  );
  const seedreamModels = csvModels(
    process.env['SYNTHMEDIA_BZA_SEEDREAM_MODELS'],
    presetModels(PROTOCOL_ARK, 'image'),
  );
  const ttsModels = csvModels(
    process.env['SYNTHMEDIA_BZA_TTS_MODELS'],
    presetModels(PROTOCOL_ARK, 'audio'),
  );
  const hubTtsModels = csvModels(
    process.env['SYNTHMEDIA_HUB_TTS_MODELS'],
    presetModels(PROTOCOL_OPENAI_AUDIO_SPEECH, 'audio'),
  );
  const minimaxModels = csvModels(
    process.env[ENV_DOC.minimaxModels],
    presetModels(PROTOCOL_MINIMAX_VIDEO, 'video'),
  );
  const dashVideoModels = csvModels(
    process.env[ENV_DOC.dashscopeVideoModels],
    presetModels(PROTOCOL_DASHSCOPE_WAN, 'video'),
  );
  const dashImageModels = csvModels(
    process.env[ENV_DOC.dashscopeImageModels],
    presetModels(PROTOCOL_DASHSCOPE_WAN, 'image'),
  );
  const geminiImageModels = csvModels(
    process.env[ENV_DOC.geminiImageModels],
    presetModels(PROTOCOL_GOOGLE_GENMEDIA, 'image'),
  );
  const geminiVideoModels = csvModels(
    process.env[ENV_DOC.geminiVideoModels],
    presetModels(PROTOCOL_GOOGLE_GENMEDIA, 'video'),
  );
  const openaiImageModels = csvModels(
    process.env[ENV_DOC.openaiImageModels],
    presetModels(PROTOCOL_OPENAI_IMAGES, 'image'),
  );

  const backends: Record<string, BackendConfig> = {
    'local-h3': {
      id: 'local-h3',
      protocol: PROTOCOL_VIDEOGEN,
      model: 'minimax-h3',
      models: ['minimax-h3'],
      modalities: ['video'],
      baseUrl: normalizeBase(
        process.env[ENV_DOC.localH3BaseUrl] ?? 'http://127.0.0.1:8791',
        'local-h3',
      ),
      authEnv: ENV_DOC.localH3Auth,
      authStyle: 'basic',
      online: false,
      protocolVerified: true, // verified against PhotoStory utils/videogen.py
      liveVerified: false, // no instance deployed here; mock contract tests only
      timeoutMs: 1_800_000,
      pollIntervalMs: 10_000,
      paths: {
        submit: '/v1/videogen',
        status: '/v1/videogen/{id}',
        content: '/v1/videogen/{id}/content',
        cancel: '/v1/videogen/{id}/cancel',
      },
      ...(raw?.['local-h3'] ?? {}),
    },
    'local-h3-sidecar': {
      id: 'local-h3-sidecar',
      protocol: PROTOCOL_OPENAI_VIDEO,
      model: str(process.env['SYNTHMEDIA_LOCAL_H3_SIDECAR_MODEL'], 'minimax-h3'),
      models: [str(process.env['SYNTHMEDIA_LOCAL_H3_SIDECAR_MODEL'], 'minimax-h3')],
      modalities: ['video'],
      baseUrl: normalizeBase(
        process.env[ENV_DOC.localH3SidecarBaseUrl] ?? 'http://127.0.0.1:8000',
        'local-h3-sidecar',
      ),
      authEnv: ENV_DOC.localH3Auth,
      authStyle: 'none',
      online: false,
      protocolVerified: true, // official vLLM-Omni videos_api.md shape
      liveVerified: false, // never deployed here; mock contract tests only
      timeoutMs: 1_800_000,
      pollIntervalMs: 5_000,
      submitEncoding: 'multipart',
      cancelMethod: 'DELETE',
      syncEndpoint: '/v1/videos/sync',
      paths: {
        submit: '/v1/videos',
        status: '/v1/videos/{id}',
        content: '/v1/videos/{id}/content',
        cancel: '/v1/videos/{id}',
      },
      ...(raw?.['local-h3-sidecar'] ?? {}),
    },
    // ---- Qwen Image on the LOCAL stable-diffusion.cpp sidecar (process
    // adapter, no network). Verified end-to-end on Apple M3 Max/128 GiB
    // 2026-12-16 against sd release master-1248-c48ce01 (commit
    // c48ce0100162b7ee95638844b5d21602b5f7f4fc, Metal): 1024x1024/20 steps ≈
    // 423 s, peak RSS ≈ 15.5 GiB. Weight paths default to the downloads
    // manifest targets (<dataDir>/downloads/qwen-image.*.bin) and every one
    // is overridable by env (names only) or the sdcli profile fields —
    // already-downloaded weights are reused verbatim, never re-downloaded.
    // baseUrl is an unused placeholder: this protocol spawns a process.
    'local-qwen-image': (() => {
      const dataDir = str(overrides.dataDir, 'synthmedia-data');
      // env → an existing download-directory file → an existing file in this
      // checkout's bench directory → the previous default path.
      const d = resolveLocalQwenDefaults({ dataDir });
      return {
        id: 'local-qwen-image',
        protocol: PROTOCOL_SD_CLI_IMAGE,
        model: 'qwen-image',
        models: ['qwen-image'],
        modalities: ['image'],
        baseUrl: 'http://127.0.0.1', // unused placeholder — no network surface
        authStyle: 'none',
        online: false,
        timeoutMs: 1_800_000,
        pollIntervalMs: 3_000,
        // protocolVerified/liveVerified: argv template + full pipeline proven
        // live on the pinned sd build (see the comment above; the run took the
        // exact flags this profile generates, minus -v).
        protocolVerified: true,
        liveVerified: true,
        sdcli: {
          binary: d.binary,
          diffusionModel: d.diffusionModel,
          llm: d.llm,
          vae: d.vae,
          spoolDir: process.env[ENV_DOC.sdCliSpoolDir] ?? `${dataDir.replace(/\/+$/, '')}/sd-cli`,
          offloadToCpu: process.env[ENV_DOC.sdCliOffloadToCpu] === '1',
          steps: 20,
          cfgScale: 2.5,
          flowShift: 3,
          samplingMethod: 'euler',
        },
        ...(raw?.['local-qwen-image'] ?? {}),
      } as BackendConfig;
    })(),
    // ---- Qwen-Image-2.1 Uncensored (ChatR Labs Omni) on the SAME local
    // stable-diffusion.cpp sidecar (`sd-cli-image`, process adapter, no
    // network, no credential). Three built-in profiles = three VERIFIED
    // workflows, each with its own model id so the workbench can offer them
    // as explicit choices:
    //   local-qwen-image-uncensored         → official recipe: 35 steps,
    //       CFG 5.0, er_sde + simple, negative prompt " " (single space)
    //   local-qwen-image-uncensored-turbo4  → 4-step Turbo LoRA, CFG 1.0
    //   local-qwen-image-uncensored-turbo8  → 8-step Turbo LoRA, CFG 1.0
    // None of them passes `--flow-shift` (sd-cli default `auto` is what the
    // verified runs used) and none uses `--offload-to-cpu`.
    // Measured on Apple M3 Max / 128 GiB, sd master-1248-c48ce01 (Metal):
    // 512² turbo4 18.1 s, 512² turbo8 27.9 s, 512² main-35 176.6 s (throttled;
    // ≈107 s cold), 1024² turbo4 43.8 s, 1024² turbo8 98.5 s, 1024² main-35
    // 859.5 s (throttled; ≈529 s cold) — hence timeoutMs 40 min.
    // ONE reference image per request is supported (locally verified
    // 2026-12-18): `--ref-image <file> --llm_vision <Qwen3-VL mmproj>`, i.e.
    // `sdcli.visionModel` + the `referenceImages` capability of the three
    // presets. sd-cli refuses `--ref-image` without vision weights, so a
    // deployment without the mmproj can never silently degrade a reference
    // submit into a text-only run.
    ...(() => {
      const d = uncensoredDefaults();
      const dataDir = str(overrides.dataDir, 'synthmedia-data');
      const spoolDir = process.env[ENV_DOC.sdCliSpoolDir] ?? `${dataDir.replace(/\/+$/, '')}/sd-cli`;
      const profile = (id: string, model: string, sdcli: SdCliProfile): BackendConfig => ({
        id,
        protocol: PROTOCOL_SD_CLI_IMAGE,
        model,
        models: [model],
        modalities: ['image'],
        baseUrl: 'http://127.0.0.1', // unused placeholder — no network surface
        authStyle: 'none',
        online: false,
        timeoutMs: 2_400_000,
        pollIntervalMs: 3_000,
        protocolVerified: true,
        // A real local run through this exact argv template succeeded on the
        // pinned sd build (see README + .bench-qwen-image/models-uncensored).
        liveVerified: true,
        sdcli,
        ...(raw?.[id] ?? {}),
      } as BackendConfig);
      return {
        'local-qwen-image-uncensored': profile('local-qwen-image-uncensored', 'qwen-image-2.1-uncensored', {
          binary: d.binary,
          diffusionModel: d.diffusionModel,
          llm: d.llm,
          vae: d.vae,
          ...(d.vision !== undefined ? { visionModel: d.vision } : {}),
          spoolDir,
          steps: 35,
          cfgScale: 5.0,
          samplingMethod: 'er_sde',
          scheduler: 'simple',
          negativePrompt: ' ',
        }),
        'local-qwen-image-uncensored-turbo4': profile('local-qwen-image-uncensored-turbo4', 'qwen-image-2.1-uncensored-turbo4', {
          binary: d.binary,
          diffusionModel: d.diffusionModel,
          llm: d.llm,
          vae: d.vae,
          ...(d.vision !== undefined ? { visionModel: d.vision } : {}),
          spoolDir,
          steps: 4,
          cfgScale: 1.0,
          samplingMethod: 'er_sde',
          scheduler: 'simple',
          loraModelDir: d.lora4Dir,
          loraFile: 'chatrlabs-omni-turbo-4step-fp32.safetensors',
          loraStrength: 1.0,
        }),
        'local-qwen-image-uncensored-turbo8': profile('local-qwen-image-uncensored-turbo8', 'qwen-image-2.1-uncensored-turbo8', {
          binary: d.binary,
          diffusionModel: d.diffusionModel,
          llm: d.llm,
          vae: d.vae,
          ...(d.vision !== undefined ? { visionModel: d.vision } : {}),
          spoolDir,
          steps: 8,
          cfgScale: 1.0,
          samplingMethod: 'er_sde',
          scheduler: 'simple',
          loraModelDir: d.lora8Dir,
          loraFile: 'chatrlabs-omni-turbo-8step-fp32.safetensors',
          loraStrength: 1.0,
        }),
      };
    })(),
    // ---- Sakura MiniMax-H3 Uncensored GGUF on the LOCAL stable-diffusion.cpp
    // video sidecar (`sd-cli -M vid_gen`, process adapter, no network).
    // Optional built-in community model: uncensored text encoder from
    // webmp3/Sakura-MiniMax-H3-Uncensored-GGUF paired quant-for-quant with the
    // pruned FL2VA GGUF denoiser + VAEs from webmp3/Sakura-MiniMax-H3-GGUF.
    // Weight paths default to the downloads manifest targets
    // (<dataDir>/downloads/sakura-h3.*.bin); all four quant presets are
    // selectable via the profile's models list. No live run has been performed
    // in this repo yet => liveVerified=false; the argv template follows the
    // model card's verified sd-cli vid_gen recipe.
    'local-h3-sakura': (() => {
      // Absolute: sd-cli is spawned with the per-run spool directory as cwd,
      // so relative weight paths would fail even after validateSetup passes.
      const dataDir = resolve(str(overrides.dataDir, 'synthmedia-data'));
      const dl = `${dataDir.replace(/\/+$/, '')}/downloads`;
      const variant = (q: 'q4km' | 'q5km' | 'q6k' | 'q8') => ({
        diffusionModel: `${dl}/sakura-h3.fl2va-${q}.gguf.bin`,
        llm: `${dl}/sakura-h3.textenc-uncensored-${q}.gguf.bin`,
        vae: `${dl}/sakura-h3.video-vae.safetensors.bin`,
        audioVae: `${dl}/sakura-h3.audio-vae.safetensors.bin`,
      });
      const variants = {
        'sakura-minimax-h3-uncensored-q4km': variant('q4km'),
        'sakura-minimax-h3-uncensored-q5km': variant('q5km'),
        'sakura-minimax-h3-uncensored-q6k': variant('q6k'),
        'sakura-minimax-h3-uncensored-q8': variant('q8'),
      };
      const models = Object.keys(variants);
      return {
        id: 'local-h3-sakura',
        protocol: PROTOCOL_SD_CLI_VIDEO,
        model: models[0]!,
        models,
        modalities: ['video'],
        baseUrl: 'http://127.0.0.1', // unused placeholder — no network surface
        authStyle: 'none',
        online: false,
        timeoutMs: 1_800_000,
        pollIntervalMs: 3_000,
        protocolVerified: true,
        liveVerified: false,
        sdcli: {
          // Same binary fallback as the other local profiles: env override wins,
          // then this checkout's verified sd-cli build, then PATH.
          binary: process.env[ENV_DOC.sdCliBin] ?? (existsSync(join(repoRoot(), '.bench-qwen-image', 'sd-dist', 'sd-cli'))
            ? join(repoRoot(), '.bench-qwen-image', 'sd-dist', 'sd-cli')
            : 'sd-cli'),
          diffusionModel: variants['sakura-minimax-h3-uncensored-q4km'].diffusionModel,
          llm: variants['sakura-minimax-h3-uncensored-q4km'].llm,
          vae: variants['sakura-minimax-h3-uncensored-q4km'].vae,
          audioVae: variants['sakura-minimax-h3-uncensored-q4km'].audioVae,
          spoolDir: process.env[ENV_DOC.sdCliSpoolDir] ?? `${dataDir.replace(/\/+$/, '')}/sd-cli`,
          offloadToCpu: process.env[ENV_DOC.sdCliOffloadToCpu] === '1',
          steps: 8,
          cfgScale: 1.0,
          fps: 24,
          videoFrames: 22,
          rng: 'cpu',
          diffusionFa: true,
          modelFiles: variants,
        },
        ...(raw?.['local-h3-sakura'] ?? {}),
      } as BackendConfig;
    })(),
    'zgci-h3': {
      id: 'zgci-h3',
      protocol: PROTOCOL_OPENAI_VIDEO,
      model: 'minimax-h3',
      models: ['minimax-h3'],
      modalities: ['video'],
      baseUrl: normalizeBase(process.env['SYNTHMEDIA_ZGCI_BASE_URL'] ?? 'https://hub.zgci.org', 'zgci-h3'),
      authEnv: process.env['SYNTHMEDIA_ZGCI_API_KEY_ENV'] ?? ENV_DOC.zgciApiKey,
      authStyle: 'bearer',
      online: true,
      // 60 min (not 10): the one authorized real run queued for ~29.6 min with
      // progress stuck at 0 the whole time before generation even started, so a
      // 10-minute cap aborted healthy tasks. This matches the validation
      // script's WAIT_CAP_MS. Keep it in this range for real hub use.
      timeoutMs: 3_600_000,
      pollIntervalMs: 5_000,
      secondsAsString: true,
      // OpenAI Sora video task shape verified from PhotoStory
      // backend/scripts/verify_ai_models.py L184-235 (hub.zgci.org), and ONE
      // authorized live task really completed (see README live record).
      protocolVerified: true,
      liveVerified: true,
      paths: {
        submit: '/v1/videos',
        status: '/v1/videos/{id}',
        content: '/v1/videos/{id}/content',
      },
      ...(raw?.['zgci-h3'] ?? {}),
    },
    // ---- MiniMax official video V2 (H3) preset. The protocol shape below is
    // taken from the OFFICIAL docs (platform.minimax.io): POST
    // /v2/video_generation → {task_id}; GET /v2/query/video_generation/{id} →
    // {task:{status,content:{url},error}}; DELETE /v2/video_generation/{id}
    // cancels a queued task. Documented ⇒ protocolVerified=true, but this
    // profile has NEVER been called for real ⇒ liveVerified=false (mock-only).
    // The credential is referenced by NAME (MINIMAX_API_KEY) and never read
    // here. Override baseUrl/model/paths/queryParams for any MiniMax-compatible
    // relay — no source change needed.
    'minimax-official': {
      id: 'minimax-official',
      protocol: PROTOCOL_MINIMAX_VIDEO,
      model: process.env[ENV_DOC.minimaxModel] ?? minimaxModels[0]!,
      models: minimaxModels,
      modalities: ['video'],
      baseUrl: normalizeBase(process.env[ENV_DOC.minimaxBaseUrl] ?? 'https://api.minimax.io', 'minimax-official'),
      authEnv: process.env[ENV_DOC.minimaxApiKeyEnv] ?? ENV_DOC.minimaxApiKey,
      authStyle: 'bearer',
      online: true,
      timeoutMs: 1_800_000,
      pollIntervalMs: 5_000,
      protocolVerified: true,
      liveVerified: false,
      paths: {
        submit: '/v2/video_generation',
        status: '/v2/query/video_generation/{id}',
        cancel: '/v2/video_generation/{id}',
      },
      ...(raw?.['minimax-official'] ?? {}),
    },
    // Third-party relay speaking the same MiniMax V2 shape. Its paths/base URL
    // are NOT confirmed, so it stays blocked (real submission refused) until
    // an operator verifies it and flips protocolVerified explicitly.
    'minimax-relay': {
      id: 'minimax-relay',
      protocol: PROTOCOL_MINIMAX_VIDEO,
      model: process.env[ENV_DOC.minimaxModel] ?? minimaxModels[0]!,
      models: minimaxModels,
      modalities: ['video'],
      baseUrl: normalizeBase(
        process.env[ENV_DOC.minimaxRelayBaseUrl] ?? 'https://minimax-relay.invalid',
        'minimax-relay',
      ),
      authEnv: process.env['SYNTHMEDIA_MINIMAX_RELAY_API_KEY_ENV'] ?? ENV_DOC.minimaxRelayApiKey,
      authStyle: 'bearer',
      online: true,
      timeoutMs: 1_800_000,
      pollIntervalMs: 5_000,
      protocolVerified: false,
      liveVerified: false,
      blockRealSubmit: true,
      paths: {
        submit: '/v2/video_generation',
        status: '/v2/query/video_generation/{id}',
        cancel: '/v2/video_generation/{id}',
      },
      ...(raw?.['minimax-relay'] ?? {}),
    },

    // ---- Volcengine Ark presets (bza Coding Plan is ONE deployment of the
    // protocol, not the reason the adapter exists). Model ids come from the
    // official docs / the user's bza plan; used verbatim.
    'bza-seedance': {
      id: 'bza-seedance',
      protocol: PROTOCOL_ARK,
      model: process.env['SYNTHMEDIA_BZA_SEEDANCE_MODEL'] ?? seedanceModels[0]!,
      models: seedanceModels,
      modalities: ['video'],
      baseUrl: normalizeBase(process.env[ENV_DOC.bzaBaseUrl] ?? 'https://llm.inner.bza.edu.cn/plan/v3', 'bza-seedance'),
      authEnv: process.env['SYNTHMEDIA_BZA_API_KEY_ENV'] ?? ENV_DOC.bzaApiKey,
      authStyle: 'bearer',
      online: true,
      timeoutMs: 1_800_000,
      pollIntervalMs: 10_000,
      // protocolVerified=true: Ark wire shape confirmed against the bza Coding
      // Plan gateway (llm.inner.bza.edu.cn/plan/v3), 2026-11-17.
      protocolVerified: true,
      // liveVerified=true: real submission + end-to-end video succeeded,
      // task cgt-c-20261117152106-dtbms, 2026-11-17 (doubao-seedance-2.5, 720p/16:9/5s).
      liveVerified: true,
      paths: {
        submit: process.env['SYNTHMEDIA_BZA_VIDEO_SUBMIT_PATH'] ?? '/contents/generations/tasks',
        status: process.env['SYNTHMEDIA_BZA_VIDEO_STATUS_PATH'] ?? '/contents/generations/tasks/{id}',
        content: '/contents/generations/tasks/{id}', // unused: content comes via content.video_url
        cancel: process.env['SYNTHMEDIA_BZA_VIDEO_CANCEL_PATH'] ?? '/contents/generations/tasks/{id}',
      },
      ...(raw?.['bza-seedance'] ?? {}),
    },
    'bza-seedream': {
      id: 'bza-seedream',
      protocol: PROTOCOL_ARK,
      model: process.env['SYNTHMEDIA_BZA_SEEDREAM_MODEL'] ?? seedreamModels[0]!,
      models: seedreamModels,
      modalities: ['image'],
      baseUrl: normalizeBase(process.env[ENV_DOC.bzaBaseUrl] ?? 'https://llm.inner.bza.edu.cn/plan/v3', 'bza-seedream'),
      authEnv: process.env['SYNTHMEDIA_BZA_API_KEY_ENV'] ?? ENV_DOC.bzaApiKey,
      authStyle: 'bearer',
      online: true,
      timeoutMs: 300_000,
      // protocolVerified=true: Ark /images/generations wire shape confirmed
      // against the bza gateway, 2026-11-17 (doubao-seedream-5.0-pro, HTTP 200,
      // sync data[0].url response + usage block).
      protocolVerified: true,
      // liveVerified=true: real end-to-end image generation succeeded
      // 2026-11-17 (2496x1664 JPEG, 295303 bytes, 26.9s, usage 16224 tokens),
      // artifact synthmedia-output/bza-seedream-real/.
      liveVerified: true,
      paths: {
        submit: process.env['SYNTHMEDIA_BZA_IMAGE_SUBMIT_PATH'] ?? '/images/generations',
        status: '/images/generations/{id}', // unused for the sync image API
        content: '/images/generations/{id}', // unused
      },
      ...(raw?.['bza-seedream'] ?? {}),
    },
    // Seed TTS: official Doubao voice async protocol (submit → query →
    // audio_url). The bza relay for this surface is NOT confirmable, so the
    // preset keeps protocolVerified=false and real submission is blocked until
    // an operator verifies the relay and sets protocolVerified:true.
    'bza-seed-tts': {
      id: 'bza-seed-tts',
      protocol: PROTOCOL_ARK,
      model: process.env['SYNTHMEDIA_BZA_TTS_MODEL'] ?? ttsModels[0]!,
      models: ttsModels,
      modalities: ['audio'],
      baseUrl: normalizeBase(process.env[ENV_DOC.bzaBaseUrl] ?? 'https://llm.inner.bza.edu.cn/plan/v3', 'bza-seed-tts'),
      authEnv: process.env['SYNTHMEDIA_BZA_API_KEY_ENV'] ?? ENV_DOC.bzaApiKey,
      authStyle: 'raw',
      authHeader: 'X-Api-Key',
      online: true,
      timeoutMs: 300_000,
      pollIntervalMs: 5_000,
      protocolVerified: false,
      liveVerified: false,
      blockRealSubmit: true,
      paths: {
        submit: process.env['SYNTHMEDIA_BZA_TTS_SUBMIT_PATH'] ?? '/api/v3/tts/submit',
        status: process.env['SYNTHMEDIA_BZA_TTS_QUERY_PATH'] ?? '/api/v3/tts/query',
      },
      tts: {
        resourceId: process.env['SYNTHMEDIA_BZA_TTS_RESOURCE_ID'] ?? 'seed-tts-2.0',
        speaker: process.env['SYNTHMEDIA_BZA_TTS_SPEAKER'] ?? 'zh_female_xiaohe_uranus_bigtts',
        format: 'mp3',
        sampleRate: 24000,
        uid: 'synthmedia',
        apiKeyHeader: 'X-Api-Key',
        resourceHeader: 'X-Api-Resource-Id',
        requestIdHeader: 'X-Api-Request-Id',
      },
      ...(raw?.['bza-seed-tts'] ?? {}),
    },

    // ---- CosyVoice TTS on the bza hub — OpenAI Audio Speech protocol.
    // Shape confirmed live 2026-12-16 against https://llm.inner.bza.edu.cn/hub:
    // POST /v1/audio/speech {model:"cosy-voice", input, voice,
    // response_format:"wav"} → HTTP 200 audio/wav (24 kHz mono). The credential
    // NAME is SYNTHMEDIA_ZGCI_API_KEY (the working hub-group key, same ref as
    // the other hub profiles); the value never lives here.
    'bza-hub-tts': {
      id: 'bza-hub-tts',
      protocol: PROTOCOL_OPENAI_AUDIO_SPEECH,
      model: process.env['SYNTHMEDIA_HUB_TTS_MODEL'] ?? hubTtsModels[0]!,
      models: hubTtsModels,
      modalities: ['audio'],
      baseUrl: normalizeBase(
        process.env['SYNTHMEDIA_HUB_BASE_URL'] ?? 'https://llm.inner.bza.edu.cn/hub',
        'bza-hub-tts',
      ),
      authEnv: process.env['SYNTHMEDIA_HUB_TTS_API_KEY_ENV'] ?? 'SYNTHMEDIA_ZGCI_API_KEY',
      authStyle: 'bearer',
      online: true,
      timeoutMs: 180_000,
      protocolVerified: true,
      liveVerified: true,
      paths: {
        submit: '/v1/audio/speech',
        status: '/v1/audio/speech', // unused: synchronous surface
      },
      tts: {
        speaker: process.env['SYNTHMEDIA_HUB_TTS_VOICE'] ?? 'vc_zh_female_yingyujiaoxue',
        format: 'wav',
      },
      ...(raw?.['bza-hub-tts'] ?? {}),
    },

    // ---- Aliyun Wanxiang (万相) presets — dashscope-wan-compatible. The
    // protocol shape below is taken from the OFFICIAL Model Studio docs
    // (help.aliyun.com, fetched 2026-11): submit with the mandatory
    // `X-DashScope-Async: enable` header, query the generic task endpoint
    // GET /api/v1/tasks/{id}, cancel POST /api/v1/tasks/{id}/cancel.
    // Documented but NEVER called here ⇒ protocolVerified=false (mock-only,
    // per the operator's brief) with blockRealSubmit as a hard belt. The
    // credential is referenced by NAME (SYNTHMEDIA_DASHSCOPE_API_KEY, or the
    // official DASHSCOPE_API_KEY via *_ENV override) and never read here.
    'dashscope-wan-video': {
      id: 'dashscope-wan-video',
      protocol: PROTOCOL_DASHSCOPE_WAN,
      model: process.env[ENV_DOC.dashscopeVideoModel] ?? dashVideoModels[0]!,
      models: dashVideoModels,
      modalities: ['video'],
      baseUrl: normalizeBase(
        process.env[ENV_DOC.dashscopeBaseUrl] ?? 'https://dashscope.aliyuncs.com',
        'dashscope-wan-video',
      ),
      authEnv: process.env[ENV_DOC.dashscopeApiKeyEnv] ?? ENV_DOC.dashscopeApiKey,
      authStyle: 'bearer',
      online: true,
      timeoutMs: 1_800_000,
      pollIntervalMs: 15_000,
      protocolVerified: false,
      liveVerified: false,
      blockRealSubmit: true,
      paths: {
        submit: '/api/v1/services/aigc/video-generation/video-synthesis',
        status: '/api/v1/tasks/{id}',
        cancel: '/api/v1/tasks/{id}/cancel',
      },
      ...(raw?.['dashscope-wan-video'] ?? {}),
    },
    'dashscope-wanx-image': {
      id: 'dashscope-wanx-image',
      protocol: PROTOCOL_DASHSCOPE_WAN,
      model: process.env[ENV_DOC.dashscopeImageModel] ?? dashImageModels[0]!,
      models: dashImageModels,
      modalities: ['image'],
      baseUrl: normalizeBase(
        process.env[ENV_DOC.dashscopeBaseUrl] ?? 'https://dashscope.aliyuncs.com',
        'dashscope-wanx-image',
      ),
      authEnv: process.env[ENV_DOC.dashscopeApiKeyEnv] ?? ENV_DOC.dashscopeApiKey,
      authStyle: 'bearer',
      online: true,
      timeoutMs: 600_000,
      pollIntervalMs: 10_000,
      protocolVerified: false,
      liveVerified: false,
      blockRealSubmit: true,
      paths: {
        submit: '/api/v1/services/aigc/text2image/image-synthesis',
        status: '/api/v1/tasks/{id}',
        cancel: '/api/v1/tasks/{id}/cancel',
      },
      ...(raw?.['dashscope-wanx-image'] ?? {}),
    },

    // ---- Google GenAI (Gemini API) presets — google-genmedia-compatible.
    // Shape per ai.google.dev/gemini-api/docs/imagen and /docs/video
    // (fetched 2026-11): auth via the `x-goog-api-key` header; Imagen
    // `:predict` is synchronous base64; Veo `:predictLongRunning` returns an
    // LRO operation polled at `{base}/v1beta/{operation-name}` and cancelled
    // with `:cancel`. All mock-only (protocolVerified=false, never called).
    'gemini-imagen': {
      id: 'gemini-imagen',
      protocol: PROTOCOL_GOOGLE_GENMEDIA,
      model: process.env[ENV_DOC.geminiImageModel] ?? geminiImageModels[0]!,
      models: geminiImageModels,
      modalities: ['image'],
      baseUrl: normalizeBase(process.env[ENV_DOC.geminiBaseUrl] ?? 'https://generativelanguage.googleapis.com', 'gemini-imagen'),
      authEnv: process.env[ENV_DOC.geminiApiKeyEnv] ?? ENV_DOC.geminiApiKey,
      authStyle: 'raw',
      authHeader: 'x-goog-api-key',
      online: true,
      timeoutMs: 300_000,
      protocolVerified: false,
      liveVerified: false,
      blockRealSubmit: true,
      paths: {
        submit: '/v1beta/models/{model}:predict',
        status: '/v1beta', // unused for sync predict; operation prefix if reused
      },
      ...(raw?.['gemini-imagen'] ?? {}),
    },
    'gemini-veo': {
      id: 'gemini-veo',
      protocol: PROTOCOL_GOOGLE_GENMEDIA,
      model: process.env[ENV_DOC.geminiVideoModel] ?? geminiVideoModels[0]!,
      models: geminiVideoModels,
      modalities: ['video'],
      baseUrl: normalizeBase(process.env[ENV_DOC.geminiBaseUrl] ?? 'https://generativelanguage.googleapis.com', 'gemini-veo'),
      authEnv: process.env[ENV_DOC.geminiApiKeyEnv] ?? ENV_DOC.geminiApiKey,
      authStyle: 'raw',
      authHeader: 'x-goog-api-key',
      online: true,
      timeoutMs: 1_800_000,
      pollIntervalMs: 10_000,
      protocolVerified: false,
      liveVerified: false,
      blockRealSubmit: true,
      paths: {
        submit: '/v1beta/models/{model}:predictLongRunning',
        status: '/v1beta', // prefix: operation GET = {base}/v1beta/{operation-name}
        cancel: '{op}:cancel', // reserved; adapter appends :cancel to the op URL
      },
      ...(raw?.['gemini-veo'] ?? {}),
    },

    // ---- OpenAI media presets. Image: synchronous images API (gpt-image-1
    // returns b64_json). (The former `openai-video` Sora preset profile was
    // removed — the official Sora Videos API was shut down by OpenAI on
    // 2026-09-24. The `openai-video-compatible` adapter itself remains in
    // service for third-party compatible gateways, e.g. zgci-h3 and
    // local-h3-sidecar.)
    'openai-images': {
      id: 'openai-images',
      protocol: PROTOCOL_OPENAI_IMAGES,
      model: process.env[ENV_DOC.openaiImageModel] ?? openaiImageModels[0]!,
      models: openaiImageModels,
      modalities: ['image'],
      baseUrl: normalizeBase(process.env[ENV_DOC.openaiBaseUrl] ?? 'https://api.openai.com', 'openai-images'),
      authEnv: process.env[ENV_DOC.openaiApiKeyEnv] ?? ENV_DOC.openaiApiKey,
      authStyle: 'bearer',
      online: true,
      timeoutMs: 300_000,
      protocolVerified: false,
      liveVerified: false,
      blockRealSubmit: true,
      paths: {
        submit: '/v1/images/generations',
        status: '/v1/images/generations', // unused: synchronous surface
      },
      ...(raw?.['openai-images'] ?? {}),
    },
  };

  for (const [key, patch] of Object.entries(raw ?? {})) {
    if (!backends[key]) {
      // Custom profile supplied by configuration (alternative gateway /
      // self-hosted endpoint). Protocol defaults to the OpenAI video-task
      // shape because that is the only one with a safe generic default.
      const p = patch as Record<string, unknown>;
      const protocol = normalizeProtocol(p['protocol'] ?? p['kind'] ?? PROTOCOL_OPENAI_VIDEO, key);
      const model = str(p['model'], 'default');
      const models = Array.isArray(p['models']) ? (p['models'] as string[]) : [model];
      // Storage-compat fallback: when the patch names no protocol of its own
      // (i.e. it relied on a preset that no longer exists — e.g. the removed
      // `openai-video` Sora profile), auto-fill the canonical task-protocol
      // paths so a legacy stored reference degrades to a working custom
      // profile instead of failing config validation. Patches that declare
      // `protocol` explicitly keep strict validation (paths still required).
      const legacyProtocolRef = p['protocol'] === undefined && p['kind'] === undefined;
      const legacyPaths = legacyProtocolRef && protocol === PROTOCOL_OPENAI_VIDEO
        ? {
            submit: '/v1/videos',
            status: '/v1/videos/{id}',
            content: '/v1/videos/{id}/content',
            cancel: '/v1/videos/{id}',
          }
        : undefined;
      const base: BackendConfig = {
        id: key,
        protocol,
        model,
        models,
        modalities: ['video'],
        baseUrl: 'http://127.0.0.1',
        authStyle: 'none',
        online: true,
        timeoutMs: 600_000,
        ...p,
        ...(legacyPaths && !p['paths'] ? { paths: legacyPaths } : {}),
      } as BackendConfig;
      backends[key] = base;
    }
  }

  // A profile may carry the legacy `kind` field in an override; fold it into
  // the canonical protocol (explicit `protocol` wins). A model override
  // without an explicit model list makes that model the whole routable list.
  for (const [key, b] of Object.entries(backends)) {
    const patch = raw?.[key] as Record<string, unknown> | undefined;
    if (!patch) continue;
    let next = b;
    if (patch['kind'] !== undefined && patch['protocol'] === undefined) {
      next = { ...next, protocol: normalizeProtocol(patch['kind'], key) };
    }
    if (typeof patch['model'] === 'string' && patch['models'] === undefined) {
      next = { ...next, models: [patch['model'] as string] };
    }
    // Profile spelling aliases: baseURL → baseUrl, apiKeyEnv → authEnv.
    if (typeof patch['baseURL'] === 'string' && patch['baseUrl'] === undefined) {
      next = { ...next, baseUrl: normalizeBase(patch['baseURL'], key) };
    }
    if (typeof patch['apiKeyEnv'] === 'string' && patch['authEnv'] === undefined) {
      next = { ...next, authEnv: patch['apiKeyEnv'] };
    }
    backends[key] = next;
  }

  for (const b of Object.values(backends)) {
    validateBackend(b);
  }
  return {
    outputDir: str(overrides.outputDir, str(process.env[OUTPUT_DIR_ENV], 'synthmedia-output')),
    backends,
    defaultTimeoutMs: num(overrides.defaultTimeoutMs, 1_800_000),
  };
}

/** Validate one profile; throws SynthError('E_CONFIG') on problems. */
export function validateBackend(b: BackendConfig): void {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(b.id)) {
    throw new SynthError('E_CONFIG', `invalid backend id '${b.id}'`, 'config');
  }
  if (!(PROTOCOLS as readonly string[]).includes(b.protocol)) {
    throw new SynthError('E_CONFIG', `backend '${b.id}': unknown protocol '${String(b.protocol)}'`, 'config');
  }
  if (!/^https?:\/\//.test(b.baseUrl)) {
    throw new SynthError('E_CONFIG', `backend '${b.id}': baseUrl must be http(s)`, b.id);
  }
  if (b.models && b.models.length > 0 && !b.models.includes(b.model)) {
    throw new SynthError(
      'E_CONFIG',
      `backend '${b.id}': default model '${b.model}' must appear in models [${b.models.join(', ')}]`,
      b.id,
    );
  }
  switch (b.protocol) {
    case 'openai-video-compatible':
    case 'videogen-task-api':
      if (!b.paths?.submit || !b.paths.status || !b.paths.content) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': ${b.protocol} requires paths.submit/status/content`, b.id);
      }
      for (const p of [b.paths.status, b.paths.content]) {
        if (!p.includes('{id}')) {
          throw new SynthError('E_CONFIG', `backend '${b.id}': task path '${p}' must contain {id}`, b.id);
        }
      }
      break;
    case 'volcengine-ark-compatible':
      if (!b.paths?.submit) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': ark requires paths.submit`, b.id);
      }
      // Video is a task API (poll + cancel); image is sync; TTS is submit+query.
      if (b.modalities.includes('video')) {
        if (!b.paths.status?.includes('{id}') || !b.paths.cancel?.includes('{id}')) {
          throw new SynthError('E_CONFIG', `backend '${b.id}': ark video requires {id} status/cancel paths`, b.id);
        }
      }
      if (b.modalities.includes('audio') && !b.paths.status) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': ark audio requires a status (query) path`, b.id);
      }
      break;
    case 'minimax-video-compatible':
      if (!b.paths?.submit || !b.paths.status || !b.paths.cancel) {
        throw new SynthError(
          'E_CONFIG',
          `backend '${b.id}': minimax-video-compatible requires paths.submit/status/cancel`,
          b.id,
        );
      }
      for (const p of [b.paths.status, b.paths.cancel]) {
        if (!p.includes('{id}')) {
          throw new SynthError('E_CONFIG', `backend '${b.id}': task path '${p}' must contain {id}`, b.id);
        }
      }
      break;
    case 'openai-chat-compatible':
      if (!/^https?:\/\//.test(b.baseUrl)) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': baseUrl must be http(s)`, b.id);
      }
      break;
    case 'dashscope-wan-compatible': {
      if (!b.paths?.submit || !b.paths.status) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': dashscope-wan-compatible requires paths.submit/status`, b.id);
      }
      if (!b.paths.status.includes('{id}')) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': task path '${b.paths.status}' must contain {id}`, b.id);
      }
      // Video tasks support remote cancel (PENDING only); image tasks reuse
      // the same endpoint, so cancel is required whenever configured.
      if (b.paths.cancel && !b.paths.cancel.includes('{id}')) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': task path '${b.paths.cancel}' must contain {id}`, b.id);
      }
      break;
    }
    case 'google-genmedia-compatible':
      if (!b.paths?.submit || !b.paths.submit.includes('{model}')) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': google-genmedia-compatible requires paths.submit containing {model}`, b.id);
      }
      break;
    case 'openai-images-compatible':
      if (!b.paths?.submit) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': openai-images-compatible requires paths.submit`, b.id);
      }
      break;
    case 'openai-audio-speech-compatible':
      if (!b.paths?.submit) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': openai-audio-speech-compatible requires paths.submit`, b.id);
      }
      break;
    case 'sd-cli-image':
      if (!b.sdcli || typeof b.sdcli.diffusionModel !== 'string' || b.sdcli.diffusionModel.length === 0) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': sd-cli-image requires sdcli.diffusionModel`, b.id);
      }
      break;
    case 'sd-cli-video':
      if (!b.sdcli || typeof b.sdcli.diffusionModel !== 'string' || b.sdcli.diffusionModel.length === 0) {
        throw new SynthError('E_CONFIG', `backend '${b.id}': sd-cli-video requires sdcli.diffusionModel`, b.id);
      }
      break;
    default:
      throw new SynthError('E_CONFIG', `backend '${b.id}': unhandled protocol`, b.id);
  }
  if (b.authStyle !== 'none' && !b.authEnv && !b.credentialRef) {
    throw new SynthError('E_CONFIG', `backend '${b.id}': authStyle '${b.authStyle}' requires authEnv or credentialRef`, b.id);
  }
  if (b.modalities.length === 0) {
    throw new SynthError('E_CONFIG', `backend '${b.id}': at least one modality required`, b.id);
  }
}

/** Resolve config with overrides; used by apply() and tests. */
export function resolveConfig(config: Record<string, unknown> = {}): SynthMediaConfig {
  return defaultConfig(config);
}
