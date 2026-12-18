/**
 * Model-capability presets — the THIRD decoupling layer.
 *
 * A preset describes ONLY what a model can do (modality, duration/size/format
 * limits, protocol it speaks). It carries no provider id, no URL, no
 * credential, no verification state: those belong to the ProviderProfile in
 * `config.ts`. Any preset can be overridden per deployment through the
 * profile's `model` / `models` fields or the documented environment variable,
 * so a user can point the same protocol at a different model id without
 * touching source.
 *
 * Sources (official docs, fetched 2026-11):
 * - MiniMax video V2 (H3) task API: https://platform.minimax.io/docs/api-reference/video-generation-v2-create
 *   (POST /v2/video_generation → {task_id}; GET /v2/query/video_generation/{task_id};
 *   DELETE /v2/video_generation/{task_id}; models MiniMax-H3 / -Highspeed /
 *   -Lite / -Max; resolution 480P/768P/2K, duration 4–15 s, ratio set, content
 *   array inputs, `content.url` output — there is NO pixel `size` field)
 * - Ark video task API: https://ark.volcengine.com/region:cn-beijing/docs/create-video-generation-task-api
 *   (Seedance 2.0 / 2.5: duration, `resolution` 480p/720p/1080p, `ratio`
 *   16:9/4:3/1:1/3:4/9:16/21:9/adaptive, seed, 10-bit H.265 for 1080p+; the
 *   API has NO pixel `size` field)
 * - Ark image API: https://ark.volcengine.com/region:cn-beijing/docs/image-generation-api
 *   (Seedream 5.0 pro/flash: size tiers, output_format png/jpeg, url|b64_json)
 * - Doubao voice async TTS: https://docs.volcengine.com/docs/doubao-voice/task-sub-mission?lang=zh
 *   (seed-tts-2.0 resource id, audio_params format mp3/pcm/ogg_opus, sample rates)
 *
 * Reference images (`referenceImages` / `maxReferenceImages`, additive):
 * declared ONLY for the Ark Seedance 2.x + Seedream 5.0 tiers and the official
 * MiniMax-H3 family, whose create surfaces document reference/subject images.
 * The per-model COUNT limits are a conservative plugin-side cap, not a
 * provider-quoted maximum, and the reference-image WIRE SHAPE has NOT been
 * exercised against a real paid endpoint — see the README「参考图」小节. Every
 * other model is undeclared and therefore refuses reference images before any
 * network I/O (never a silent drop).
 * @module
 */
import type { ModelCapabilitySpec, ProtocolKind } from './types.js';

/** Protocol id for the Volcengine Ark content-generation surface. */
export const PROTOCOL_ARK: ProtocolKind = 'volcengine-ark-compatible';
/** Protocol id for the OpenAI-style `/v1/videos` task surface (third-party compatible gateways). */
export const PROTOCOL_OPENAI_VIDEO: ProtocolKind = 'openai-video-compatible';
/** Protocol id for PhotoStory's intranet videogen task API (extra, not OpenAI). */
export const PROTOCOL_VIDEOGEN: ProtocolKind = 'videogen-task-api';
/** Protocol id for OpenAI chat-completions (text only; extra). */
export const PROTOCOL_OPENAI_CHAT: ProtocolKind = 'openai-chat-compatible';
/**
 * Protocol id for the MiniMax video V2 (H3) async task surface. Distinct from
 * `openai-video-compatible`: the task lives under `{task:{...}}`, there is a
 * dedicated DELETE cancel path, output is a signed `task.content.url`, and
 * video is addressed by `resolution`/`ratio`/`duration` — not a pixel `size`.
 */
export const PROTOCOL_MINIMAX_VIDEO: ProtocolKind = 'minimax-video-compatible';
/**
 * Protocol id for the Aliyun DashScope / Model Studio async task surface used
 * by the Tongyi Wanxiang (万相) family — wan2.x video AND wanx2.1 image.
 * Submit carries the mandatory `X-DashScope-Async: enable` header and returns
 * `{output:{task_id,task_status}}`; status is polled on the GENERIC task
 * endpoint `GET /api/v1/tasks/{task_id}` (`output.task_status`:
 * PENDING/RUNNING/SUCCEEDED/FAILED/CANCELED/UNKNOWN, artifacts under
 * `output.results[].url` or `output.video_url`); cancel is
 * `POST /api/v1/tasks/{task_id}/cancel` (PENDING tasks only).
 */
