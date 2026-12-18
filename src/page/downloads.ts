/**
 * Offline H3 model-file download manager for the config page.
 *
 * Design (documented in README「离线模型下载」):
 *  - The download LIST lives in a user-editable manifest at
 *    `<dataDir>/downloads.json`. The shipped default lists the real, official
 *    MiniMax H3 files on Hugging Face (MiniMaxAI/MiniMax-H3) — every url is a
 *    plain https resolve URL the operator can swap (e.g. for the ModelScope
 *    mirror) before starting.
 *  - Each download is one background task: in-memory record + registration
 *    with the host Jobs registry (kind `synthmedia-download`) so progress and
 *    cancel also appear in the host Jobs UI — the same structural contract
 *    src/jobs.ts uses.
 *  - Resume: bytes land in `<downloadsDir>/<id>.part`; on (re)start a valid
 *    partial file is continued with an HTTP Range request; on completion the
 *    file is renamed to the final name atomically.
 *  - No path input ever comes from the network or the UI: target paths are
 *    derived from the manifest id (validated `[a-z0-9][a-z0-9._-]*`) inside
 *    the configured downloads directory only.
 * @module
 */
import { createHash } from 'node:crypto';
import { createWriteStream, createReadStream, existsSync, statSync, renameSync, unlinkSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import type { HostJobRegistry, HostJobHandle } from '../jobs.js';
import { isPrivateHost, resolvePublicHost, systemLookup } from './fetch-models.js';
import type { HostLookup } from './fetch-models.js';

const ID_RE = /^[a-z0-9][a-z0-9._-]*$/;

export interface DownloadEntry {
  readonly id: string;
  readonly name: string;
  /** Operator-filled http(s) URL (HF/ModelScope `resolve` urls redirect to the CDN); empty disables the entry. */
  readonly url: string;
  /** Advertised size in bytes when known (0/absent = unknown until headers). */
  readonly bytes?: number;
  /**
   * Expected SHA-256 of the completed file (lowercase hex). Verified once at
   * completion: a mismatch keeps the bytes as `<id>.bin.part` (retry resumes
   * or the operator deletes it) and marks the download failed — an unverified
   * artifact never silently becomes the final file.
   */
  readonly sha256?: string;
  /** Free-form operator note (NOT a provenance claim). */
  readonly notes?: string;
}

/** Mutable working shape of one progress record (internal). */
interface MutableProgress {
  id: string;
  name: string;
  status: 'idle' | 'running' | 'completed' | 'failed' | 'cancelled';
  downloadedBytes: number;
  totalBytes?: number;
  percent?: number;
  speedBps?: number;
  etaSeconds?: number;
  error?: string;
  file?: string;
  startedAt?: string;
  finishedAt?: string;
}

/** Public, immutable view of one download record. */
export type DownloadProgress = Readonly<MutableProgress>;

export interface DownloadManifest {
  readonly entries: readonly DownloadEntry[];
  readonly downloadsDir: string;
}

/**
 * Official MiniMax H3 download sources (open-sourced 2026-08-03):
 *  - Hugging Face: https://huggingface.co/MiniMaxAI/MiniMax-H3
 *    (file URL: .../resolve/main/<path>)
 *  - ModelScope mirror: https://modelscope.cn/models/MiniMax/MiniMax-H3
 *    (file URL: .../resolve/master/<path>)
 * Default variant: the repo ROOT pipeline (H3-Base weights, Diffusers
 * layout). Per the official docs (platform.minimax.io/docs/guides/
 * local-deploy-h3 and the HF model card, verified 2026-11-13): the
 * open-sourced release is H3-Base only, shipped as the FL2VA and Ref2VA
 * checkpoints in this one repo. H3-Context-IR is a hosted preprocessing
 * system that was NOT open-sourced, and H3-Regenerate-2K is "not yet
 * open-sourced" — neither has a separate weight repo, so this file list
 * covers everything currently downloadable from the official sources.
 * The list below mirrors the root pipeline's full file set (per the HF
 * tree, verified 2026-11-13): transformer (14 shards), transformer_ref
 * (14 shards, reference pipeline), text_encoder (14 shards), vae (3
 * shards), audio_vae, tokenizer/processor configs. FL2VA/Ref2VA subtrees
 * duplicate the same components and are intentionally NOT listed; add them
 * in your downloads.json if you need those sub-pipelines.
 */
const H3_HF_BASE = 'https://huggingface.co/MiniMaxAI/MiniMax-H3/resolve/main';
const H3_MS_BASE = 'https://modelscope.cn/models/MiniMax/MiniMax-H3/resolve/master';

/** Root-pipeline file paths, relative to the repo root. */
const H3_FILES: readonly string[] = [
  'model_index.json',
  'modular_model_index.json',
  'LICENSE',
  'README.md',
  'scheduler/scheduler_config.json',
  'audio_scheduler/scheduler_config.json',
  'processor/chat_template.json',
  'processor/merges.txt',
  'processor/preprocessor_config.json',
  'processor/tokenizer.json',
  'processor/tokenizer_config.json',
  'processor/video_preprocessor_config.json',
  'processor/vocab.json',
  'tokenizer/merges.txt',
  'tokenizer/tokenizer.json',
  'tokenizer/tokenizer_config.json',
  'tokenizer/vocab.json',
  'audio_vae/config.json',
  'audio_vae/diffusion_pytorch_model.safetensors',
  ...Array.from({ length: 14 }, (_, i) => `text_encoder/model-${String(i + 1).padStart(5, '0')}-of-00014.safetensors`),
  'text_encoder/model.safetensors.index.json',
  'text_encoder/config.json',
  'text_encoder/chat_template.json',
  'text_encoder/merges.txt',
  'text_encoder/preprocessor_config.json',
  'text_encoder/tokenizer.json',
  'text_encoder/tokenizer_config.json',
  'text_encoder/video_preprocessor_config.json',
  'text_encoder/vocab.json',
  ...Array.from({ length: 14 }, (_, i) => `transformer/diffusion_pytorch_model-${String(i + 1).padStart(5, '0')}-of-00014.safetensors`),
  'transformer/diffusion_pytorch_model.safetensors.index.json',
  'transformer/config.json',
  ...Array.from({ length: 14 }, (_, i) => `transformer_ref/diffusion_pytorch_model-${String(i + 1).padStart(5, '0')}-of-00014.safetensors`),
  'transformer_ref/diffusion_pytorch_model.safetensors.index.json',
  'transformer_ref/config.json',
  ...Array.from({ length: 3 }, (_, i) => `vae/diffusion_pytorch_model-${String(i + 1).padStart(5, '0')}-of-00003.safetensors`),
  'vae/diffusion_pytorch_model.safetensors.index.json',
  'vae/config.json',
];

/**
 * Qwen Image weight trio + the pinned sd-cli binary build for the local
 * `sd-cli-image` sidecar (backend `local-qwen-image`). Sizes and SHA-256 are
 * the MEASURED values from the 2026-12-16 end-to-end verification run
 * (.bench-qwen-image/REPORT.md, HF LFS metadata cross-checked); the license
 * is apache-2.0 (QuantStack/Qwen-Image-GGUF). The sd-cli asset is pinned to
 * release master-1248-c48ce01, commit c48ce0100162b7ee95638844b5d21602b5f7f4fc
 * — the exact build the verification ran on (macOS arm64; other platforms
 * pick their asset from the same release page). The zip lands as
 * `sd-cli.macos-arm64.zip.bin` and must be extracted manually once
 * (`unzip` then point SYNTHMEDIA_SDCLI_BIN at the sd-cli inside — the binary
 * needs its sibling libstable-diffusion.dylib).
 */
const QWEN_IMAGE_ENTRIES: readonly DownloadEntry[] = [
  {
    id: 'qwen-image.diffusion-q4km.gguf',
    name: 'Qwen Image diffusion model (Q4_K_M GGUF)',
    url: 'https://huggingface.co/QuantStack/Qwen-Image-GGUF/resolve/main/Qwen_Image-Q4_K_M.gguf',
    bytes: 13_065_746_976,
    sha256: '645473886d7dbb0103f84c563c798f7b0867293d919752d4d6be6a432b0bc988',
    notes: 'Qwen Image 扩散模型（apache-2.0），sd-cli --diffusion-model。校验值 = 2026-12-16 实测 SHA256（与 HF LFS metadata 一致）。',
  },
  {
    id: 'qwen-image.textenc-qwen25vl-q4km.gguf',
    name: 'Qwen2.5-VL-7B-Instruct text encoder (Q4_K_M GGUF)',
    url: 'https://huggingface.co/mradermacher/Qwen2.5-VL-7B-Instruct-GGUF/resolve/main/Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf',
    bytes: 4_683_072_512,
    sha256: '0f00a930ba3108b6861ddadf74d8ebbd82e257c63eba728e62c3e8970f5eed94',
    notes: 'Qwen Image 文本编码器，sd-cli --llm（注意：文生图不需要 mmproj/vision 权重；图像编辑是 follow-up）。',
  },
  {
    id: 'qwen-image.vae.safetensors',
    name: 'Qwen Image VAE (safetensors)',
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image/resolve/main/split_files/vae/qwen_image_vae.safetensors',
    bytes: 253_806_246,
    sha256: 'a70580f0213e67967ee9c95f05bb400e8fb08307e017a924bf3441223e023d1f',
    notes: 'Qwen Image VAE，sd-cli --vae。VAE 解码约占单图耗时 17%。',
  },
  {
    id: 'sd-cli.macos-arm64.zip',
    name: 'stable-diffusion.cpp sd-cli binary (macOS arm64, pinned master-1248-c48ce01)',
    url: 'https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1248-c48ce01/sd-master-c48ce01-bin-Darwin-macOS-26.7.3-arm64.zip',
    bytes: 48_616_222,
    sha256: '433e0b33288585e8db454cf8800b99713cc50ce34ced434c72a74e81e8070e55',
    notes: 'pinned release master-1248-c48ce01（commit c48ce0100162b7ee95638844b5d21602b5f7f4fc，实测验证构建）。zip 下载后需手工解压一次：unzip <id>.bin -d <dir>，再把 SYNTHMEDIA_SDCLI_BIN 指到其中的 sd-cli（依赖同目录 libstable-diffusion.dylib）。其他平台从同一 release 页自取资产。',
  },
];

/**
 * Optional built-in community model family: Sakura MiniMax-H3 Uncensored GGUF
 * (stable-diffusion.cpp `vid_gen`, profile `local-h3-sakura`).
 *
 *  - Text encoders (uncensored/abliterated Qwen3-VL-32B-Instruct, first 50
 *    layers + vision tower) come from the requested repo
 *    https://huggingface.co/webmp3/Sakura-MiniMax-H3-Uncensored-GGUF
 *    (Q4_K_M / Q5_K_M / Q6_K / Q8_0 — pick ONE).
 *  - The model card's run also requires a pruned FL2VA GGUF denoiser and the
 *    video/audio VAEs, which live in the sibling repo
 *    https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF
 *    (quant-matched denoiser — pick ONE — plus both VAEs).
 *
 * Sizes are HF LFS byte sizes; sha256 values are the HF LFS oids, which match
 * the repo's published SHA256SUMS. Entries are optional: nothing downloads
 * until the operator starts it. Files land flat as <id>.bin under downloads/,
 * exactly the paths the `local-h3-sakura` profile's modelFiles expects.
 */
const SAKURA_H3_REPO = 'https://huggingface.co/webmp3/Sakura-MiniMax-H3-Uncensored-GGUF/resolve/main';
const SAKURA_H3_DENOISER_REPO = 'https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF/resolve/main';

const SAKURA_H3_ENTRIES: readonly DownloadEntry[] = [
  {
    id: 'sakura-h3.textenc-uncensored-q4km.gguf',
    name: 'Sakura MiniMax-H3 Uncensored text encoder (Q4_K_M GGUF)',
    url: `${SAKURA_H3_REPO}/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q4_K_M-14.05GiB.gguf`,
    bytes: 15_084_123_104,
    sha256: '6e75ecb2dd872e7d459553c7991b8e1ac11ee7149a07b6beac777209f6adfe01',
    notes: 'webmp3/Sakura-MiniMax-H3-Uncensored-GGUF（去审查/abliterated Qwen3-VL-32B-Instruct 文本编码器，前 50 层）；sd-cli --llm。四档编码器任选其一；最小可用档，需搭配 FL2VA GGUF 去噪器 + 双 VAE（见 sakura-h3.fl2va-* / *.vae 条目）。',
  },
  {
    id: 'sakura-h3.textenc-uncensored-q5km.gguf',
    name: 'Sakura MiniMax-H3 Uncensored text encoder (Q5_K_M GGUF)',
    url: `${SAKURA_H3_REPO}/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q5_K_M-17.00GiB.gguf`,
    bytes: 18_251_265_184,
    sha256: '643cad10205b02c6ed860efc88dbc040204238f90914f646959403304cd17ee1',
    notes: 'webmp3/Sakura-MiniMax-H3-Uncensored-GGUF 文本编码器 Q5_K_M 档（含自算 imatrix）；sd-cli --llm，四档任选其一。',
  },
  {
    id: 'sakura-h3.textenc-uncensored-q6k.gguf',
    name: 'Sakura MiniMax-H3 Uncensored text encoder (Q6_K GGUF)',
    url: `${SAKURA_H3_REPO}/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q6_K-20.13GiB.gguf`,
    bytes: 21_616_356_128,
    sha256: '959e6cd50ac46f718341a39f2cd347f0714151ddf3b5e4f24004a6f80b19919d',
    notes: 'webmp3/Sakura-MiniMax-H3-Uncensored-GGUF 文本编码器 Q6_K 档（含自算 imatrix）；sd-cli --llm，四档任选其一。',
  },
  {
    id: 'sakura-h3.textenc-uncensored-q8.gguf',
    name: 'Sakura MiniMax-H3 Uncensored text encoder (Q8_0 GGUF)',
    url: `${SAKURA_H3_REPO}/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q8_0-25.60GiB.gguf`,
    bytes: 27_492_749_824,
    sha256: '01cb313d0384272ac697d507edee5ea216182677112666f2be1a7380f896675f',
    notes: 'webmp3/Sakura-MiniMax-H3-Uncensored-GGUF 文本编码器 Q8_0 档（最高保真、最大体积）；sd-cli --llm，四档任选其一；与 Q8_0 去噪器同载可能显存不足。',
  },
  {
    id: 'sakura-h3.fl2va-q4km.gguf',
    name: 'Sakura MiniMax-H3 FL2VA pruned denoiser (Q4_K_M GGUF)',
    url: `${SAKURA_H3_DENOISER_REPO}/Sakura-MiniMax-H3-FL2VA-Pruned-Q4_K_M-11.71GiB.gguf`,
    bytes: 12_575_954_688,
    sha256: 'cd443da5b22a8b7037e45f4b1383a44fd90d4dbde9e69d0a75e8834fcf0677f6',
    notes: 'webmp3/Sakura-MiniMax-H3-GGUF 的剪枝 FL2VA 去噪器；sd-cli --diffusion-model。四档任选其一，与所选编码器档位配对即可（模型卡推荐最小组合：Q4_K_M 编码器 + Q4_K_M 去噪器 + 双 VAE ≈ 33 GiB）。',
  },
  {
    id: 'sakura-h3.fl2va-q5km.gguf',
    name: 'Sakura MiniMax-H3 FL2VA pruned denoiser (Q5_K_M GGUF)',
    url: `${SAKURA_H3_DENOISER_REPO}/Sakura-MiniMax-H3-FL2VA-Pruned-Q5_K_M-13.78GiB.gguf`,
    bytes: 14_791_788_672,
    sha256: '0d79ccc398553442194ace3e89973d411e8b12eec1702fd0189a8c3ea8396980',
    notes: 'webmp3/Sakura-MiniMax-H3-GGUF 剪枝 FL2VA 去噪器 Q5_K_M 档；sd-cli --diffusion-model，四档任选其一。',
  },
  {
    id: 'sakura-h3.fl2va-q6k.gguf',
    name: 'Sakura MiniMax-H3 FL2VA pruned denoiser (Q6_K GGUF)',
    url: `${SAKURA_H3_DENOISER_REPO}/Sakura-MiniMax-H3-FL2VA-Pruned-Q6_K-15.42GiB.gguf`,
    bytes: 16_553_660_256,
    sha256: '13e00e4755bacab3e0ede786cefe48ccf6d585942cd2df28d91ca57a66f7667d',
    notes: 'webmp3/Sakura-MiniMax-H3-GGUF 剪枝 FL2VA 去噪器 Q6_K 档；sd-cli --diffusion-model，四档任选其一。',
  },
  {
    id: 'sakura-h3.fl2va-q8.gguf',
    name: 'Sakura MiniMax-H3 FL2VA pruned denoiser (Q8_0 GGUF)',
    url: `${SAKURA_H3_DENOISER_REPO}/Sakura-MiniMax-H3-FL2VA-Pruned-Q8_0-19.94GiB.gguf`,
    bytes: 21_411_455_616,
    sha256: '83ff33e9fc9430306d239d825fb67f339b714fc47ed1c0cbdfe68c7fc7ae6bfc',
    notes: 'webmp3/Sakura-MiniMax-H3-GGUF 剪枝 FL2VA 去噪器 Q8_0 档（最高保真、最大体积）；sd-cli --diffusion-model，四档任选其一。',
  },
  {
    id: 'sakura-h3.video-vae.safetensors',
    name: 'Sakura MiniMax-H3 video VAE (fp16 safetensors)',
    url: `${SAKURA_H3_DENOISER_REPO}/minimax_h3_video_vae_fp16.safetensors`,
    bytes: 5_207_808_496,
    sha256: '7c1f131492e7eddacaac9069a61b81bdd39de5cc96561e677c5eab1cdce5e522',
    notes: 'webmp3/Sakura-MiniMax-H3-GGUF 随附视频 VAE；sd-cli --vae。运行 Sakura 组合的必需件。',
  },
  {
    id: 'sakura-h3.audio-vae.safetensors',
    name: 'Sakura MiniMax-H3 audio VAE (fp32 safetensors)',
    url: `${SAKURA_H3_DENOISER_REPO}/minimax_h3_audio_vae_fp32.safetensors`,
    bytes: 605_254_808,
    sha256: '8e505d95dd1561d47abd43d4238fd40d9bb1ae9e147ed0a4cba778d76ae4db48',
    notes: 'webmp3/Sakura-MiniMax-H3-GGUF 随附音频 VAE；sd-cli --audio-vae。运行 Sakura 组合的必需件。',
  },
];

/** Shipped default manifest: real official H3 urls (operator-editable). */
export function defaultManifest(downloadsDir: string): DownloadManifest {
  return {
    downloadsDir,
    entries: [
      ...H3_FILES.map((rel) => {
        const id = `minimax-h3.${rel.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`.replace(/\.+$/, '');
        return {
          id,
          name: `MiniMax H3: ${rel}`,
          url: `${H3_HF_BASE}/${rel}`,
          notes: `官方 HF 源；备选 ModelScope 镜像：${H3_MS_BASE}/${rel}。文件落在 <downloadsDir>/<id>.bin（开源发布仅含 H3-Base：FL2VA/Ref2VA 两个 checkpoint；H3-Context-IR 为托管预处理系统、H3-Regenerate-2K 尚未开源，均无独立权重可下载）。`,
        };
      }),
      ...QWEN_IMAGE_ENTRIES,
      ...SAKURA_H3_ENTRIES,
    ],
  };
}

/** Schema-validate a manifest read from disk; any malformed entry is dropped. */
export function validateManifest(raw: unknown, downloadsDir: string): DownloadManifest {
  const dir = typeof (raw as Record<string, unknown> | null)?.['downloadsDir'] === 'string' && (raw as Record<string, unknown>)['downloadsDir'] !== ''
    ? String((raw as Record<string, unknown>)['downloadsDir'])
    : downloadsDir;
  const entriesRaw = (raw as Record<string, unknown> | null)?.['entries'];
  const entries: DownloadEntry[] = [];
  if (Array.isArray(entriesRaw)) {
    for (const e of entriesRaw) {
      if (e === null || typeof e !== 'object' || Array.isArray(e)) continue;
      const rec = e as Record<string, unknown>;
      const id = rec['id'];
      if (typeof id !== 'string' || !ID_RE.test(id)) continue;
      const url = typeof rec['url'] === 'string' ? rec['url'] : '';
      const entry: DownloadEntry = {
        id,
        name: typeof rec['name'] === 'string' ? rec['name'] : id,
        url,
        ...(typeof rec['notes'] === 'string' ? { notes: rec['notes'] } : {}),
        ...(typeof rec['bytes'] === 'number' && rec['bytes'] > 0 ? { bytes: rec['bytes'] } : {}),
        ...(typeof rec['sha256'] === 'string' && /^[0-9a-f]{64}$/.test(rec['sha256']) ? { sha256: rec['sha256'] } : {}),
      };
      entries.push(entry);
    }
  }
  return { downloadsDir: dir, entries };
}

/** A tiny stream-source abstraction so tests can mock the wire. */
export interface ByteSource {
  /** Status + optional total size from headers. */
  respond(url: string, rangeStart?: number): Promise<{ status: number; totalBytes?: number; stream: AsyncIterable<Uint8Array> }>;
}

/** Max redirects followed per download (HF/ModelScope 302 to their CDN). */
const MAX_REDIRECTS = 5;
/** Redirect statuses we follow (303 "see other" is not used for file downloads). */
const REDIRECT_STATUSES = new Set([301, 302, 307, 308]);

/**
 * One node:http(s) GET; resolves status + headers + the raw response.
 *
 * `controlledLookup` (when given) is passed as the http.request `lookup`
 * option: the socket can only ever connect to an address the guard has just
 * verified as public, which closes the classic check-then-connect DNS
 * rebinding window (a second resolution between check and connect cannot
 * swap in a private address — the lookup itself re-verifies every answer and
 * refuses before any socket exists). For https the Host header and TLS SNI
 * (options.servername) keep coming from the URL hostname; only the DNS step
 * is intercepted.
 */
function rawRequest(
  parsed: URL,
  rangeStart?: number,
  controlledLookup?: LookupFunction,
): Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; stream: import('node:http').IncomingMessage }> {
  return new Promise((res, rej) => {
    const req = (parsed.protocol === 'https:' ? httpsRequest : httpRequest)(
      parsed,
      {
        ...(rangeStart && rangeStart > 0 ? { headers: { Range: `bytes=${rangeStart}-` } } : {}),
        ...(controlledLookup ? { lookup: controlledLookup } : {}),
      },
      (resp) => {
        res({ status: resp.statusCode ?? 0, headers: resp.headers, stream: resp });
      },
    );
    req.on('error', rej);
    req.end(); // GET has no body, but end() is what flushes the request.
  });
}

/**
 * Build a node `lookup` function that resolves the hostname through the
 * injectable HostLookup, re-verifies that EVERY answer is public, and hands
 * the first verified address to the socket. This is the anti-TOCTOU half of
 * the guard: the connection cannot re-resolve behind the check because there
 * is no second, unverified resolution — this function IS the resolution.
 */
function verifiedLookupOf(lookup: HostLookup): LookupFunction {
  return (hostname, _opts, callback) => {
    resolvePublicHost(hostname, lookup, '连接前').then((r) => {
      if (!r.ok) {
        // The typedef requires a place-address even on error; the empty string
        // is never used because err aborts the connection attempt.
        callback(new Error(`download: redirect target DNS check failed: ${r.reason} (SSRF)`), '');
        return;
      }
      const address = r.addresses[0]!;
      callback(null, address, address.includes(':') ? 6 : 4);
    }, (err) => callback(err instanceof Error ? err : new Error(String(err)), ''));
  };
}

/**
 * Build the default ByteSource over node:http(s) GET with a Range header on
 * resume. Follows up to MAX_REDIRECTS 301/302/307/308 hops (HF/ModelScope
 * resolve URLs 302 to their CDN), re-sending the Range header on every hop.
 * Each redirect Location is SSRF-guarded at TWO levels so a public URL cannot
 * bounce the downloader at an internal address:
 *  - literal: loopback/private/link-local hostnames are refused via the
 *    shared isPrivateHost check;
 *  - DNS: the redirect hostname is then resolved through resolvePublicHost
 *    (same guard as the model-list fetch channel) and ANY private/loopback/
 *    link-local/CGNAT/ULA/IPv4-mapped answer refuses the hop — this catches
 *    rebinding names such as 127.0.0.1.nip.io whose literal host is public
 *    but whose DNS answer is not. An exact allowRedirectHost match can only
 *    WIDEN the guard (tests use it to point at a local mock origin); hosts it
 *    allows skip both levels.
 *  - TOCTOU: for DNS redirect targets the connection itself uses a controlled
 *    `lookup` (verifiedLookupOf) so the socket binds to a re-verified public
 *    address; HTTPS keeps Host/SNI from the URL hostname.
 * The first URL of a download is intentionally not DNS-guarded (operator-
 * supplied manifest); the final response must still be 200/206 (enforced by
 * DownloadManager.run).
 */