export const PROTOCOL_DASHSCOPE_WAN: ProtocolKind = 'dashscope-wan-compatible';
/**
 * Protocol id for the Google GenAI media surface (generativelanguage.googleapis.com):
 * Imagen `:predict` (synchronous base64 predictions) and Veo
 * `:predictLongRunning` (async LRO operation polling/cancel). Auth is the
 * `x-goog-api-key` header; api version `v1beta` is part of the configured
 * paths, never hard-coded.
 */
export const PROTOCOL_GOOGLE_GENMEDIA: ProtocolKind = 'google-genmedia-compatible';
/**
 * Protocol id for the OpenAI synchronous images API (`POST /v1/images/generations`
 * → `{created, data:[{b64_json|url}]}`; GPT image models return `b64_json`).
 */
export const PROTOCOL_OPENAI_IMAGES: ProtocolKind = 'openai-images-compatible';
/**
 * Protocol id for the OpenAI Audio Speech surface (`POST /v1/audio/speech`
 * → raw audio bytes, synchronous). Used by the CosyVoice gateway (`cosy-voice`).
 */
export const PROTOCOL_OPENAI_AUDIO_SPEECH: ProtocolKind = 'openai-audio-speech-compatible';
/**
 * Protocol id for the LOCAL stable-diffusion.cpp (`sd-cli`) image-generation
 * sidecar. Unlike every other protocol this is not a wire protocol at all:
 * the adapter spawns the `sd-cli` binary as a child process (`img_gen` mode),
 * parses its progress output and collects the rendered PNG from disk. No
 * network service, no credentials — the ProviderProfile carries binary and
 * GGUF weight paths instead of a baseUrl. Wire-shape confirmation maps onto
 * "the argv template was verified end-to-end against the real binary".
 */
export const PROTOCOL_SD_CLI_IMAGE: ProtocolKind = 'sd-cli-image';
/**
 * Protocol id for the LOCAL stable-diffusion.cpp (`sd-cli`) VIDEO-generation
 * sidecar (`-M vid_gen`). Like `sd-cli-image` this is a process protocol, not
 * a wire protocol: the adapter spawns `sd-cli` with a GGUF diffusion model,
 * text encoder (`--llm`), video/audio VAE and collects the rendered MP4.
 */
export const PROTOCOL_SD_CLI_VIDEO: ProtocolKind = 'sd-cli-video';

/** All protocol ids this plugin understands. */
export const PROTOCOLS: readonly ProtocolKind[] = [
  PROTOCOL_ARK,
  PROTOCOL_OPENAI_VIDEO,
  PROTOCOL_VIDEOGEN,
  PROTOCOL_OPENAI_CHAT,
  PROTOCOL_MINIMAX_VIDEO,
  PROTOCOL_DASHSCOPE_WAN,
  PROTOCOL_GOOGLE_GENMEDIA,
  PROTOCOL_OPENAI_IMAGES,
  PROTOCOL_OPENAI_AUDIO_SPEECH,
  PROTOCOL_SD_CLI_IMAGE,
  PROTOCOL_SD_CLI_VIDEO,
];

/** Legacy `kind` spellings accepted from configuration (never required). */
export const LEGACY_PROTOCOL_ALIASES: Readonly<Record<string, ProtocolKind>> = {
  ark: PROTOCOL_ARK,
  'task-api': PROTOCOL_OPENAI_VIDEO,
  'openai-compatible': PROTOCOL_OPENAI_CHAT,
};