export function createHttpByteSource(opts: {
  allowRedirectHost?: (hostname: string) => boolean;
  /** Injectable DNS resolver (tests mock it; production uses system A/AAAA). */
  lookup?: HostLookup;
} = {}): ByteSource {
  const lookup = opts.lookup ?? systemLookup;
  return {
    async respond(url, rangeStart) {
      let current = url;
      for (let hops = 0; ; hops++) {
        let parsed: URL;
        try {
          parsed = new URL(current);
        } catch {
          throw new Error(`invalid download URL: ${current}`);
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error(`download URL must be http(s): ${current}`);
        }
        const host = parsed.hostname.replace(/^\[|\]$/g, '').trim();
        const widened = hops > 0 && isPrivateHost(host) && !!opts.allowRedirectHost?.(host);
        let controlledLookup: LookupFunction | undefined;
        if (hops > 0 && !widened) {
          if (isPrivateHost(host)) {
            throw new Error(`download: redirect target ${current} is a private/loopback address — refused (SSRF)`);
          }
          // DNS-level check before connecting (fetch-models resolvePublicHost):
          // every resolved address must be public, fail-closed on empty/error.
          const resolved = await resolvePublicHost(host, lookup, '重定向跳转前');
          if (!resolved.ok) {
            throw new Error(`download: redirect target ${current}: ${resolved.reason} (SSRF)`);
          }
          const isIpLiteral = host.includes(':') || /^[\d.]+$/.test(host);
          if (!isIpLiteral) {
            // DNS name (not an IP literal): pin the connection to a re-verified
            // address so the socket cannot resolve behind the check.
            controlledLookup = verifiedLookupOf(lookup);
          }
        }
        const resp = await rawRequest(parsed, rangeStart, controlledLookup);
        if (REDIRECT_STATUSES.has(resp.status)) {
          resp.stream.destroy();
          if (hops >= MAX_REDIRECTS) {
            throw new Error(`download: more than ${MAX_REDIRECTS} redirects starting at ${url}`);
          }
          const loc = resp.headers['location'];
          if (typeof loc !== 'string' || loc === '') {
            throw new Error(`download: HTTP ${resp.status} redirect without Location from ${current}`);
          }
          current = new URL(loc, parsed).toString();
          continue;
        }
        const lenHeader = resp.headers['content-length'];
        const rangeHeader = resp.headers['content-range'];
        let totalBytes: number | undefined;
        if (typeof rangeHeader === 'string') {
          const m = /\/(\d+)$/.exec(rangeHeader);
          if (m) totalBytes = Number(m[1]);
        } else if (typeof lenHeader === 'string') {
          totalBytes = Number(lenHeader) + (rangeStart ?? 0);
        }
        return {
          status: resp.status,
          ...(totalBytes !== undefined && Number.isFinite(totalBytes) ? { totalBytes } : {}),
          stream: resp.stream,
        };
      }
    },
  };
}