export const MODEL_PRESETS: Readonly<Record<string, ModelCapabilitySpec>> = {
  'doubao-seedance-2.0': {
    id: 'doubao-seedance-2.0',
    protocol: PROTOCOL_ARK,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    maxDurationSeconds: 15,
    // Ark's video task API has no `size` field: it takes `resolution` plus
    // `ratio` (documented values). The adapter maps WxH inputs onto these.
    sizes: ['720p', '1080p'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
    notes: 'Seedance 2.0 text/image-to-video; resolution tiers 720p/1080p here (1080p+ is 10-bit H.265).',
  },
  'doubao-seedance-2.0-fast': {
    id: 'doubao-seedance-2.0-fast',
    protocol: PROTOCOL_ARK,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    maxDurationSeconds: 15,
    sizes: ['720p'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
    notes: 'Latency-optimised Seedance 2.0 variant.',
  },
  'doubao-seedance-2.0-mini': {
    id: 'doubao-seedance-2.0-mini',
    protocol: PROTOCOL_ARK,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    maxDurationSeconds: 10,
    sizes: ['720p'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
    notes: 'Cost-optimised Seedance 2.0 variant.',
  },
  'doubao-seedance-2.5': {
    id: 'doubao-seedance-2.5',
    protocol: PROTOCOL_ARK,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    maxDurationSeconds: 30,
    sizes: ['480p', '720p', '1080p'],
    ratios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
    notes: 'Seedance 2.5: 2–30 s clips, optional audio track, H.265.',
  },
  'doubao-seedream-5.0-flash': {
    id: 'doubao-seedream-5.0-flash',
    protocol: PROTOCOL_ARK,
    modality: 'image',
    referenceImages: true,
    maxReferenceImages: 4,
    sizes: ['2K'],
    formats: ['png', 'jpeg'],
    notes: 'Seedream 5.0 flash: fast text-to-image, url or b64_json output.',
  },
  'doubao-seedream-5.0-pro': {
    id: 'doubao-seedream-5.0-pro',
    protocol: PROTOCOL_ARK,
    modality: 'image',
    referenceImages: true,
    maxReferenceImages: 4,
    sizes: ['2K', '4K'],
    formats: ['png', 'jpeg'],
    notes: 'Seedream 5.0 pro: higher fidelity / layer splitting.',
  },
  'doubao-seed-tts-2.0': {
    id: 'doubao-seed-tts-2.0',
    protocol: PROTOCOL_ARK,
    modality: 'audio',
    formats: ['mp3', 'pcm', 'ogg_opus'],
    notes: 'seed-tts-2.0 async long-text TTS (Doubao voice API shape).',
  },

  // ---- MiniMax official video V2 (H3) models. Ids and limits are the
  // OFFICIAL ones from platform.minimax.io (not the zgci relay's `minimax-h3`
  // spelling, which is a third-party gateway alias).
  'MiniMax-H3': {
    id: 'MiniMax-H3',
    protocol: PROTOCOL_MINIMAX_VIDEO,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 4,
    maxDurationSeconds: 15,
    sizes: ['768P', '2K'],
    ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
    notes: 'Official MiniMax H3: text/image/reference-to-video, 768P or 2K, 4–15 s.',
  },
  'MiniMax-H3-Highspeed': {
    id: 'MiniMax-H3-Highspeed',
    protocol: PROTOCOL_MINIMAX_VIDEO,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 4,
    maxDurationSeconds: 15,
    sizes: ['480P', '768P'],
    ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
    notes: 'Official MiniMax H3 Highspeed: 480P/768P only (2K unsupported), 4–15 s.',
  },
  'MiniMax-H3-Lite': {
    id: 'MiniMax-H3-Lite',
    protocol: PROTOCOL_MINIMAX_VIDEO,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 4,
    maxDurationSeconds: 15,
    sizes: ['480P', '768P'],
    ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    notes: 'Official MiniMax H3 Lite: 480P/768P, 4–15 s, no `adaptive` ratio.',
  },
  'MiniMax-H3-Max': {
    id: 'MiniMax-H3-Max',
    protocol: PROTOCOL_MINIMAX_VIDEO,
    modality: 'video',
    referenceImages: true,
    maxReferenceImages: 4,
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 5,
    maxDurationSeconds: 15,
    sizes: ['480P', '768P'],
    ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
    notes: 'Official MiniMax H3 Max: 480P/768P, 5–15 s (4 s unsupported), prompt expansion via `extra`.',
  },

  // ---- Aliyun Wanxiang (万相) — DashScope async task protocol. Ids and limits
  // are the OFFICIAL Model Studio values (help.aliyun.com, fetched 2026-11):
  // video https://help.aliyun.com/zh/model-studio/legacy-wan-text-to-video-api-reference
  // image https://help.aliyun.com/zh/model-studio/text-to-image-v2-api-reference
  'wan2.6-t2v': {
    id: 'wan2.6-t2v',
    protocol: PROTOCOL_DASHSCOPE_WAN,
    modality: 'video',
    minDurationSeconds: 2,
    maxDurationSeconds: 15,
    sizes: ['832*480', '480*832', '624*624', '1280*720', '720*1280', '960*960', '1088*832', '832*1088', '1920*1080', '1080*1920', '1440*1440', '1632*1248', '1248*1632'],
    notes: 'wan2.6-t2v: 2–15 s (default 5), 720P/1080P tiers, optional audio_url / auto audio.',
  },
  'wan2.5-t2v-preview': {
    id: 'wan2.5-t2v-preview',
    protocol: PROTOCOL_DASHSCOPE_WAN,
    modality: 'video',
    sizes: ['832*480', '480*832', '624*624', '1280*720', '720*1280', '960*960', '1088*832', '832*1088', '1920*1080', '1080*1920', '1440*1440', '1632*1248', '1248*1632'],
    durations: [5, 10],
    notes: 'wan2.5-t2v-preview: duration 5 or 10 s (default 5), 480P/720P/1080P tiers, audio.',
  },
  'wan2.2-t2v-plus': {
    id: 'wan2.2-t2v-plus',
    protocol: PROTOCOL_DASHSCOPE_WAN,
    modality: 'video',
    durations: [5],
    sizes: ['832*480', '480*832', '624*624', '1920*1080', '1080*1920', '1440*1440', '1632*1248', '1248*1632'],
    notes: 'wan2.2-t2v-plus: duration fixed 5 s, 480P/1080P tiers, silent video (no audio support).',
  },
  'wanx2.1-t2v-turbo': {
    id: 'wanx2.1-t2v-turbo',
    protocol: PROTOCOL_DASHSCOPE_WAN,
    modality: 'video',
    durations: [5],
    sizes: ['832*480', '480*832', '624*624', '1280*720', '720*1280', '960*960', '1088*832', '832*1088'],
    notes: 'wanx2.1-t2v-turbo: duration fixed 5 s, 480P/720P tiers, silent video.',
  },
  'wanx2.1-t2v-plus': {
    id: 'wanx2.1-t2v-plus',
    protocol: PROTOCOL_DASHSCOPE_WAN,
    modality: 'video',
    durations: [5],
    sizes: ['1280*720', '720*1280', '960*960', '1088*832', '832*1088'],
    notes: 'wanx2.1-t2v-plus: duration fixed 5 s, 720P tier only, silent video.',
  },
  'wanx2.1-t2i-turbo': {
    id: 'wanx2.1-t2i-turbo',
    protocol: PROTOCOL_DASHSCOPE_WAN,
    modality: 'image',
    sizes: ['1024*1024', '720*1280', '1280*720'],
    notes: 'wanx2.1-t2i-turbo: async text-to-image task, url output under output.results.',
  },
  'wanx2.1-t2i-plus': {
    id: 'wanx2.1-t2i-plus',
    protocol: PROTOCOL_DASHSCOPE_WAN,
    modality: 'image',
    sizes: ['1024*1024', '720*1280', '1280*720'],
    notes: 'wanx2.1-t2i-plus: higher-fidelity async text-to-image task.',
  },

  // ---- Google GenAI (Gemini API). Ids are the official current values
  // (ai.google.dev/gemini-api/docs/video and /docs/imagen, fetched 2026-11):
  // Imagen 4.0 `:predict` (sync base64) and Veo `:predictLongRunning` (LRO).
  'imagen-4.0-generate-001': {
    id: 'imagen-4.0-generate-001',
    protocol: PROTOCOL_GOOGLE_GENMEDIA,
    modality: 'image',
    sizes: ['1024x1024', '1024x1408', '1408x1024'],
    formats: ['png', 'jpeg'],
    notes: 'Imagen 4.0 (Gemini API :predict): sync base64 predictions, aspect-ratio sizes.',
  },
  'imagen-4.0-fast-generate-001': {
    id: 'imagen-4.0-fast-generate-001',
    protocol: PROTOCOL_GOOGLE_GENMEDIA,
    modality: 'image',
    sizes: ['1024x1024', '1024x1408', '1408x1024'],
    formats: ['png', 'jpeg'],
    notes: 'Imagen 4.0 fast (Gemini API :predict): lower latency, sync base64.',
  },
  'veo-3.1-generate-preview': {
    id: 'veo-3.1-generate-preview',
    protocol: PROTOCOL_GOOGLE_GENMEDIA,
    modality: 'video',
    durations: [8],
    sizes: ['1280x720', '1920x1080'],
    notes: 'Veo 3.1 (Gemini API :predictLongRunning): 8 s clips with audio, 720p/1080p; poll the LRO operation.',
  },
  'veo-3.1-fast-generate-preview': {
    id: 'veo-3.1-fast-generate-preview',
    protocol: PROTOCOL_GOOGLE_GENMEDIA,
    modality: 'video',
    durations: [8],
    sizes: ['1280x720', '1920x1080'],
    notes: 'Veo 3.1 fast (Gemini API :predictLongRunning): latency-optimised 8 s clips.',
  },

  // ---- OpenAI media. Image ids per platform.openai.com/docs (gpt-image-1
  // returns b64_json by default; sizes per the images API reference).
  'gpt-image-1': {
    id: 'gpt-image-1',
    protocol: PROTOCOL_OPENAI_IMAGES,
    modality: 'image',
    sizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
    formats: ['png', 'jpeg', 'webp'],
    notes: 'gpt-image-1 (POST /v1/images/generations): sync, b64_json by default.',
  },
  'gpt-image-1-mini': {
    id: 'gpt-image-1-mini',
    protocol: PROTOCOL_OPENAI_IMAGES,
    modality: 'image',
    sizes: ['1024x1024', '1024x1536', '1536x1024', 'auto'],
    formats: ['png', 'jpeg', 'webp'],
    notes: 'gpt-image-1-mini: cost-optimised sync image generation.',
  },

  // ---- OpenAI Audio Speech (text-to-speech). CosyVoice3 via the bza hub:
  // POST /v1/audio/speech {model, input, voice?, response_format?} → wav
  // 24 kHz mono (docs fetched 2026-12-16).
  'cosy-voice': {
    id: 'cosy-voice',
    protocol: PROTOCOL_OPENAI_AUDIO_SPEECH,
    modality: 'audio',
    formats: ['wav'],
    notes: 'CosyVoice3 TTS (OpenAI audio/speech shape): wav 24 kHz mono; voice ids are provider-specific.',
  },

  // ---- stable-diffusion.cpp local image generation. Qwen Image (Q4_K_M
  // GGUF, apache-2.0, QuantStack/Qwen-Image-GGUF) runs in sd-cli `img_gen`
  // mode with the Qwen2.5-VL text encoder and the qwen_image VAE. Measured on
  // Apple M3 Max/128 GiB (sd master-1248-c48ce01, Metal): 1024x1024/20 steps
  // ≈ 423 s per image, peak RSS ≈ 15.5 GiB. The capability list carries the
  // verified reference size; the adapter accepts arbitrary 8-aligned sizes
  // clamped to [256, 2048] per side — but latency scales super-linearly, so
  // anything beyond 1024 is a batch-mode decision, never an interactive one.
  'qwen-image': {
    id: 'qwen-image',
    protocol: PROTOCOL_SD_CLI_IMAGE,
    modality: 'image',
    sizes: ['1024x1024'],
    formats: ['png'],
    notes: 'Qwen Image Q4_K_M via local sd-cli (stable-diffusion.cpp): minutes per image (≈7 min @1024²/20 steps on M3 Max), offline/privacy/async-batch use only — never an interactive default. TEXT-TO-IMAGE ONLY: no reference image (this checkout carries no Qwen2.5-VL vision projector and the reference path is unverified ⇒ a reference image is refused).',
  },

  // ---- Qwen-Image-2.1 Uncensored (ChatR Labs Omni, Q4_K_M GGUF) via the same
  // local sd-cli `img_gen` sidecar. Three presets = the three VERIFIED
  // workflows behind the built-in profiles `local-qwen-image-uncensored`,
  // `-turbo4` and `-turbo8`. Timings are real runs on Apple M3 Max / 128 GiB
  // (sd master-1248-c48ce01, Metal): 512² 18.1 s / 27.9 s / 176.6 s (throttled,
  // ≈107 s cold) and 1024² 43.8 s / 98.5 s / 859.5 s (throttled, ≈529 s cold)
  // for turbo4 / turbo8 / main-35.
  //
  // Reference images (verified LOCALLY on 2026-12-18, sd master-1248-c48ce01):
  // `--ref-image <file> --llm_vision <Qwen3-VL mmproj>` performs the model's own
  // reference/edit conditioning — the subject follows the image while prompt +
  // size still drive the composition. Verified on all three workflows at
  // 512² (turbo4 ≈20 s, turbo8 ≈27 s, main-35 ≈179 s). `--ref-image` WITHOUT
  // vision weights is refused by sd-cli ("missing reference image slots"), and
  // `--init-img` at sd-cli's default strength is silently ignored, so only the
  // vision-backed path is declared. MULTIPLE reference images are accepted by
  // sd-cli but were NOT verified to use more than one (the observed result
  // followed a single reference), hence `maxReferenceImages: 1`.
  'qwen-image-2.1-uncensored': {
    id: 'qwen-image-2.1-uncensored',
    protocol: PROTOCOL_SD_CLI_IMAGE,
    modality: 'image',
    referenceImages: true,
    maxReferenceImages: 1,
    sizes: ['512x512', '1024x1024'],
    formats: ['png'],
    notes: 'Qwen-Image-2.1 Uncensored (ChatR Labs Omni Q4_K_M) via local sd-cli, OFFICIAL recipe: 35 steps, CFG 5.0, er_sde + simple, negative prompt " ". Measured ≈3 min @512² and ≈9–14 min @1024² on M3 Max — offline/async only. ONE reference image supported (--ref-image + --llm_vision mmproj, locally verified), not multiple.',
  },
  'qwen-image-2.1-uncensored-turbo4': {
    id: 'qwen-image-2.1-uncensored-turbo4',
    protocol: PROTOCOL_SD_CLI_IMAGE,
    modality: 'image',
    referenceImages: true,
    maxReferenceImages: 1,
    sizes: ['512x512', '1024x1024'],
    formats: ['png'],
    notes: 'Qwen-Image-2.1 Uncensored + 4-step Turbo LoRA via local sd-cli: 4 steps, CFG 1.0, er_sde + simple. Measured ≈18 s @512² and ≈44 s @1024² on M3 Max — the fast local image path. ONE reference image supported (--ref-image + --llm_vision mmproj, locally verified).',
  },
  'qwen-image-2.1-uncensored-turbo8': {
    id: 'qwen-image-2.1-uncensored-turbo8',
    protocol: PROTOCOL_SD_CLI_IMAGE,
    modality: 'image',
    referenceImages: true,
    maxReferenceImages: 1,
    sizes: ['512x512', '1024x1024'],
    formats: ['png'],
    notes: 'Qwen-Image-2.1 Uncensored + 8-step Turbo LoRA via local sd-cli: 8 steps, CFG 1.0, er_sde + simple. Measured ≈28 s @512² and ≈99 s @1024² on M3 Max — quality/latency middle ground. ONE reference image supported (--ref-image + --llm_vision mmproj, locally verified).',
  },

  // ---- Sakura MiniMax-H3 Uncensored (community GGUF, stable-diffusion.cpp).
  // Text encoder: webmp3/Sakura-MiniMax-H3-Uncensored-GGUF (Qwen3-VL-32B
  // abliterated, first 50 layers + vision tower); denoiser: the pruned FL2VA
  // GGUF + FP16 video VAE + FP32 audio VAE from webmp3/Sakura-MiniMax-H3-GGUF.
  // Each preset is one quant-matched encoder+denoiser pair; sizes/limits are
  // the model card's documented runnable settings (480x288 @22 frames/8 steps
  // verified by the author; 1344x768 is H3's 768p-class upper bound).
  'sakura-minimax-h3-uncensored-q4km': {
    id: 'sakura-minimax-h3-uncensored-q4km',
    protocol: PROTOCOL_SD_CLI_VIDEO,
    modality: 'video',
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 1,
    maxDurationSeconds: 15,
    sizes: ['480x288', '672x384', '1344x768'],
    formats: ['mp4'],
    notes: 'Sakura MiniMax-H3 Uncensored GGUF (Q4_K_M encoder + Q4_K_M FL2VA-pruned denoiser) via local sd-cli vid_gen; uncensored text encoder, community weights.',
  },
  'sakura-minimax-h3-uncensored-q5km': {
    id: 'sakura-minimax-h3-uncensored-q5km',
    protocol: PROTOCOL_SD_CLI_VIDEO,
    modality: 'video',
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 1,
    maxDurationSeconds: 15,
    sizes: ['480x288', '672x384', '1344x768'],
    formats: ['mp4'],
    notes: 'Sakura MiniMax-H3 Uncensored GGUF (Q5_K_M encoder + Q5_K_M FL2VA-pruned denoiser) via local sd-cli vid_gen; uncensored text encoder, community weights.',
  },
  'sakura-minimax-h3-uncensored-q6k': {
    id: 'sakura-minimax-h3-uncensored-q6k',
    protocol: PROTOCOL_SD_CLI_VIDEO,
    modality: 'video',
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 1,
    maxDurationSeconds: 15,
    sizes: ['480x288', '672x384', '1344x768'],
    formats: ['mp4'],
    notes: 'Sakura MiniMax-H3 Uncensored GGUF (Q6_K encoder + Q6_K FL2VA-pruned denoiser) via local sd-cli vid_gen; uncensored text encoder, community weights.',
  },
  'sakura-minimax-h3-uncensored-q8': {
    id: 'sakura-minimax-h3-uncensored-q8',
    protocol: PROTOCOL_SD_CLI_VIDEO,
    modality: 'video',
    firstFrame: true,
    lastFrame: true,
    minDurationSeconds: 1,
    maxDurationSeconds: 15,
    sizes: ['480x288', '672x384', '1344x768'],
    formats: ['mp4'],
    notes: 'Sakura MiniMax-H3 Uncensored GGUF (Q8_0 encoder + Q8_0 FL2VA-pruned denoiser) via local sd-cli vid_gen; largest/slowest variant, uncensored text encoder.',
  },
};

/** Preset ids in declared order. */
export const PRESET_MODEL_IDS: readonly string[] = Object.keys(MODEL_PRESETS);

/** Model ids for one protocol+modality, in declared order (config defaults). */
export function presetModels(protocol: ProtocolKind, modality: ModelCapabilitySpec['modality']): string[] {
  return Object.values(MODEL_PRESETS)
    .filter((p) => p.protocol === protocol && p.modality === modality)
    .map((p) => p.id);
}

/** Look up one preset; unknown ids return undefined (callers decide the policy). */
export function preset(modelId: string): ModelCapabilitySpec | undefined {
  return MODEL_PRESETS[modelId];
}

/**
 * Per-model capability map for an arbitrary list of ids. Unknown ids are kept
 * with their modality only (they are explicit configuration, not silently
 * dropped); this never changes routing.
 */
export function modelCapabilitiesFor(
  protocol: ProtocolKind,
  modalities: ReadonlyArray<ModelCapabilitySpec['modality']>,
  ids: readonly string[],
): Record<string, ModelCapabilitySpec> {
  const out: Record<string, ModelCapabilitySpec> = {};
  for (const id of ids) {
    const p = MODEL_PRESETS[id];
    const modality = p && p.protocol === protocol && modalities.includes(p.modality)
      ? p.modality
      : modalities[0];
    out[id] = p && p.protocol === protocol && p.modality === modality ? p : { id, protocol, modality: modality as ModelCapabilitySpec['modality'] };
  }
  return out;
}