/** Production byte source: strict SSRF guard on every redirect hop. */
export const httpByteSource: ByteSource = createHttpByteSource();

interface RunningState {
  readonly record: MutableProgress;
  controller: AbortController;
}

/**
 * Download manager. All state is in-memory (a restarted host restarts
 * nothing automatically — an operator re-clicks, and the .part file makes
 * that cheap).
 */
export class DownloadManager {
  private readonly running = new Map<string, RunningState>();
  private readonly finished = new Map<string, DownloadProgress>();
  private hostJobs?: HostJobRegistry;
  private manifest: DownloadManifest;

  constructor(
    manifest: DownloadManifest,
    private readonly source: ByteSource = httpByteSource,
    hostJobs?: HostJobRegistry,
  ) {
    this.manifest = manifest;
    this.hostJobs = hostJobs && typeof hostJobs.start === 'function' ? hostJobs : undefined;
  }

  attachHostJobs(hostJobs?: HostJobRegistry): void {
    this.hostJobs = hostJobs && typeof hostJobs.start === 'function' ? hostJobs : undefined;
  }

  setManifest(manifest: DownloadManifest): void {
    this.manifest = manifest;
  }

  manifestNow(): DownloadManifest {
    return this.manifest;
  }

  list(): DownloadProgress[] {
    const done: DownloadProgress[] = [...this.finished.values()];
    const run: DownloadProgress[] = [...this.running.values()].map((s) => s.record);
    return [...run, ...done].sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  }

  /** Load manifest from disk (with corrupt-file fallback to defaults). */
  async loadManifest(path: string): Promise<DownloadManifest> {
    let loaded: DownloadManifest;
    try {
      const text = await readFile(path, 'utf8');
      loaded = validateManifest(JSON.parse(text), this.manifest.downloadsDir);
      if (loaded.entries.length === 0) loaded = this.manifest;
      else {
        // Additive merge: a manifest written by an older plugin version keeps
        // its entries and gains newly shipped built-in entries (same id is
        // never overwritten, so operator edits and custom entries survive).
        const known = new Set(loaded.entries.map((e) => e.id));
        const added = this.manifest.entries.filter((e) => !known.has(e.id));
        if (added.length > 0) loaded = { ...loaded, entries: [...loaded.entries, ...added] };
      }
    } catch {
      loaded = this.manifest; // missing or corrupt → shipped defaults
      await this.saveManifest(path).catch(() => undefined);
    }
    this.setManifest(loaded);
    return loaded;
  }

  async saveManifest(path: string): Promise<void> {
    await writeFile(path, JSON.stringify(this.manifest, null, 2), 'utf8');
  }

  /**
   * Start (or resume) one manifest entry. Refuses: unknown id, empty/non-http
   * url, already running. Returns the initial progress record.
   */
  async start(id: string): Promise<DownloadProgress> {
    const entry = this.manifest.entries.find((e) => e.id === id);
    if (!entry) throw new Error(`download: unknown model id '${id}'`);
    if (!/^https?:\/\/.+/.test(entry.url)) throw new Error(`download '${id}': downloads.json 中该条目缺少有效 http(s) URL`);
    if (this.running.has(id)) throw new Error(`download '${id}' already running`);

    const targetPath = join(resolve(this.manifest.downloadsDir), `${id}.bin`);
    const partPath = `${targetPath}.part`;
    let resumeFrom = 0;
    if (existsSync(partPath)) {
      const size = statSync(partPath).size;
      if (Number.isFinite(size) && size > 0) resumeFrom = size;
    }

    const controller = new AbortController();
    const startedAt = new Date().toISOString();
    const record: RunningState['record'] = {
      id,
      name: entry.name,
      status: 'running',
      downloadedBytes: resumeFrom,
      ...(entry.bytes ? { totalBytes: entry.bytes } : {}),
      startedAt,
    };
    this.running.set(id, { record, controller });

    // Host Jobs UI face (best-effort, same contract as generation jobs).
    let hostHandle: HostJobHandle | undefined;
    if (this.hostJobs) {
      try {
        this.hostJobs.start({
          kind: 'synthmedia-download',
          label: `下载 ${entry.name}`,
          run: (job) => {
            hostHandle = job;
            return {
              cancel: () => this.cancel(id).catch(() => undefined),
              done: new Promise<{ status: 'completed' | 'killed' | 'failed'; detail?: string }>((res) => {
                const check = () => {
                  const r = this.running.get(id) ?? undefined;
                  const f = this.finished.get(id);
                  if (f) {
                    res(f.status === 'completed' ? { status: 'completed' } : f.status === 'cancelled' ? { status: 'killed', detail: f.error } : { status: 'failed', detail: f.error });
                  } else if (!r) {
                    res({ status: 'failed', detail: 'download vanished' });
                  } else {
                    setTimeout(check, 500);
                  }
                };
                check();
              }),
            };
          },
        });
      } catch {
        hostHandle = undefined;
      }
    }

    void this.run(entry, record, controller, partPath, targetPath, resumeFrom, hostHandle).catch(() => undefined);
    return record;
  }

  private async run(
    entry: DownloadEntry,
    record: RunningState['record'],
    controller: AbortController,
    partPath: string,
    targetPath: string,
    resumeFrom: number,
    hostHandle?: HostJobHandle,
  ): Promise<void> {
    let lastTick = Date.now();
    let lastBytes = resumeFrom;
    let sink: import('node:fs').WriteStream | undefined;
    let abortListener: (() => void) | undefined;
    const onProgress = (bytes: number, total?: number): void => {
      const now = Date.now();
      record.downloadedBytes = bytes;
      if (total !== undefined && Number.isFinite(total) && total > 0) {
        record.totalBytes = total;
        record.percent = Math.min(100, Math.round((bytes / total) * 1000) / 10);
        if (bytes > lastBytes) {
          const dt = (now - lastTick) / 1000;
          if (dt >= 0.5) {
            record.speedBps = Math.round((bytes - lastBytes) / dt);
            record.etaSeconds = record.speedBps && record.speedBps > 0 ? Math.max(0, Math.round((total - bytes) / record.speedBps)) : undefined;
            lastTick = now;
            lastBytes = bytes;
          }
        }
      }
      hostHandle?.updateProgress(this.progressLine(record));
    };
    try {
      const resp = await this.source.respond(entry.url, resumeFrom > 0 ? resumeFrom : undefined);
      if (resp.status !== 200 && resp.status !== 206) {
        throw new Error(`download '${entry.id}': HTTP ${resp.status}`);
      }
      await mkdir(resolve(this.manifest.downloadsDir), { recursive: true });
      if (resumeFrom === 0 || resp.status !== 206) {
        // Server ignored Range → start over.
        record.downloadedBytes = 0;
        resumeFrom = 0;
      }
      const flags = resumeFrom > 0 ? 'a' : 'w';
      const out = createWriteStream(partPath, { flags });
      sink = out;
      let written = resumeFrom;
      const done = new Promise<void>((res, rej) => {
        out.on('error', rej);
        out.on('finish', () => res());
      });
      // Manual iteration raced against the abort signal: a cancel must stop
      // the copy loop immediately even when the source is a slow/mock stream
      // that does not react to destruction.
      const iterator = (resp.stream as AsyncIterableIterator<Uint8Array>)[Symbol.asyncIterator]();
      const aborted = new Promise<never>((_, rej) => {
        const onAbort = (): void => rej(new Error('cancelled'));
        if (controller.signal.aborted) onAbort();
        else {
          controller.signal.addEventListener('abort', onAbort, { once: true });
          abortListener = () => controller.signal.removeEventListener('abort', onAbort);
        }
      });
      try {
        for (;;) {
          const next = await Promise.race([iterator.next(), aborted]);
          if (next.done) break;
          out.write(Buffer.from(next.value));
          written += next.value.byteLength;
          onProgress(written, record.totalBytes ?? resp.totalBytes);
        }
      } finally {
        abortListener?.();
        void (iterator as { return?: () => Promise<unknown> }).return?.();
      }
      out.end();
      await done;
      if (entry.sha256) {
        // One-shot integrity check at completion. A mismatch does NOT promote
        // the bytes: they stay as .part (a retry may overwrite/resume, or the
        // operator deletes them), never reaching the consumer path.
        onProgress(written, record.totalBytes ?? resp.totalBytes);
        const digest = await sha256File(partPath);
        if (digest !== entry.sha256) {
          throw new Error(
            `download '${entry.id}': sha256 mismatch (got ${digest.slice(0, 16)}…, expected ${entry.sha256.slice(0, 16)}…) — bytes kept as .part, NOT promoted; investigate the mirror or delete the .part and retry`,
          );
        }
      }
      renameSync(partPath, targetPath);
      record.status = 'completed';
      record.percent = 100;
      record.file = targetPath;
      record.finishedAt = new Date().toISOString();
    } catch (err) {
      const message = controller.signal.aborted || String((err as Error)?.message ?? '').includes('cancelled')
        ? 'download cancelled'
        : String((err as Error)?.message ?? err);
      record.status = controller.signal.aborted ? 'cancelled' : 'failed';
      record.error = message;
      record.finishedAt = new Date().toISOString();
    } finally {
      abortListener?.();
      // Flush whatever is still buffered so a later resume sees ALL bytes the
      // copy loop already wrote (write streams buffer silently).
      if (sink && !sink.writableFinished) {
        const flushed = sink;
        await new Promise<void>((res) => { flushed.end(() => res()); });
      }
      this.running.delete(record.id);
      const snapshot: DownloadProgress = { ...record };
      this.finished.set(record.id, snapshot);
      // Cancel/failure keeps the .part file so a later start resumes where it
      // left off; only a completed download renames it to the final name.
    }
  }

  private progressLine(r: DownloadProgress): string {
    const pct = r.percent !== undefined ? `${r.percent}%` : '…';
    const speed = r.speedBps ? `, ${(r.speedBps / 1024 / 1024).toFixed(1)} MiB/s` : '';
    return `${pct} (${Math.round(r.downloadedBytes / 1024 / 1024)} MiB${speed})`;
  }

  /** Cooperative cancel; a running download keeps its .part for resume. */
  async cancel(id: string): Promise<void> {
    const state = this.running.get(id);
    if (!state) throw new Error(`download '${id}' is not running`);
    state.controller.abort();
  }

  /** Remove a finished record from the list view. */
  dismiss(id: string): void {
    this.finished.delete(id);
  }

  /** Abort everything (dispose). */
  dispose(): void {
    for (const [, s] of this.running) s.controller.abort();
    this.running.clear();
  }
}

/** Streamed SHA-256 of one file (hex) — large GGUFs never enter memory. */
export function sha256File(path: string): Promise<string> {
  return new Promise((res, rej) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', rej);
    stream.on('end', () => res(hash.digest('hex')));
  });
}

/** Read a text file if present; otherwise undefined (never throws). */
export async function readOptionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

export { join as joinPath, unlinkSync, createReadStream };
