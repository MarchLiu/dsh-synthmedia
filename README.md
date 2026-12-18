# dsh-synthmedia

Provider-agnostic **media generation for DSH agents**, built on three decoupled
layers so any compatible gateway can be added **by configuration only**:

| Layer | File(s) | What it owns | What it must NOT contain |
|---|---|---|---|
| **ProtocolAdapter** | `src/backends/*.ts` | the wire protocol only | provider ids, base URLs, credentials |
| **ProviderProfile** | `src/config.ts`, `BackendConfig` | id, protocol, baseURL, credential **reference**, path mapping, timeouts, static defaults | protocol logic, secrets |
| **ModelCapability** | `src/presets.ts`, `ModelCapabilitySpec` | modality, duration/size/format limits, the protocol a model speaks | URLs, credentials, provider ids |

Every job lands in a unified async `JobManager` (persisted records + artifacts on
disk, progress, cancel, timeout, sanitized errors) and, when the deployment
provides the DSH jobs service (`ctx.get('jobs')`, late-bound via
`ctx.inject(['jobs'], …)`), is also registered in the **DSH Jobs UI** (kind
`synthmedia`, owner = initiating agent session, live progress, mapped terminal
outcome). Five agent tools are exposed:
`synthmedia_capabilities` / `generate` / `status` / `wait` / `cancel`.

## Protocols

| Protocol id | Adapter | Official shape | Default presets |
|---|---|---|---|
| `volcengine-ark-compatible` | `backends/ark.ts` | Video: `POST/GET/DELETE /contents/generations/tasks` ([create](https://ark.volcengine.com/region:cn-beijing/docs/create-video-generation-task-api), [get](https://ark.volcengine.com/region:cn-beijing/docs/get-video-generation-task-api), [cancel/delete](https://ark.volcengine.com/region:cn-beijing/docs/cancel-or-delete-video-generation-tasks-api)); the create body has **no pixel `size` field** — a tool-level `size` is mapped to `resolution` + `ratio` (or rejected with `E_SIZE` before any request); Image: `POST /images/generations` ([image API](https://ark.volcengine.com/region:cn-beijing/docs/image-generation-api)); TTS: Doubao voice async `POST /api/v3/tts/submit` → `POST /api/v3/tts/query` → `audio_url` ([submit](https://docs.volcengine.com/docs/doubao-voice/task-sub-mission?lang=zh), [query](https://docs.volcengine.com/docs/doubao-voice/result-query?lang=zh)) | `bza-seedance`, `bza-seedream`, `bza-seed-tts` |
| `openai-video-compatible` | `backends/task-api.ts` | OpenAI-style task API: JSON/multipart `POST /v1/videos` (accepts 200 **and** 201) → `GET /v1/videos/{id}` (`queued`/`in_progress`/`completed`/`failed` + `progress`) → `GET /v1/videos/{id}/content`; `DELETE` cancels; optional synchronous `POST /v1/videos/sync`. **Note:** the official OpenAI Sora 2 models and Videos API were shut down on **2026-09-24** ([guide](https://developers.openai.com/api/docs/guides/video-generation), [deprecations](https://developers.openai.com/api/docs/deprecations)); the former `openai-video` preset profile was removed, but the adapter itself remains in service for third-party compatible gateways | `zgci-h3`, `local-h3-sidecar`, user-defined compatible gateways |
| `minimax-video-compatible` | `backends/minimax.ts` | MiniMax **official Video V2 (MiniMax-H3)** async task API — [create](https://platform.minimax.io/docs/api-reference/video-generation-v2-create), [query](https://platform.minimax.io/docs/api-reference/video-generation-v2-query), [cancel/delete](https://platform.minimax.io/docs/api-reference/video-generation-v2-delete): `POST /v2/video_generation` (`{model, content:[{type:'text',text}], resolution, duration, ratio}` → `{task_id}`) → `GET /v2/query/video_generation/{task_id}` (`{task:{status, content:{url}, error, created_at, updated_at}}`) → `DELETE /v2/video_generation/{task_id}`; output is a signed `task.content.url`. **Not** the Sora `/v1/videos` shape, so it has its own protocol adapter (no provider branch) | `minimax-official`, `minimax-relay` (blocked) |
| `videogen-task-api` | `backends/task-api.ts` | Intranet videogen: `POST /v1/videogen` → status → content (Basic auth) — mirrors PhotoStory `utils/videogen.py` | `local-h3` |
| `openai-chat-compatible` | `backends/openai-compatible.ts` | `POST /chat/completions` — **text only**, no default profile uses it | — |
| `dashscope-wan-compatible` | `backends/dashscope.ts` | Aliyun Model Studio (百炼/DashScope) async task surface, shared by wan2.x **video** and wanx2.1 **image**: submit (`POST /api/v1/services/aigc/video-generation/video-synthesis` / `.../text2image/image-synthesis`) with the mandatory `X-DashScope-Async: enable` header → generic task query `GET /api/v1/tasks/{task_id}` (`output.task_status` PENDING/RUNNING/SUCCEEDED/FAILED/CANCELED/UNKNOWN; artifacts under `output.video_url` / `output.results[].url`) → cancel `POST /api/v1/tasks/{task_id}/cancel` (PENDING only). Docs: [wan t2v](https://help.aliyun.com/zh/model-studio/legacy-wan-text-to-video-api-reference), [wanx t2i V2](https://help.aliyun.com/zh/model-studio/text-to-image-v2-api-reference), [async task mgmt](https://help.aliyun.com/zh/model-studio/manage-asynchronous-tasks) | `dashscope-wan-video`, `dashscope-wanx-image` |
| `google-genmedia-compatible` | `backends/gemini.ts` | Google GenAI media on `generativelanguage.googleapis.com`, `x-goog-api-key` auth: Imagen `POST /v1beta/models/{model}:predict` (sync, `predictions[].bytesBase64Encoded`) and Veo `POST /v1beta/models/{model}:predictLongRunning` → LRO operation polled at `GET /v1beta/{operation-name}` until `done` (`response.generateVideoResponse.generatedSamples[].video.uri`, or `error` / `raiMediaFilteredReasons`), cancel `POST ...:cancel`. Docs: [Imagen](https://ai.google.dev/gemini-api/docs/imagen), [Veo](https://ai.google.dev/gemini-api/docs/video) | `gemini-imagen`, `gemini-veo` |
| `openai-images-compatible` | `backends/openai-images.ts` | OpenAI synchronous images API: `POST /v1/images/generations` → `{created, data:[{b64_json\|url}]}`; GPT image models return `b64_json` by default and do not accept `response_format`. Docs: [guide](https://developers.openai.com/api/docs/guides/image-generation), [reference](https://developers.openai.com/api/reference/resources/images/methods/generate) | `openai-images` |
| `sd-cli-image` | `backends/sd-cli-image.ts` | **No wire protocol — a process adapter.** Spawns the local `sd-cli` binary ([stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)) in its default `img_gen` mode, one child per job: `--diffusion-model/--llm/--vae` weights, `-p/-n/--cfg-scale/--sampling-method/--flow-shift/--steps/-H/-W/-s/-o` argv, progress parsed from the carriage-return step bar, output PNG collected from the per-run spool dir (`state.json` lets terminal jobs settle after a host restart). No network, no credentials; setup failures (missing binary/weights) are `E_OFFLINE_UNAVAILABLE` with download-manifest guidance | `local-qwen-image` |

Legacy `kind` spellings (`ark`, `task-api`, `openai-compatible`) are accepted and
normalised; an unknown protocol is a hard `E_CONFIG` error, never a silent guess.

Routing invariant: **one job is pinned to one profile.** There is no fallback
path — an offline profile failure is an `E_OFFLINE_UNAVAILABLE` error and nothing
is forwarded to a cloud profile.

## Model presets (all overridable)

| Model id | Modality | Limits |
|---|---|---|
| `doubao-seedance-2.0` | video | ≤ 15 s, `720p`/`1080p`, ratio `16:9`/`4:3`/`1:1`/`3:4`/`9:16`/`21:9`/`adaptive` (1080p+ is 10-bit H.265) |
| `doubao-seedance-2.0-fast` | video | ≤ 15 s, `720p`, same ratio set |
| `doubao-seedance-2.0-mini` | video | ≤ 10 s, `720p`, same ratio set |
| `doubao-seedance-2.5` | video | 2–30 s, `480p`/`720p`/`1080p`, same ratio set, optional audio |
| `doubao-seedream-5.0-flash` | image | 2K, png/jpeg, url or b64_json |
| `doubao-seedream-5.0-pro` | image | 2K/4K, png/jpeg |
| `doubao-seed-tts-2.0` | audio | mp3 / pcm / ogg_opus, 24 kHz default |
| `MiniMax-H3` | video | official MiniMax V2: `768P`/`2K`, 4–15 s, ratios `21:9`/`16:9`/`4:3`/`1:1`/`3:4`/`9:16` (plus `adaptive` for image/reference input) |
| `MiniMax-H3-Highspeed` | video | `480P`/`768P` (no 2K), 4–15 s, same ratio set incl. `adaptive` |
| `MiniMax-H3-Lite` | video | `480P`/`768P` (no 2K), 4–15 s, **no `adaptive`** |
| `MiniMax-H3-Max` | video | `480P`/`768P` (no 2K), **5–15 s** (4 s unsupported), incl. `adaptive`, `extra.prompt_expansion_mode` |
| `wan2.6-t2v` | video | DashScope: 2–15 s (default 5), 720P/1080P `W*H` sizes, optional `audio_url` / auto audio |
| `wan2.5-t2v-preview` | video | DashScope: 5/10 s, 480P/720P/1080P sizes, audio |
| `wan2.2-t2v-plus` | video | DashScope: fixed 5 s, 480P/1080P sizes, silent video |
| `wanx2.1-t2v-turbo` / `wanx2.1-t2v-plus` | video | DashScope: fixed 5 s, 480P/720P (`-turbo`) or 720P (`-plus`), silent video |
| `wanx2.1-t2i-turbo` / `wanx2.1-t2i-plus` | image | DashScope async t2i task, `W*H` sizes (e.g. `1024*1024`), `output.results[].url` |
| `imagen-4.0-generate-001` / `-fast-` | image | Gemini `:predict`, sync base64, sizes `1024x1024`/`1024x1408`/`1408x1024` |
| `veo-3.1-generate-preview` / `-fast-` | video | Gemini `:predictLongRunning`, 8 s clips with audio, 720p/1080p, LRO operation polling |
| `gpt-image-1` / `gpt-image-1-mini` | image | OpenAI images API, sync `b64_json`, sizes `1024x1024`/`1024x1536`/`1536x1024`/`auto` |
| `qwen-image` | image | local sd-cli (offline): reference size `1024x1024` png; arbitrary 8-aligned sizes clamped to [256, 2048]/side accepted — latency is minutes-scale, see the sd-cli section |
| `qwen-image-2.1-uncensored` | image | local sd-cli (offline), official recipe 35 steps / CFG 5.0 / `er_sde` + `simple`: `512x512` / `1024x1024` png (≈107–177 s / ≈529–859 s on M3 Max) |
| `qwen-image-2.1-uncensored-turbo4` | image | local sd-cli (offline) + 4-step Turbo LoRA, CFG 1.0: `512x512` / `1024x1024` png (≈18 s / ≈44 s on M3 Max) |
| `qwen-image-2.1-uncensored-turbo8` | image | local sd-cli (offline) + 8-step Turbo LoRA, CFG 1.0: `512x512` / `1024x1024` png (≈28 s / ≈99 s on M3 Max) |

(The former `sora-2` / `sora-2-pro` video presets were removed: the official
OpenAI Sora Videos API was shut down on 2026-09-24.)

Ark's video task API has **no pixel `size` field** (unlike its image API). A
tool-level `size` is therefore translated onto the official `resolution` +
`ratio` fields: either a resolution token (`480p` / `720p` / `1080p`) or a pixel
size whose short side is 480/720/1080 and whose aspect ratio matches a
documented ratio *by value* (e.g. `1280x720` → `720p` + `16:9`, `720x1280` →
`720p` + `9:16`, `2520x1080` → `1080p` + `21:9`). An inexpressible size (e.g.
`2560x1440`, `2048x858`, `4K`) is
an explicit `E_SIZE` failure **before any network I/O** — the tool-level size is
never silently dropped — and the model preset's declared resolutions/ratios are
enforced too.

MiniMax's official V2 API follows the same principle: it has **no pixel `size`
field**. A tool-level `size` is translated to `resolution` + `ratio`: either a
resolution token (`480P`/`768P`/`2K`, case-insensitive) or a pixel size whose
short side is exactly 480/768 and whose aspect ratio matches a documented ratio
by value (e.g. `1792x768` → `768P` + `21:9`). Anything else — `1920x1080`,
`1366x768`, `4K` — is an `E_SIZE` rejection before any network I/O. For a
text-only request `ratio` is required and cannot be `adaptive` (this plugin
uses `16:9` when the request carries no ratio); `duration` is a required integer
and each model's documented range is enforced.
The current tool surface submits **text-to-video** content items only; image /
reference inputs are a future extension, not silently accepted. `seed` and
`negative_prompt` are **not** part of the V2 schema, so they are never sent;
relay-specific fields go through the profile's `extraBody` (for example the
documented `extra.prompt_expansion_mode`).

A preset carries **capability data only**. Any deployment may replace the model
ids without touching source:

```js
apply(ctx, {
  backends: {
    'bza-seedance': { model: 'my-gateway-video-9000' },       // becomes the whole list
    'bza-seedance-2': {                                        // or an explicit list
      protocol: 'volcengine-ark-compatible',
      models: ['my-video-a', 'my-video-b'],
    },
  },
});
```

Env overrides: `SYNTHMEDIA_BZA_SEEDANCE_MODELS`, `SYNTHMEDIA_BZA_SEEDREAM_MODELS`,
`SYNTHMEDIA_BZA_TTS_MODELS` and `SYNTHMEDIA_MINIMAX_MODELS` (comma-separated), plus
the single-model variables in the table below.

## Provider profiles (bring your own gateway/URL/key name)

```js
apply(ctx, {
  outputDir: 'synthmedia-output',          // or SYNTHMEDIA_OUTPUT_DIR; config wins
  defaultTimeoutMs: 1_800_000,
  backends: {
    // Any H3 service speaking the OpenAI video-task shape:
    'my-h3': {
      protocol: 'openai-video-compatible',
      model: 'minimax-h3',
      models: ['minimax-h3'],
      modalities: ['video'],
      baseUrl: 'https://my-h3.example.net',
      authStyle: 'bearer',
      authEnv: 'MY_H3_API_KEY',            // env-var NAME, never the value
      // credentialRef: 'MY_H3_DSH_REF',  // DSH credential reference (ctx.credentials)
      paths: {
        submit: '/v1/videos',
        status: '/v1/videos/{id}',
        content: '/v1/videos/{id}/content',
      },
      pollIntervalMs: 5_000,
      timeoutMs: 900_000,
      secondsAsString: true,               // optional wire detail
      protocolVerified: true,              // REQUIRED for real submissions
    },

    // Any Volcengine-Ark-compatible relay (bza is just one deployment):
    'my-ark': {
      protocol: 'volcengine-ark-compatible',
      model: 'doubao-seedance-2.5',
      modalities: ['video'],
      baseUrl: 'https://relay.example.org/v3',
      authStyle: 'bearer',
      authEnv: 'MY_ARK_KEY',
      paths: {
        submit: '/contents/generations/tasks',
        status: '/contents/generations/tasks/{id}',
        cancel: '/contents/generations/tasks/{id}',
      },
    },

    // A MiniMax V2-compatible gateway (official api.minimax.io or a relay).
    // GroupId / tenant query params, extra headers and relay-only body fields
    // are all plain configuration — no source change, no provider branch.
    'my-minimax': {
      protocol: 'minimax-video-compatible',
      model: 'MiniMax-H3',
      models: ['MiniMax-H3', 'MiniMax-H3-Lite'],
      modalities: ['video'],
      baseUrl: 'https://api.minimax.io',      // or the relay's base URL
      authStyle: 'bearer',
      credentialRef: 'MY_MINIMAX_DSH_REF',    // or authEnv: 'MINIMAX_API_KEY'
      queryParams: { GroupId: '1234567890' }, // only if the gateway requires it
      headers: { 'X-Tenant-Id': 'tenant-a' },
      extraBody: { extra: { prompt_expansion_mode: 'quality' } },
      paths: {
        submit: '/v2/video_generation',
        status: '/v2/query/video_generation/{id}',
        cancel: '/v2/video_generation/{id}',
      },
      pollIntervalMs: 5_000,
      timeoutMs: 1_800_000,
      protocolVerified: true,                 // documented V2 wire shape
    },
  },
});
```

Profile fields: `id`, `protocol`, `baseUrl`, `authEnv` / `credentialRef`,
`authStyle` (`bearer`/`basic`/`raw`/`none`), `authHeader` (default
`Authorization`), static `headers`, static `queryParams` (e.g. a required
`GroupId` or `api-version`), `paths` (`{id}` templated), `timeoutMs`,
`pollIntervalMs`, `submitEncoding` (`json`/`multipart`), `cancelMethod`,
`secondsAsString`, `syncEndpoint`, `extraBody`, `models`, `modalities`,
`protocolVerified`, `liveVerified`, `blockRealSubmit`, and `tts` tunables.

Credentials resolve **per call** through `ctx.credentials` when the host
provides it (a DSH credential reference), with `process.env` as the documented
fallback. Values are never cached, persisted, logged or returned.

### Verification guard

Official-doc URLs for the three new ecosystems (all protocol shapes were taken
from these pages, fetched 2026-11; no account exists on this machine so every
new profile ships **mock-only**):

- Aliyun Wanxiang: [wan t2v API](https://help.aliyun.com/zh/model-studio/legacy-wan-text-to-video-api-reference) ·
  [wanx t2i V2 API](https://help.aliyun.com/zh/model-studio/text-to-image-v2-api-reference) ·
  [async task management](https://help.aliyun.com/zh/model-studio/manage-asynchronous-tasks)
- Google GenAI: [Imagen](https://ai.google.dev/gemini-api/docs/imagen) ·
  [Veo](https://ai.google.dev/gemini-api/docs/video)
- OpenAI: [image generation](https://developers.openai.com/api/docs/guides/image-generation)
  (the Sora video-generation guide was retired with the API on 2026-09-24;
  the former `openai-video` preset profile was removed accordingly)

Example custom profiles (all reuse the SAME protocol adapters — no source
change needed for a compatible gateway):

```yaml
# 一个说 DashScope 协议的第三方网关：同一 adapter，只换 profile 字段。
wan-relay:
  protocol: dashscope-wan-compatible
  model: wan2.5-t2v-preview
  models: [wan2.5-t2v-preview]
  modalities: [video]
  baseUrl: https://wan-gateway.example.com
  authEnv: WAN_RELAY_API_KEY      # 环境变量名，绝不写值
  authStyle: bearer
  paths:
    submit: /wan/video            # 网关自己的路径映射
    status: /tasks/{id}
    cancel: /tasks/{id}/cancel
  protocolVerified: false         # 未在本机实测 ⇒ 真实提交被阻止
```

```yaml
gemini-relay:
  protocol: google-genmedia-compatible
  model: veo-3.1-generate-preview
  modalities: [video]
  baseUrl: https://gemini-gateway.example.com
  authEnv: GEMINI_RELAY_API_KEY
  authStyle: raw
  authHeader: x-goog-api-key
  paths:
    submit: /v1beta/models/{model}:predictLongRunning
    status: /v1beta               # 操作轮询前缀：{base}/v1beta/{operation-name}
```


Real submission requires `protocolVerified: true` on the profile **and**
`blockRealSubmit !== true`. Deployments whose relay is unconfirmed keep
`protocolVerified: false` (every default `bza-*` preset and `minimax-relay` do)
and `create()` throws `E_PROTOCOL_UNVERIFIED` **before any network I/O**.
`synthmedia_capabilities` reports `protocolVerified`, `liveVerified` and
`realSubmitAllowed` per profile.

## Support matrix — default profiles

| Backend id | Protocol | Model | Modality | Online | Verification |
|---|---|---|---|---|---|
| `zgci-h3` | `openai-video-compatible` | `minimax-h3` | video | online | Protocol shape verified against PhotoStory `backend/scripts/verify_ai_models.py` L184-235 (`POST https://hub.zgci.org/v1/videos`, 200/201, `queued`/`in_progress`/`completed`/`failed` + `progress`). **Live-validated once** (see *Live validation record* below). |
| `minimax-official` | `minimax-video-compatible` | `MiniMax-H3` (+ Highspeed/Lite/Max) | video | online | Official **MiniMax Video V2** wire shape ([create](https://platform.minimax.io/docs/api-reference/video-generation-v2-create), [query](https://platform.minimax.io/docs/api-reference/video-generation-v2-query), [delete](https://platform.minimax.io/docs/api-reference/video-generation-v2-delete), [guide](https://platform.minimax.io/docs/guides/video-generation)): bearer auth, `POST /v2/video_generation`, `GET /v2/query/video_generation/{id}`, `DELETE /v2/video_generation/{id}`, OpenAI-style errors. `protocolVerified: true`, **`liveVerified: false`** — mock-only, never called for real. |
| `minimax-relay` | `minimax-video-compatible` | `MiniMax-H3` (+ …) | video | online | A third-party relay that may speak the same shape. Its base URL, paths and model ids are unconfirmed placeholders, so `protocolVerified: false` + `blockRealSubmit: true`; real submission is refused until an operator verifies it and flips the flag. |
| `local-h3-sidecar` | `openai-video-compatible` | env model (default `minimax-h3`) | video | **offline** | Official shape: [vLLM-Omni videos API](https://github.com/vllm-project/vllm-omni/blob/main/docs/serving/videos_api.md) + [SGLang MiniMax-H3 cookbook](https://docs.sglang.io/cookbook/diffusion/MiniMax/MiniMax-H3): multipart `POST /v1/videos`, `GET /v1/videos/{id}`, `GET /v1/videos/{id}/content`, `DELETE` cancels, optional `POST /v1/videos/sync`. Mock-tested only. |
| `local-h3` | `videogen-task-api` | `minimax-h3` | video | **offline** | Intranet videogen async API (PhotoStory `utils/videogen.py`); needs a deployed instance. Mock-tested only. |
| `local-h3-sakura` | `sd-cli-video` | `sakura-minimax-h3-uncensored-{q4km,q5km,q6k,q8}` | video | **offline** | Optional built-in community model: Sakura MiniMax-H3 Uncensored GGUF via local `sd-cli -M vid_gen` (uncensored text encoder from `webmp3/Sakura-MiniMax-H3-Uncensored-GGUF` + quant-matched FL2VA-pruned denoiser and VAEs from `webmp3/Sakura-MiniMax-H3-GGUF`). Unit-tested with a fake process; **not yet live-verified** (`liveVerified: false`). |
| `local-qwen-image` | `sd-cli-image` | `qwen-image` | image | **offline** | **Live-verified end-to-end 2026-12-17** on Apple M3 Max/128 GiB with sd release master-1248-c48ce01 (commit `c48ce0100162b7ee95638844b5d21602b5f7f4fc`, Metal): full JobManager pipeline (submit → step-bar progress → PNG artifact) with the exact argv template this profile generates. Measured cost: **≈423 s per 1024²/20-step image, peak RSS ≈15.5 GiB** — offline/privacy/async-batch use only, never an interactive default. |
| `local-qwen-image-uncensored` | `sd-cli-image` | `qwen-image-2.1-uncensored` | image | **offline** | Qwen-Image-2.1 Uncensored (ChatR Labs Omni Q4_K_M) via the same local sd-cli sidecar, **official recipe**: 35 steps, CFG 5.0, `er_sde` + `simple`, negative prompt `" "`, no `--flow-shift`. Live-verified through the plugin's JobManager (512²/8-step run, 36 s) and in the bench (512² 35-step 176.6 s, 1024² 35-step 859.5 s). **One reference image supported** (`--ref-image` + `--llm_vision` mmproj, locally verified 2026-12-18). |
| `local-qwen-image-uncensored-turbo4` | `sd-cli-image` | `qwen-image-2.1-uncensored-turbo4` | image | **offline** | Same weights + the **4-step Turbo LoRA** (`--lora-model-dir` + `<lora:…:1.0>` prompt prefix), CFG 1.0, `er_sde` + `simple`. Live-verified through the plugin's JobManager: 512² PNG in **21 s** (448/448 LoRA tensors applied); bench 1024² 43.8 s. |
| `local-qwen-image-uncensored-turbo8` | `sd-cli-image` | `qwen-image-2.1-uncensored-turbo8` | image | **offline** | Same weights + the **8-step Turbo LoRA**, CFG 1.0, `er_sde` + `simple`. Live-verified through the plugin's JobManager: 512² PNG in **57 s**; bench 512² 27.9 s / 1024² 98.5 s. |
| `bza-seedance` | `volcengine-ark-compatible` | 4 Seedance presets | video | online | **Live-validated 2026-11-17** (task `cgt-c-20261117152106-dtbms`, doubao-seedance-2.5, 720p/16:9/5s, end-to-end 2m41s, 5,155,070 B) ⇒ `protocolVerified: true`, `liveVerified: true`. Validated via direct wire submit; plugin-side real submission pending re-proof after host reload. |
| `bza-seedream` | `volcengine-ark-compatible` | 2 Seedream presets | image | online | **Live-validated 2026-11-17** (doubao-seedream-5.0-pro, HTTP 200, 2496×1664 JPEG, 16,224 tokens) ⇒ `protocolVerified: true`, `liveVerified: true`. |
| `bza-seed-tts` | `volcengine-ark-compatible` | `doubao-seed-tts-2.0` | audio | online | Route probe 2026-11-17 (see [probe notes](<docs/bza-seed-tts-probe-notes.md>)): official host `openspeech.bytedance.com` plan-TTS streaming route **exists** (401 structured error — gateway-scoped plan key rejected; Bearer not accepted, requires `X-Api-Key` + `X-Api-Resource-Id`), while the bza gateway returns 404 on all 7 probed paths (`server: uvicorn`). Plugin side would need a **new streaming adapter** (official plan TTS is HTTP chunked / WebSocket, not submit→query — path/baseUrl reuse is not viable). Remains locked: `protocolVerified: false`, `blockRealSubmit: true`. 产品决定（2026-11-17）：Seed TTS 暂不实现，保持 `protocolVerified:false` / `blockRealSubmit:true`（未验证状态），待 bza 就托管与密钥归属给出答复后再评估。 |
| `dashscope-wan-video` | `dashscope-wan-compatible` | wan2.x t2v presets (`wan2.6-t2v`, `wan2.5-t2v-preview`, `wan2.2-t2v-plus`, `wanx2.1-t2v-turbo/-plus`) | video | online | Official Aliyun Model Studio async task protocol ([wan t2v API](https://help.aliyun.com/zh/model-studio/legacy-wan-text-to-video-api-reference), [task mgmt](https://help.aliyun.com/zh/model-studio/manage-asynchronous-tasks)). Implemented from docs but **never contacted**: `protocolVerified: false`, `blockRealSubmit: true` (mock-only). Credential NAME: `SYNTHMEDIA_DASHSCOPE_API_KEY` (or the official `DASHSCOPE_API_KEY` via `SYNTHMEDIA_DASHSCOPE_API_KEY_ENV`). Workspace domains (`{WorkspaceId}.{region}.maas.aliyuncs.com`) are a baseUrl override away. |
| `dashscope-wanx-image` | `dashscope-wan-compatible` | wanx2.1 t2i presets (`-turbo`, `-plus`) | image | online | Same protocol/adapter, image submit path (`text2image/image-synthesis`), same mock-only gating. Docs: [wanx t2i V2](https://help.aliyun.com/zh/model-studio/text-to-image-v2-api-reference). |
| `gemini-imagen` | `google-genmedia-compatible` | `imagen-4.0-generate-001`, `imagen-4.0-fast-generate-001` | image | online | Official Gemini API `:predict` surface ([Imagen docs](https://ai.google.dev/gemini-api/docs/imagen)); `x-goog-api-key` auth, sync base64 predictions. Implemented from docs, **never contacted** (`protocolVerified: false`, `blockRealSubmit: true`, mock-only). |
| `gemini-veo` | `google-genmedia-compatible` | `veo-3.1-generate-preview`, `veo-3.1-fast-generate-preview` | video | online | Official Gemini API `:predictLongRunning` LRO surface ([Veo docs](https://ai.google.dev/gemini-api/docs/video)): submit → poll `{base}/v1beta/{operation-name}` → download `video.uri` (with the api-key header) → cancel `:cancel`. Implemented from docs, **never contacted** (mock-only). |
| `openai-images` | `openai-images-compatible` | `gpt-image-1`, `gpt-image-1-mini` | image | online | Official synchronous images API ([guide](https://developers.openai.com/api/docs/guides/image-generation)); b64_json default. Implemented from docs, **never contacted** (mock-only). |

(The former `openai-video` preset profile was **removed** — the official Sora
Videos API was shut down by OpenAI on 2026-09-24 and could never be
live-verified. The `openai-video-compatible` **adapter** remains in service
for third-party compatible gateways such as `zgci-h3` and `local-h3-sidecar`;
a user-defined profile on that protocol still works and any stored override
for the removed `openai-video` id degrades to a custom profile at load time.)

### `zgci-h3` real-queue behaviour (read before a live run)

- The one authorized live run took **~29.6 minutes** end to end. The hub
  reported `queued` / `running` with **progress 0 for the whole queueing
  phase**; progress only moves once generation itself starts, so a long 0%
  plateau is expected and is not a hang.
- The default `timeoutMs` for `zgci-h3` is **3,600,000 ms (60 minutes)** — the
  same budget as the validation script's `WAIT_CAP_MS`. Do not lower it toward
  the old 10-minute value: it aborts healthy queued tasks.
- Request model vs returned model: send `model: minimax-h3`; the hub answers
  with `model: zgcai-minimax-h3`. That response field is informational gateway
  naming — routing is pinned to the *requested* model id and the response value
  is never used to re-route.

### MiniMax official (Video V2) vs the `zgci-h3` relay — do not conflate them

| | `minimax-official` (direct) | `zgci-h3` (third-party relay) |
|---|---|---|
| Protocol | `minimax-video-compatible` — MiniMax **Video V2** task API | `openai-video-compatible` — OpenAI-style `/v1/videos` task API |
| Base URL | `https://api.minimax.io` (official; override with `SYNTHMEDIA_MINIMAX_BASE_URL`) | `https://hub.zgci.org` (override with `SYNTHMEDIA_ZGCI_BASE_URL`) |
| Model ids | `MiniMax-H3`, `MiniMax-H3-Highspeed`, `MiniMax-H3-Lite`, `MiniMax-H3-Max` (official spelling) | `minimax-h3` request alias; the hub answers with `zgcai-minimax-h3` |
| Create / query / cancel | `POST /v2/video_generation` / `GET /v2/query/video_generation/{id}` / `DELETE /v2/video_generation/{id}` | `POST /v1/videos` / `GET /v1/videos/{id}` / (no cancel path configured) |
| Output | signed `task.content.url` (time-limited; fetched without the API key) | `GET /v1/videos/{id}/content` binary |
| Verified | wire shape from official docs ⇒ `protocolVerified: true`, **`liveVerified: false`**, never called for real | one authorized real run ⇒ `protocolVerified: true`, `liveVerified: true` |

Because the two wire shapes differ (task envelope, delete path, no `/content`
endpoint, `resolution`/`ratio` instead of `size`), the official surface has its
own **protocol-named** adapter (`src/backends/minimax.ts`) and does **not**
reuse the `/v1/videos` task adapter. Neither adapter names a provider: `minimax-official`,
`minimax-relay` and any user-defined MiniMax-compatible gateway all reuse the
same adapter through configuration (base URL, paths, credential reference,
`queryParams`, `headers`, `extraBody`). A relay that needs `GroupId` or a
special header is configured, never patched into code.

Operational notes for the official API:
- Errors use the documented OpenAI-style envelope
  (`{type:'error', error:{type,message,http_code}, request_id}`; see the
  [error code reference](https://platform.minimax.io/docs/api-reference/errorcode)),
  mapped to structured `E_AUTH` / `E_BALANCE` / `E_RATE_LIMIT` / `E_REQUEST` /
  `E_REMOTE`. A task that fails after submission carries `task.error{code,message}`.
- There is **no numeric progress** in the query response; the unified job shows
  a coarse estimate (queued 5 %, running 50 %, terminal 100 %).
- `DELETE` cancels **only a `queued`** task; `running`/`cancelled` return an
  error, which the plugin treats as best-effort (the local job still
  cancels). A succeeded/failed task is *deleted* by the same call.
- The query response reports `created_at` / `updated_at` (unix seconds). For a
  terminal task, `updated_at` is kept as `remoteCompletedAt`; it is **not** the
  local download time (see *Guarantees* below).
- A real direct call requires the operator to provide `MINIMAX_API_KEY` (name
  only is stored in config). No MiniMax call was made by this build.

### Local image generation: Qwen Image via sd-cli (`local-qwen-image`)

The `sd-cli-image` protocol is the plugin's first **process adapter**: instead
of an HTTP service it spawns the stable-diffusion.cpp `sd-cli` binary as a
child process (default `img_gen` mode) and maps the job lifecycle onto it —
`create` spawns, `poll` parses the `| 7/20 - 16.04s/it` step bar plus the
`sample completed` / `vae_decode completed` phase markers, `fetch` reads the
rendered PNG, `cancel` sends SIGTERM (SIGKILL after a 5 s grace). Every run
writes `output.png` + `sd-cli.log` + `state.json` under the spool directory
(default `<dataDir>/sd-cli/<run-id>/`), so a terminal job still settles
honestly after a plugin/host restart instead of hanging.

**Measured facts** (Apple M3 Max / 128 GiB, sd `master-1248-c48ce01`, Metal,
2026-12-16 — full report in `.bench-qwen-image/REPORT.md` on the dev machine,
not shipped):

- 1024×1024 / 20 steps ≈ **423 s per image** (sampling 82% + VAE decode 17%;
  loading/compile is only ~6 s, so a persistent service would save 1–2%).
- Peak RSS ≈ **15.5 GiB** (Q4_K_M trio, no offload). Plan for ≥24 GiB free.
- **`--offload-to-cpu` is a pessimisation on Apple Silicon unified memory**
  (+24 s and +9.3 GiB RSS in measurement) and stays OFF by default; enable it
  only on small-RAM machines via `sdcli.offloadToCpu` or
  `SYNTHMEDIA_SDCLI_OFFLOAD_TO_CPU=1`.
- cloud Seedream needs ~5–15 s for the same job: this path is **28–84× slower**.
  Use it for offline / privacy / asynchronous batch generation — never as the
  interactive default image backend (the ecosystem gate accordingly reports it
  as `other`/unsupported for default routing; explicit `backend` ids always work).

Setup:

```bash
# 1. weights (18 GB total) — entries are in the default downloads manifest
#    with measured sizes + sha256 (verified at completion, mismatch never promotes):
/synthmedia dl start qwen-image.diffusion-q4km.gguf      # 13.07 GB diffusion
/synthmedia dl start qwen-image.textenc-qwen25vl-q4km.gguf # 4.68 GB text encoder
/synthmedia dl start qwen-image.vae.safetensors          # 254 MB VAE
#    → they land exactly where the profile looks for them:
#    <dataDir>/downloads/qwen-image.*.bin  (already-downloaded files are
#    reused as-is — point the env overrides at them and nothing re-downloads)

# 2. the binary (pinned verified build; macOS arm64 asset is in the manifest too):
/synthmedia dl start sd-cli.macos-arm64.zip
unzip synthmedia-data/downloads/sd-cli.macos-arm64.zip.bin -d synthmedia-data/sd-dist
export SYNTHMEDIA_SDCLI_BIN=$PWD/synthmedia-data/sd-dist/sd-cli
#    other platforms: pick the asset of the same release
#    https://github.com/leejet/stable-diffusion.cpp/releases/tag/master-1248-c48ce01
#    — or use any sd-cli already on PATH (default resolution is a bare `sd-cli`).

# 3. generate (explicit backend id; ~7 min per 1024² image):
#    synthmedia_generate backend=local-qwen-image model=qwen-image modality=image \
#      prompt="a cat sitting on a windowsill" size=1024x1024
```

Per-call overrides ride in `options`: `steps`, `cfgScale`, `flowShift`,
`samplingMethod`; `size` accepts arbitrary `WxH` clamped to 8-aligned
[256, 2048] per side; `seed` maps to `-s`; `negativePrompt` maps to `-n`.
Image **editing** (`-r` reference images, Qwen-Image-Edit) is a deliberate
follow-up: it needs the edit-specific diffusion weights plus the mmproj vision
tower, neither of which is in the current manifest.

**Path resolution (no download, no network).** The built-in profile resolves
its binary and its three weights in this order, per file:

1. the documented environment variable — always wins, even when a file exists;
2. `<dataDir>/downloads/qwen-image.*.bin` — when that file EXISTS the previous
   default is kept verbatim (already-downloaded weights are reused as-is);
3. the matching file inside THIS checkout's bench directory
   (`<repo>/.bench-qwen-image/sd-dist/sd-cli`,
   `<repo>/.bench-qwen-image/models/{Qwen_Image-Q4_K_M.gguf,
   Qwen2.5-VL-7B-Instruct.Q4_K_M.gguf, qwen_image_vae.safetensors}`) — used
   only when the file exists; `<repo>` is derived from the plugin's own module
   URL, never from `process.cwd()`;
4. the previous default path, so a missing weight still fails at submit with
   `E_OFFLINE_UNAVAILABLE` and the download-manifest guidance.

The sampling defaults (20 steps, CFG 2.5, `--flow-shift 3`, `euler`) and the
argv template are unchanged by this resolution. Verified on the dev machine:
with nothing in `<dataDir>/downloads` the profile picks up the bench trio and
`defaultConfig + createBackendRegistry + JobManager` renders a 512×512 PNG in
≈126 s (20 steps, Metal).

### Local image generation: Qwen-Image-2.1 Uncensored (`local-qwen-image-uncensored*`)

Three additional built-in profiles on the SAME `sd-cli-image` process adapter
expose the locally verified **Qwen-Image-2.1 Uncensored (ChatR Labs Omni,
Q4_K_M GGUF)** weights. One profile per verified workflow, each with its own
model id, so the workbench offers them as explicit choices:

| Backend id | Model id | Recipe | 512² | 1024² |
|---|---|---|---|---|
| `local-qwen-image-uncensored` | `qwen-image-2.1-uncensored` | **official recommendation**: 35 steps, CFG 5.0, `er_sde` + `simple`, negative prompt `" "` | ≈107–177 s | ≈529–859 s |
| `local-qwen-image-uncensored-turbo4` | `qwen-image-2.1-uncensored-turbo4` | 4-step Turbo LoRA, CFG 1.0, `er_sde` + `simple` | ≈18 s | ≈44 s |
| `local-qwen-image-uncensored-turbo8` | `qwen-image-2.1-uncensored-turbo8` | 8-step Turbo LoRA, CFG 1.0, `er_sde` + `simple` | ≈28 s | ≈99 s |

(Timings: Apple M3 Max / 128 GiB, sd `master-1248-c48ce01`, Metal — the
35-step figures are a throttled real run and its cold-state extrapolation;
full evidence in `.bench-qwen-image/models-uncensored/bench-1024/REPORT.md`
and `.../MANIFEST.md` on the dev machine, not shipped.)

Facts that differ from `local-qwen-image`:

- **No `--flow-shift`**: the verified recipes rely on sd-cli's own default
  (`auto`), so `sdcli.flowShift` stays unset and the adapter emits no flag.
  A profile that DOES set it (e.g. `local-qwen-image` → 3) keeps its exact
  argv. `--scheduler simple` is emitted because the profile names it.
- **Absolute paths**: the adapter spawns `sd-cli` with the per-run spool
  directory as cwd, so every default is an absolute path derived from this
  plugin's own module URL (`<repo>/.bench-qwen-image/...`), never from
  `process.cwd()`.
- **LoRA wiring**: the Turbo profiles carry `sdcli.loraModelDir` (passed as
  `--lora-model-dir`, a relative value resolved against the diffusion model's
  directory) plus `sdcli.loraFile`; unless the prompt already starts with
  `<lora:`, the adapter prefixes `<lora:<name>:<strength>> ` (default strength
  `1.0`). A configured LoRA directory/file that does not exist fails the
  submit with `E_OFFLINE_UNAVAILABLE` instead of silently rendering without
  the LoRA.
- **One reference image per request (locally verified 2026-12-18).** The three
  presets declare `referenceImages: true` / `maxReferenceImages: 1`. The wire
  is sd-cli's own reference/edit conditioning:
  `--ref-image <spool>/ref-0.png --llm_vision <Qwen3-VL mmproj>`, appended
  immediately before `-o` (everything else in the verified argv is unchanged,
  and a text-only run emits neither flag).
  - the adapter decodes the `reference_image` data URI, re-checks the magic
    bytes (jpeg / png / webp, ≤ 8 MiB decoded) and writes it into **this run's
    spool directory** under a plugin-generated name (`ref-<index>.<ext>` — a
    caller-supplied path is never used); `purge()` /「清理产物」removes it with
    the rest of the spool;
  - **the mmproj is required**: sd-cli refuses `--ref-image` without vision
    weights (`Qwen Image 2.1: missing reference image slots`), and the adapter
    refuses a reference submit with `E_OFFLINE_UNAVAILABLE` when
    `sdcli.visionModel` is unset or the file is missing — never a silent
    text-only run;
  - `first_frame` / `last_frame` are explicitly refused (`E_REQUEST`) on this
    image-only adapter instead of being dropped;
  - measured 512² with a reference: turbo4 ≈20 s, turbo8 ≈27 s, main-35 ≈179 s;
    a plugin `JobManager` run (turbo4) reproduced the manual experiment
    **pixel-identically**;
  - **honest limits**: only this combination was verified, only locally, and
    only with ONE image — sd-cli accepts repeated `--ref-image` but the
    observed result followed a single reference, so a second image is refused
    with `E_REFERENCE_IMAGES`. `--init-img` is NOT used (at sd-cli's default
    `--strength 0.75` the output is pixel-identical to a text-only run, i.e. a
    silent drop); a profile may opt into `sdcli.referenceMode: 'init'`, which
    then always passes an explicit `--strength` (plain img2img: composition
    follows the image, identity does not). Full experiment log:
    `.bench-qwen-image/models-uncensored/REFERENCE-IMAGE-NOTES.md` in this
    checkout (that directory is git-ignored; the file is not shipped in the
    npm package).
- All three are `online: false`, `protocolVerified: true`, `liveVerified: true`
  and carry **no** `blockRealSubmit`, so `realSubmitAllowed` is `true` and the
  workbench does not show them as blocked. They are `other` in the ecosystem
  gate: they never become the default image route (still `bza-seedream`) and
  are used through an explicit backend id.

Defaults and overrides (names only — values are never stored in config):

```bash
# default weight root: <repo>/.bench-qwen-image/models-uncensored
#   chatrlabs-omni/qwen-image-2.1-step90000-Q4_K_M.gguf   (diffusion)
#   qwen3vl-gguf/Qwen3VL-8B-Instruct-Q4_K_M.gguf          (--llm)
#   qwen3vl-gguf/mmproj-Qwen3VL-8B-Instruct-F16.gguf      (--llm_vision, reference images)
#   vae/comfy/qwen_image_2.1_vae_bf16.safetensors         (--vae)
#   chatrlabs-omni/chatrlabs-omni-turbo-4step-fp32.safetensors  (turbo4 LoRA)
#   chatrlabs-lora/chatrlabs-omni-turbo-8step-fp32.safetensors (turbo8 LoRA)
# default binary: <repo>/.bench-qwen-image/sd-dist/sd-cli, else a bare `sd-cli`

export SYNTHMEDIA_QWEN_UNCENSORED_DIR=/path/to/models-uncensored
export SYNTHMEDIA_QWEN_UNCENSORED_DIFFUSION_MODEL=/path/to/model.gguf   # optional
export SYNTHMEDIA_QWEN_UNCENSORED_LLM=/path/to/encoder.gguf            # optional
export SYNTHMEDIA_QWEN_UNCENSORED_VAE=/path/to/vae.safetensors         # optional
export SYNTHMEDIA_QWEN_UNCENSORED_VISION=/path/to/mmproj.gguf          # optional (needed for a reference image)
export SYNTHMEDIA_QWEN_UNCENSORED_LORA4_DIR=/path/to/chatrlabs-omni    # optional
export SYNTHMEDIA_QWEN_UNCENSORED_LORA8_DIR=/path/to/chatrlabs-lora    # optional
export SYNTHMEDIA_SDCLI_BIN=/path/to/sd-cli                            # shared with local-qwen-image

# generate (explicit backend id; the fast local path):
#   synthmedia_generate backend=local-qwen-image-uncensored-turbo4 \
#     model=qwen-image-2.1-uncensored-turbo4 modality=image \
#     prompt="a red apple on a wooden table" size=512x512
```

Per-call overrides additionally accept `options.scheduler`. The workbench
(`GET /synthmedia/api/workbench`) lists the three backends with their model
notes and the `512x512` / `1024x1024` size chips, and `POST
/synthmedia/api/generate` accepts them like any other image backend — the new
backends appear after a **DSH restart plus a hard browser refresh**.

### Offline H3 runtime support matrix (OS / GPU)

| Runtime | macOS | Windows | Linux | GPU | Notes |
|---|---|---|---|---|---|
| vLLM-Omni (`vllm serve <model> --omni`) | ❌ | ❌ | ✅ (CUDA) | NVIDIA (H200-class recommended for H3) | Official H3 recipe + `/v1/videos` |
| SGLang diffusion (`sglang.launch_server`) | ❌ | ❌ | ✅ (CUDA) | NVIDIA | Official MiniMax-H3 cookbook |
| GGUF via `sd-cli` ([stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)) | ✅ | ✅ | ✅ | Apple Silicon / NVIDIA / Vulkan | Day-1 H3 support (2026-08-04). Weights: [`unsloth/MiniMax-H3-GGUF`](https://huggingface.co/unsloth/MiniMax-H3-GGUF), **~33 GiB** for the Q4 combo. Pruned + quantized ⇒ lower quality. Requires `--mode vid_gen --cfg-scale 1.0 --offload-to-cpu`. Plain `ollama run` is **not** an H3 video path. |
| Native Metal ([antirez/h3.c](https://github.com/antirez/h3.c)) | ✅ (Apple Silicon) | ❌ | ❌ | M3/M5-class | MIT, original BF16 weights (no conversion), measured on M5 Max by upstream: 512²/22-frame 19-pass denoise **36.3 s**. Last commit 2026-08-11 (unmaintained). |
| MLX serving (community) | ✅ (Apple Silicon) | ❌ | ❌ | Apple M-series | [MacOS-H3-Speedrun](https://github.com/EvolvingLMMs-Lab/MacOS-H3-Speedrun) / [mlx-h3](https://github.com/appautomaton/mlx-h3); Turbo LoRA + Sol-Attn, fastest measured 480p/5 s ≈ 3m14s on M3 Ultra. |

Windows: no officially documented H3 *diffusion* runtime supports it; use WSL2
or the GGUF `sd-cli` path.

### Offline deployment

```bash
# A: vLLM-Omni videos API (Linux + NVIDIA)
vllm serve MiniMaxAI/MiniMax-H3 --omni --port 8091
export SYNTHMEDIA_LOCAL_H3_SIDECAR_BASE_URL=http://127.0.0.1:8091

# B: SGLang diffusion server (Linux + NVIDIA)
python -m sglang.launch_server --model-path MiniMaxAI/MiniMax-H3
export SYNTHMEDIA_LOCAL_H3_SIDECAR_BASE_URL=http://127.0.0.1:30000

# C: GGUF quantized + stable-diffusion.cpp (lightest: ~33 GiB, cross-platform)
sd-cli --mode vid_gen --diffusion-model minimax_h3_fl2va_pruned-Q4_K.gguf \
  --llm qwen3vl_32b_minimax_h3-Q4_K_M.gguf --vae <video_vae> --audio-vae <audio_vae> \
  --cfg-scale 1.0 --offload-to-cpu --rng cpu --fps 24
export SYNTHMEDIA_LOCAL_H3_SIDECAR_BASE_URL=http://127.0.0.1:<port>   # via the /v1/videos shim

# D: native Metal engine for Apple Silicon (original BF16, no conversion)
git clone https://github.com/antirez/h3.c && cd h3.c && make -j8
./h3 --info -d ./MiniMax-H3

# E: existing intranet videogen service
export SYNTHMEDIA_LOCAL_H3_BASE_URL=https://your-videogen-host
```

## Priority & routing (providerOrder)

`providerOrder` is a volatile Config field (JSON array string of profile ids; earlier
wins). Routing only **reorders** — every profile stays usable, an unlisted profile
simply ranks after all listed ones in its existing order. For each modality the
plugin picks the first profile in this order that (a) serves the modality,
(b) doesn't `blockRealSubmit`, and (c) passes the ecosystem gate (`supported: true`);
that profile is reported as `effectiveDefault: true` in
`synthmedia_capabilities` (absent ⇒ unranked). Saving `providerOrder` from the
Config page triggers a hot refresh (`VOLATILE_REBUILD_KEYS`), so the next
capabilities result and the config page reflect the new order without
restarting DSH. Generation itself always takes an explicit `backend` id —
priority only decides which profile is reported as the effective default;
there is still **no fallback**: a job is pinned to the chosen profile and a
failure is `E_OFFLINE_UNAVAILABLE`, never a silent reroute. Pure logic lives in
`src/page/priority.ts` (`parseOrder` / `orderProfiles` / `resolveDefaultProfile`)
and is unit-tested against corrupted JSON (degrade, never throw).

## Ecosystem gate (h3 / seedance)

`src/page/ecosystems.ts` classifies every model into one ecosystem — `h3`
(MiniMax-H3 family), `seedance` (Doubao Seedance/Seedream/Seed-TTS) or `other`
(wan, Gemini, OpenAI images, …). Only `h3` and `seedance` are in
`SUPPORTED_ECOSYSTEMS`; `other` is **not** default-routable: its gate reports
`supported: false` with a reason string, and it is skipped when picking the
effective default profile. Unsupported does **not** mean unusable — an explicit
`backend` id in `synthmedia_generate` still calls the profile directly, exactly
as before; the gate only decides who may win default routing. Each backend in
`capabilities` therefore carries `ecosystem` / `supported` / `ecosystemReason`
alongside `priority` and `effectiveDefault`, so agents can reason about why a
profile is (or is not) the default. Gates are per-model via `modelGate` and
aggregated per-profile via `profileGate`, which classifies a profile by its
default model (profiles are single-ecosystem by construction).

## Toolchain detection (enabledTools)

`enabledTools` is a volatile Config field listing which local tools matter to
you (`ffmpeg` / `imagemagick` / `gimp` / `blender`); unknown names are dropped
with a warning, corrupted JSON degrades to defaults. Detection (`src/page/toolchain.ts`)
probes only **enabled** tools via `which` + `--version` (ffmpeg uses `-version`;
ImageMagick probes `magick` and falls back to legacy `convert` when absent or
unresponsive), so disabled tools are never spawned. Results surface in three
places: the `snapshot` (Config page「媒体服务」tab), `/synthmedia detect` command,
and `synthmedia_capabilities` → `tools` (`enabled` / `installed` / `path` /
`version` / `installHint`, platform-aware hints). All probes are injectable,
so tests run without spawning processes.

## Offline H3 guide

完整离线部署指引在 [docs/offline-h3.md](docs/offline-h3.md)：本机实测表、阈值判定、
五条路径（GGUF + sd.cpp 最省空间约 33 GiB；h3.c 原生 Metal 直接吃 BF16；MLX +
Turbo LoRA 质量档；远端 vLLM-Omni / SGLang 是速度上限；内网 videogen 走 `local-h3`）
逐条命令、体积实测、故障排查与「未核验」清单。快速入口：

```bash
# 1. 探测本机硬件 + 工具链，给出阈值判定与推荐路径（只读，不下载）
node scripts/h3-setup.mjs --plan
# 2. 按清单下载模型文件（Diffusers 结构外的单文件补拉）
node scripts/h3-setup.mjs --download [--only <id>] [--data-dir synthmedia-data]
# 3. 健康检查一个已部署的 sidecar 端点
node scripts/h3-setup.mjs --check http://127.0.0.1:8091
```

接入后用 `SYNTHMEDIA_LOCAL_H3_SIDECAR_BASE_URL` / `_MODEL`（或内网 videogen 的
`SYNTHMEDIA_LOCAL_H3_BASE_URL`）指向服务，`synthmedia_capabilities` 里确认
`supported: true` 再发起首次生成。

## Config page (GUI settings card +「媒体服务」session tab)

The plugin ships a browser half (`exports["./client"]`, built by
`scripts/build-client.mjs` into `lib/client.js` as a hand-written ModuleLoader
module — the same mechanism dsh-cybernetics uses). After a host restart the
Plugins page shows ONE settings card (seats `plugins.item` /
`plugins.row.config` / `plugins.bundle.config`, bound to the plugin's
ConfigForm) with a fixed six-section information architecture, top to bottom:

1. **概览 Overview** — read-only status strip: effective profile count, the
   default profile per modality, the offline-H3 verdict (when a detection
   result is available), toolchain readiness, plus every parse warning
   (`configWarnings` + client-side JSON parse errors). No action buttons.
2. **资源来源 Sources** —
   a. **DSH 订阅账户**: checkbox list built from the baked providers snapshot
      (live data via the session tab). Only h3 / seedance ecosystem models are
      checkable; anything else (LLM ids AND other ecosystems like
      wan/imagen/veo) is greyed「暂不支持」and not checkable. Checks write
      `enabledDshResources` (entries shaped `"providerId::modelId"`).
     「应用勾选」turns the checked resources into custom-profile DRAFTS
      (preserving remote `/v1/models` fetch, memory-only Bearer token and the
      preset fallback); remote pull failure shows `import.fetchFailed` and
      falls back to baseURL-matched preset suggestions.
   b. **自建 Provider（影像专用）**: list + add/edit/delete + enable(online)/
      test-connection; fields id / protocol (dropdown) / baseURL / credential
      env-var NAME / model ids / modalities / online — writes `customProfiles`.
      Delete requires a second confirming click. Credential VALUES never enter
      the DOM (the optional fetch token is a `type=password` input, memory
      only).
3. **优先级 Priority** — ONE global ordered list (chosen over per-modality
   grouping: `providerOrder` IS a flat array, and a single column directly
   expresses「按顺序来」). Each row: profile id + mono meta line (protocol ·
   baseURL · models) + ecosystem badge + rank + per-modality「默认」badge +
   上移/下移/置顶 — writes `providerOrder` (JSON array of profile ids, earlier
   wins). The section states explicitly: generation still takes an explicit
   backend; this order only picks each modality's DEFAULT profile and the
   display order — it never auto-falls-back.
4. **生态 Ecosystems** — display-only cards for **h3** and **seedance**
   (model families, current profile count, default-hit yes/no); all other
   ecosystems collapse under「未支持（仍可显式调用）」(they never become the
   default but remain callable via an explicit backend id). No delete.
5. **工具链 Toolchain** — ffmpeg / imagemagick / gimp / blender checkboxes;
   each row shows probe status (installed ✓ with path/version from the tools
   snapshot, or missing ✗ with a copyable one-line install hint). Checks write
   `enabledTools`; unchecked tools are NOT probed (same contract as the
   backend).
6. **高级 Advanced** — outputDir / dataDir / providersPatchPath /
   defaultTimeoutMs, collapsed by default.

**Interaction consistency** (one implementation, shared by every section): a
single `Section` component (title + one-line description + optional action +
content) and a single `Row` component (name + monospace meta + status badge +
right-aligned actions). All edits go to a LOCAL DRAFT; ONE「保存并生效」button
commits ONLY the dirty fields as ONE mutate batch — the host ConfigForm first,
the plugin's own `remote.settings.mutate` (`directMutate`) as an independent
fallback when no ConfigForm is served — with saving/saved/failed states and an
unsaved-changes banner. The three volatile JSON fields
(`providerOrder` / `enabledDshResources` / `enabledTools`) plus
`customProfiles` hot-reload via `VOLATILE_REBUILD_KEYS` on save.

**「媒体服务」conversation tab** (unchanged): live profile list, system
detection (`/synthmedia detect`) with the offline-H3 verdict, and offline
model downloads (`/synthmedia dl list|start <id>|cancel <id>`, 3s polling,
host Jobs UI kind `synthmedia-download`).

Storage: user customisation lives ONLY in the plugin's config fields
(`customProfiles` JSON string + the three volatile JSON-array strings above)
written through the host settings API — `customProfiles` is schema-validated
on every read (`src/page/custom.ts`) and corrupt payloads degrade to a warning
+ empty list, never a failed boot. Credential values are never stored; only
env-var NAMES.

### 系统资源检测阈值（评估「能否运行离线 H3」）

Probes: `os.cpus/totalmem/arch/platform`、目标目录 `fs.statfs`、darwin
`sysctl machdep.cpu.brand_string`、`which python3|uv|node` + `--version`。
全部只读、固定参数、3s 超时，失败降级为「未知 → 不足」并标注 unknownData。

| 维度 | 充足 | 勉强 | 不足 | 来源 |
|---|---|---|---|---|
| 内存 | ≥73 GiB | ≥48 GiB | 更低 | 73 GiB 为任务给定值（4-bit H3 统一内存）；48 GiB 为估算 |
| 磁盘（目标目录可用） | ≥480 GiB | ≥40 GiB | 更低 | **实测尺寸**：40 GiB = GGUF Q4 组合 33 GiB + 余量；480 GiB = 整仓 BF16 464.2 GiB + 余量（FL2VA 单族 133.8 GiB） |
| CPU | ≥8 核 | ≥4 核 | 更低 | 估算（sidecar 单流） |
| 运行时 | python/uv/node 齐备 | 缺 1 项 | 缺 ≥2 项 | sidecar 需要 python+uv |

### 离线模型下载

- 清单：`<dataDir>/downloads.json`（用户可编辑）。首次启动自动写入默认清单：
  MiniMax H3 全套官方文件的逐文件条目（开源发布仅含 **H3-Base**，即 HF 仓库根
  pipeline 的 FL2VA / Ref2VA 两个 checkpoint；官方文档明确 H3-Context-IR 是
  托管预处理系统、未随开源发布，H3-Regenerate-2K "not yet open-sourced"，
  二者均无独立权重可下载）。
- 官方下载源（2026-08-03 开源）：
  - Hugging Face（默认源）：https://huggingface.co/MiniMaxAI/MiniMax-H3
    （文件 URL 形如 `.../resolve/main/transformer/diffusion_pytorch_model-00001-of-00014.safetensors`）
  - ModelScope 镜像（备选，改写 `url` 前缀即可）：
    https://modelscope.cn/models/MiniMax/MiniMax-H3 （文件 URL 形如 `.../resolve/master/<path>`）
  - 本地部署指南：https://platform.minimax.io/docs/guides/local-deploy-h3 ；仓库：https://github.com/MiniMax-AI/MiniMax-H3
- 文件集：根 pipeline 全部文件（transformer 14 分片 + transformer_ref 14 分片
  （reference 子管线）+ text_encoder 14 分片 + vae 3 分片 + audio_vae +
  tokenizer/processor 配置 + model_index 等，共 79 个文件，BF16 Safetensors，
  约 33.1B 参数/仓库总占用 ≈ 355 GiB 含 FL2VA/Ref2VA 子目录副本）。默认清单
  **不含** FL2VA/Ref2VA 子目录（与根管线组件重复），需要时自行在
  downloads.json 补条目。
- 运行时要求：vLLM-Omni / SGLang / diffusers（见上文「Offline H3 runtime
  support matrix」）；4-bit GGUF 走 `unsloth/MiniMax-H3-GGUF`，不在本清单内。
- 目标目录：`<dataDir>/downloads/`（默认 `synthmedia-data/downloads/`，可在
  设置表单改 `dataDir`）。注意：每个条目下载为平铺的 `<id>.bin` 文件，文件名
  不保留仓库子目录结构；如需完整 diffusers 目录布局，建议直接用
  `huggingface-cli download MiniMaxAI/MiniMax-H3`，本清单适合单文件补拉。
  清单同时附带 **Qwen Image 三件套**（`qwen-image.diffusion-q4km.gguf` /
  `qwen-image.textenc-qwen25vl-q4km.gguf` / `qwen-image.vae.safetensors`，
  apache-2.0，本地 sd-cli 文生图用，落盘文件名正好等于 `local-qwen-image`
  profile 的默认权重路径）与 pinned 的 `sd-cli.macos-arm64.zip` 二进制资产
  （release master-1248-c48ce01）。这三个权重条目带实测 `sha256`：下载完成后
  自动校验，**校验不符绝不改名晋级**（字节留在 .part，删除后重试或换镜像）。

- 清单同时附带 **Sakura MiniMax-H3 Uncensored GGUF** 可选内置社区模型条目
  （`sakura-h3.*`，共 10 个文件，全部带 HF LFS 字节数与 `sha256`）：
  - 文本编码器（去审查/abliterated Qwen3-VL-32B-Instruct 前 50 层）来自
    https://huggingface.co/webmp3/Sakura-MiniMax-H3-Uncensored-GGUF ：
    `sakura-h3.textenc-uncensored-{q4km,q5km,q6k,q8}.gguf`，四档任选其一，
    通过 `sd-cli --llm` 传入；
  - 配套的剪枝 FL2VA 去噪器（`sakura-h3.fl2va-{q4km,q5km,q6k,q8}.gguf`，
    `--diffusion-model`，与所选编码器档位配对任选其一）以及
    `sakura-h3.video-vae.safetensors`（`--vae`）、
    `sakura-h3.audio-vae.safetensors`（`--audio-vae`）来自姊妹仓库
    https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF 。
  - 对应内置 profile `local-h3-sakura`（`sd-cli-video` 协议，本地进程适配器，
    默认 Q4_K_M 组合，四个量化档都作为可选模型 id 出现在能力/工作台清单中）：
    `sakura-minimax-h3-uncensored-q4km` / `-q5km` / `-q6k` / `-q8`。
    运行命令为 `sd-cli -M vid_gen`（`--cfg-scale 1.0 --steps 8 --rng cpu
    --diffusion-fa`，输出 MP4；需要 `ffmpeg` 在 PATH 或 H3_FFMPEG 指定）。
    权重默认路径是 `<dataDir>/downloads/sakura-h3.*.bin`，可通过
    `backends['local-h3-sakura'].sdcli` 覆盖；该路径尚未做真实端到端生成验证
    （`liveVerified: false`，仅单测 mock 进程覆盖）。
  - **不用插件下载器时的 shell 下载方法**（适用于所有使用者；目录按你自己的
    插件 dataDir 填写，**不要照抄某个人的项目路径**）。`dataDir` 可在配置页
    「高级」里查看，配置页「离线 H3 模型下载」底部也会显示实际的下载目标目录；
    默认值 `synthmedia-data` 是相对 `dsh web` 进程工作目录解析的（常见落在
    `$HOME/.dsh/profiles/<profile>/synthmedia-data`，也可能在插件项目目录，
    以你页面显示的为准）。下载文件名必须保持 `sakura-h3.*.bin`：

    ```bash
    # 改成你自己的插件数据目录（即配置页显示的 <dataDir>）
    DATA_DIR="/path/to/your/synthmedia-data"
    DL="$DATA_DIR/downloads"
    mkdir -p "$DL" && cd "$DL"

    # 两个 VAE 所有档位共用（约 5.4 GiB）
    curl -fL -C - --retry 5 -o sakura-h3.video-vae.safetensors.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF/resolve/main/minimax_h3_video_vae_fp16.safetensors"
    curl -fL -C - --retry 5 -o sakura-h3.audio-vae.safetensors.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF/resolve/main/minimax_h3_audio_vae_fp32.safetensors"

    # 以下四档编码器/去噪器互相独立：选哪个模型 id 就下哪一组
    # （每组 = 编码器 + 去噪器；全下约 140 GiB，通常只下一组即可）

    # Q4_K_M 档 → 模型 sakura-minimax-h3-uncensored-q4km（最小可用，约 33.5 GiB 含 VAE）
    curl -fL -C - --retry 5 -o sakura-h3.textenc-uncensored-q4km.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-Uncensored-GGUF/resolve/main/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q4_K_M-14.05GiB.gguf"
    curl -fL -C - --retry 5 -o sakura-h3.fl2va-q4km.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF/resolve/main/Sakura-MiniMax-H3-FL2VA-Pruned-Q4_K_M-11.71GiB.gguf"

    # Q5_K_M 档 → 模型 sakura-minimax-h3-uncensored-q5km
    curl -fL -C - --retry 5 -o sakura-h3.textenc-uncensored-q5km.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-Uncensored-GGUF/resolve/main/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q5_K_M-17.00GiB.gguf"
    curl -fL -C - --retry 5 -o sakura-h3.fl2va-q5km.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF/resolve/main/Sakura-MiniMax-H3-FL2VA-Pruned-Q5_K_M-13.78GiB.gguf"

    # Q6_K 档 → 模型 sakura-minimax-h3-uncensored-q6k
    curl -fL -C - --retry 5 -o sakura-h3.textenc-uncensored-q6k.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-Uncensored-GGUF/resolve/main/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q6_K-20.13GiB.gguf"
    curl -fL -C - --retry 5 -o sakura-h3.fl2va-q6k.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF/resolve/main/Sakura-MiniMax-H3-FL2VA-Pruned-Q6_K-15.42GiB.gguf"

    # Q8_0 档 → 模型 sakura-minimax-h3-uncensored-q8（最大/最高保真）
    curl -fL -C - --retry 5 -o sakura-h3.textenc-uncensored-q8.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-Uncensored-GGUF/resolve/main/Sakura-MiniMax-H3-TextEncoder-Uncensored-Q8_0-25.60GiB.gguf"
    curl -fL -C - --retry 5 -o sakura-h3.fl2va-q8.gguf.bin \
      "https://huggingface.co/webmp3/Sakura-MiniMax-H3-GGUF/resolve/main/Sakura-MiniMax-H3-FL2VA-Pruned-Q8_0-19.94GiB.gguf"

    ls -lh "$DL"
    ```

    各档预期文件大小（字节）：
    `q4km` 编码器 15,084,123,104 / 去噪器 12,575,954,688；
    `q5km` 18,251,265,184 / 14,791,788,672；
    `q6k` 21,616,356,128 / 16,553,660,256；
    `q8` 27,492,749,824 / 21,411,455,616；
    两个 VAE 5,207,808,496 / 605,254,808。
    也可用插件清单 `/synthmedia dl start <id>` 或配置页「开始下载」完成同样
    的下载与校验（条目带 HF LFS 字节数与 `sha256`）。
- 旧版 `downloads.json` 加载时会**保留已有条目并追加新增的内置条目**（同 id
  不覆盖），因此升级后 `sakura-h3.*` 等新内置条目会自动出现在下载清单中。
- 断点续传：字节先落 `<id>.bin.part`；重启任务时若存在合法 .part 则发
  `Range: bytes=<size>-` 续传（服务器不支持 Range 时自动从头）；完成后原子
  rename 为 `<id>.bin`；取消/失败保留 .part。HF/ModelScope 的 resolve URL 均
  302 重定向到 CDN，下载器自动跟随最多 5 次重定向（Range 头逐跳保留），每次
  重定向目标都过 SSRF 检查（私有/回环地址拒绝）；最终响应仍要求 200/206。
- 后台与取消：复用 `ctx.jobs`（宿主 JobRegistry，kind
  `synthmedia-download`），进度（百分比/速度/剩余）经 `updateProgress` 进入
  宿主 Jobs UI； Jobs UI 的取消与配置页取消同一 AbortController。
- 清单覆盖 H3 生态与 Qwen Image 本地图像生成三件套；清单条目 schema 校验
  （id 必须 `[a-z0-9][a-z0-9._-]*`），非法条目被丢弃。

## Environment variables (names only — values are never read into config/logs)

| Name | Purpose |
|---|---|
| `SYNTHMEDIA_ZGCI_API_KEY` / `SYNTHMEDIA_ZGCI_API_KEY_ENV` | zgci hub credential (Bearer) and its reference-name override |
| `SYNTHMEDIA_ZGCI_BASE_URL` | zgci hub base URL (default `https://hub.zgci.org`) |
| `MINIMAX_API_KEY` | MiniMax official credential **name** (Bearer); the value is resolved per call via DSH credentials or the environment, never stored |
| `SYNTHMEDIA_MINIMAX_API_KEY_ENV` | overrides the credential reference **name** used by `minimax-official` |
| `SYNTHMEDIA_MINIMAX_BASE_URL` | `minimax-official` base URL (default `https://api.minimax.io`) |
| `SYNTHMEDIA_MINIMAX_MODEL` / `SYNTHMEDIA_MINIMAX_MODELS` | default / full official model list (defaults: `MiniMax-H3`, `-Highspeed`, `-Lite`, `-Max`) |
| `SYNTHMEDIA_MINIMAX_RELAY_API_KEY` / `_API_KEY_ENV` | credential name for the blocked `minimax-relay` preset |
| `SYNTHMEDIA_MINIMAX_RELAY_BASE_URL` | `minimax-relay` base URL (unconfirmed; real submit stays blocked) |
| `SYNTHMEDIA_BZA_API_KEY` / `SYNTHMEDIA_BZA_API_KEY_ENV` | bza (or any Ark relay) credential and its reference-name override |
| `SYNTHMEDIA_BZA_BASE_URL` | Ark-compatible base URL (default `https://llm.inner.bza.edu.cn/plan/v3`; the public `ark.cn-beijing.volces.com` address is never hardcoded) |
| `SYNTHMEDIA_BZA_SEEDANCE_MODEL` / `_MODELS` | default / full video model list |
| `SYNTHMEDIA_BZA_SEEDREAM_MODEL` / `_MODELS` | default / full image model list |
| `SYNTHMEDIA_BZA_TTS_MODEL` / `_MODELS` | default / full TTS model list |
| `SYNTHMEDIA_BZA_VIDEO_SUBMIT_PATH` / `_STATUS_PATH` / `_CANCEL_PATH` | Ark video path overrides |
| `SYNTHMEDIA_BZA_IMAGE_SUBMIT_PATH` | Ark image path override |
| `SYNTHMEDIA_BZA_TTS_SUBMIT_PATH` / `_QUERY_PATH` | Doubao voice TTS path overrides |
| `SYNTHMEDIA_BZA_TTS_RESOURCE_ID` / `_SPEAKER` | TTS resource id (`seed-tts-2.0`) and voice id |
| `SYNTHMEDIA_DASHSCOPE_API_KEY` / `SYNTHMEDIA_DASHSCOPE_API_KEY_ENV` | Aliyun Model Studio credential NAME (Bearer) for the wan profiles, and its reference-name override (e.g. set `_ENV=DASHSCOPE_API_KEY` to use the official variable name directly) |
| `SYNTHMEDIA_DASHSCOPE_BASE_URL` | wan profiles base URL (default `https://dashscope.aliyuncs.com`; workspace domains are an override) |
| `SYNTHMEDIA_DASHSCOPE_VIDEO_MODEL` / `_MODELS` | default / full wan video model list |
| `SYNTHMEDIA_DASHSCOPE_IMAGE_MODEL` / `_MODELS` | default / full wanx image model list |
| `SYNTHMEDIA_GEMINI_API_KEY` / `SYNTHMEDIA_GEMINI_API_KEY_ENV` | Google GenAI credential NAME (`x-goog-api-key`) and its reference-name override (e.g. `GEMINI_API_KEY`) |
| `SYNTHMEDIA_GEMINI_BASE_URL` | Gemini profiles base URL (default `https://generativelanguage.googleapis.com`) |
| `SYNTHMEDIA_GEMINI_IMAGE_MODEL` / `_MODELS` | default / full Imagen model list |
| `SYNTHMEDIA_GEMINI_VIDEO_MODEL` / `_MODELS` | default / full Veo model list |
| `SYNTHMEDIA_OPENAI_API_KEY` / `SYNTHMEDIA_OPENAI_API_KEY_ENV` | OpenAI credential NAME (Bearer) and its reference-name override (e.g. `OPENAI_API_KEY`) |
| `SYNTHMEDIA_OPENAI_BASE_URL` | OpenAI media base URL (default `https://api.openai.com`) |
| `SYNTHMEDIA_OPENAI_IMAGE_MODEL` / `_MODELS` | default / full images model list |
| `SYNTHMEDIA_LOCAL_H3_AUTH` | `user:password` (Basic) or bearer token for local H3 |
| `SYNTHMEDIA_LOCAL_H3_BASE_URL` | videogen base URL (default `http://127.0.0.1:8791`) |
| `SYNTHMEDIA_LOCAL_H3_SIDECAR_BASE_URL` | videos-API sidecar URL (default `http://127.0.0.1:8000`) |
| `SYNTHMEDIA_LOCAL_H3_SIDECAR_MODEL` | model id exposed by the sidecar |
| `SYNTHMEDIA_SDCLI_BIN` | sd-cli binary path or bare command name. Resolution: this variable → `<repo>/.bench-qwen-image/sd-dist/sd-cli` when that file exists → a bare `sd-cli` via PATH |
| `SYNTHMEDIA_SDCLI_DIFFUSION_MODEL` / `_LLM` / `_VAE` | weight path overrides for the local Qwen Image profile. Resolution per file: this variable → `<dataDir>/downloads/qwen-image.*.bin` when that file exists (the download-manifest targets) → the matching file under `<repo>/.bench-qwen-image/models/` when it exists → the previous `<dataDir>/downloads/...` default (missing weights still fail with `E_OFFLINE_UNAVAILABLE`) |
| `SYNTHMEDIA_SDCLI_SPOOL_DIR` | spool root for sd-cli runs (default `<dataDir>/sd-cli`) |
| `SYNTHMEDIA_SDCLI_OFFLOAD_TO_CPU` | `1` → pass `--offload-to-cpu` (default off — measured pessimisation on Apple Silicon unified memory) |
| `SYNTHMEDIA_QWEN_UNCENSORED_DIR` | weight root of the local Qwen-Image-2.1 Uncensored set (default `<repo>/.bench-qwen-image/models-uncensored`) |
| `SYNTHMEDIA_QWEN_UNCENSORED_DIFFUSION_MODEL` / `_LLM` / `_VAE` | per-file weight overrides for the three uncensored profiles (dedicated names — they never move the `local-qwen-image` weights) |
| `SYNTHMEDIA_QWEN_UNCENSORED_VISION` | dedicated Qwen3-VL vision projector (mmproj) override for the uncensored profiles, passed as `--llm_vision`; REQUIRED by a reference-image submit there. Takes precedence over `SYNTHMEDIA_SDCLI_VISION`; default `<dir>/qwen3vl-gguf/mmproj-Qwen3VL-8B-Instruct-F16.gguf`, used only when that file exists |
| `SYNTHMEDIA_SDCLI_VISION` | generic fallback for the same uncensored-profile mmproj when `SYNTHMEDIA_QWEN_UNCENSORED_VISION` is unset (it does not affect `local-qwen-image`, which has no `sdcli.visionModel`) |
| `SYNTHMEDIA_QWEN_UNCENSORED_LORA4_DIR` / `_LORA8_DIR` | LoRA directories of the 4-step / 8-step Turbo profiles (defaults `<dir>/chatrlabs-omni` and `<dir>/chatrlabs-lora`) |
| `SYNTHMEDIA_SIDECAR_SYNC` | `1` → use synchronous `/v1/videos/sync` |
| `SYNTHMEDIA_OUTPUT_DIR` | artifact root (default `synthmedia-output`, git-ignored) |
| `SYNTHMEDIA_ZGCI_LEDGER` / `SYNTHMEDIA_ZGCI_OUT_DIR` | validation-script ledger and artifact paths (defaults under the output root; used to test the guard with throwaway fixtures) |
| `SYNTHMEDIA_ZGCI_POLL_MS` | validation-script poll cadence override (default 15 s; tests use a short value) |

## Sub-tasks, sidebar tab & artifact operations (v0.2 round)

### Generation jobs as observable sub-tasks

Every `synthmedia_generate` is an observable child task of the calling agent
without blocking it:

- the `JobRecord` itself now carries additive `owner` (the calling agent
  session id, `exec.agent.id`), `ancestors` (its parent-session chain) and
  `toolCall` (`callId`/`rootCallId`) fields, persisted in `job.json` —
  attribution survives restarts;
- the host Jobs registry face stays the UI face (`kind: 'synthmedia'`,
  `owner`, cancel hook, progress), and `JobManager.list({ owner? | session?,
  limit? })` is the read face: running/queued first, then newest-first.
  `owner` returns exactly one agent's jobs; `session` returns the session
  TREE — that session's own jobs plus every job whose `ancestors` contain it
  (the agents it spawned). A record without `owner` (legacy) is never listed
  under a session filter;
- seam decision: `ctx.subagents` (`@deepseek-ai/dsh-subagent`,
  `SubagentProvider.startActivation`) models **LLM child agents** — its
  `SubagentStartRequest` requires a live `parent: Agent` object, a
  `prompt: ContentBlock[]` and a registered backend, and its lifecycle is
  published via `subagent/start` / `subagent/end` events. A media job is not
  an LLM conversation, so the plugin does NOT spoof a subagent activation and
  emits no synthetic events; the compliant representation is the jobs
  owner-attribution above.
- **cybernetics compatibility**: no patch to dsh-cybernetics is needed. A
  cybernetics task/verify/triage agent that calls `synthmedia_generate` has
  its own session id, so `exec.agent.id` — and therefore `job.owner` — is the
  child session, while `apply()` walks the live `ctx.agents` registry through
  `agent.session.meta.parentSession` to record the ancestor chain. The parent
  conversation's `/synthmedia jobs` therefore lists the round's generation as
  `/synthmedia jobs` in the parent — the listed `owner` is the child session
  id visible in the session tree.
- the parent agent is never blocked: `synthmedia_generate` returns
  immediately; waiting is an explicit `synthmedia_wait` (or the sidebar tab).

### Sidebar tab (better-sidebar, optional)

When `dsh-better-sidebar` is installed, the plugin registers a
`synthmedia:jobs` tab (+ menu, `single: true`, order 60, zh/en title via
locale) showing the current session's generation jobs: status badge,
backend/model/modality, progress bar, elapsed time, error and the artifact
list. Auto-refresh (2 s) runs ONLY while the tab is visible, and ONLY over the
token-gated endpoint below; hidden tabs stop refreshing. The command transport
is never put on a timer (see "Session-event hygiene"). Clicking a file name (or the menu's「在 Sidebar 预览」) opens it in
the sidebar editor through `TabComponentProps.onOpenFile`.

**Degradation**: `betterSidebar` is never in the client's top-level `inject`
list (an absent service would stall the whole client entry). It is read via
`ctx.get('betterSidebar')` / `ctx.inject(['betterSidebar'], …)` plus a short
retry; without the service everything else (settings cards, conversation
view) keeps working, and the conversation「媒体服务」view carries the same
jobs panel as the fallback entry (preview degrades to copy-path + notice).

**Native「新页签」guide scroll shim**: DSH's native right-Sidebar tab body is
`overflow:hidden`, and the new-tab guide is `min-height:100%` with
`justify-content:center`. Once the registered tab types are taller than the
pane, the list overflows BOTH ends — the top entries are clipped and there is
no scroll container, so they cannot be reached. Any plugin tab (ours
included) adds a row, so the plugin injects one scoped rule while active
(`[class*="_tabBody"] [class*="_guide"]{justify-content:flex-start;
overflow-y:auto;max-height:100%}`), skips it when an identical tag is already
present (client reload / HMR), and removes it with the fiber. Verified by a
standalone reproduction of the native CSS: without the rule the first entries
are cut off and the list cannot scroll; with it the list starts at the top and
scrolls. The condition "center when it fits, start when it overflows" is what
`justify-content: safe center` is for, but Chromium parses that declaration and
still renders unsafely in flexbox (probed: `CSS.supports()` is true while the
rendered list stays top-clipped), so the rule pins `flex-start` — the only
cost is that a short list is top-aligned instead of vertically centred. The
real fix belongs upstream (the guide body should scroll from `flex-start`).

**Session-event hygiene**: the host command service appends
`command/run` + `command/done` session events for EVERY execution, and the GUI
renders them as transcript lines. Polling `/synthmedia jobs` through
`remote.commands.execute` therefore printed a duplicate
`>_ synthmedia · 当前没有生成任务。` line on every tick and grew the session log
without bound. Auto-refresh now goes through the token endpoint (no session
events); the command transport is used only on demand — mount, tab re-shown,
artifact reveal/cancel (one click, one event) and the panel's「刷新」
(`jobs.refresh`) button.

**Older host, same page**: a host that predates the endpoint answers 404, so
the panel falls back to the command transport on the first failure (also 403,
also a thrown fetch) for that mount — one read, no timer, list still renders.
The `--limit` flag is only sent when the user pages the history, so the plain
list stays compatible with an older host; `--limit` parsing and the paged view
take effect after the host restart (an older host rejects the flag, which is
why the default list never sends it).

History is never pruned: completed jobs keep their record (`job.json`) and
artifacts, the panel lists running jobs first and then the newest finished
ones, and「加载更早的任务」(`jobs.more`) doubles the page size 50 → 200.

A host restart mints a NEW page token, so a page left open keeps a stale one
and the endpoint answers 403. The panel notices that status, degrades to the
command transport for the rest of that mount (one read, no timer), and fetches
again on the next mount after a reload — no死循环, no error stuck on screen.

**Command transport**: better-sidebar renders the tab inside its OWN client
fiber, whose `inject` list has no `remote.commands` namespace — reading
`props.ctx.remote.commands` there is undefined, which used to leave the panel
on「加载中…」forever. The plugin therefore captures its own
`ctx.remote.commands.execute` at activation and hands it to the component
through the descriptor closure; a missing transport now renders an explicit
note, and every `/synthmedia jobs` read is bounded by a 12 s timeout so the
panel can never hang silently.

### Artifact operations (popup menu, right-click or「⋯」)

- **Download**: the optional host webserver (`ctx.webServer`, late-bound with
  `ctx.inject(['webServer'], …)`) serves
  `GET /synthmedia/api/artifact/<jobId>/<file>` — streamed bytes,
  `Content-Disposition: attachment`, correct Content-Type. Every path passes
  the fence (`fenceArtifactPath`): strict job-id/file-name patterns, output
  root containment, and a **realpath** check that refuses symlink escapes;
  violations are 404s. The job LIST has its own route
  (`GET /synthmedia/api/jobs`) that is **token-gated**: the host mints a
  random per-activation token, injects it into the served page through the
  `webserver/index-inject` seat (`globalThis.__SYNTHMEDIA_JOBS_TOKEN__`), and
  compares it with `timingSafeEqual`. It answers from the same
  `runPageCommand` path as `/synthmedia jobs` (same JSON, same session-tree
  scoping, same `downloadBase`), is read-only, and never writes a session
  event. When no webserver is present the client hides the download action
  (`downloadBase` absent from `/synthmedia jobs`).
- **Copy paths**: relative path against the session cwd (`scope.cwd`),
  absolute path as-is; `navigator.clipboard` with a textarea fallback, and a
  visible note on failure.
- **Open containing folder**: `/synthmedia reveal <jobId>` — fenced to the
  output root, then `open -R` (darwin) / `explorer /select,` (win32) /
  `xdg-open <dir>` (linux), spawned argv-only, `shell: false`.
- **Cancel from the UI**: `/synthmedia cancel <jobId>` performs the same
  cooperative cancellation as the `synthmedia_cancel` tool.

### Frame conditioning (first/last frame images, additive)

`synthmedia_generate` accepts optional `firstFrame` / `lastFrame` — absolute
file paths to jpg/png/webp images (≤ 8 MB each, format verified by magic
bytes, inlined as data URIs; the bytes are never persisted or logged, the job
record only keeps the roles). Video backends built on the MiniMax V2 video
protocol (`minimax-video-compatible`: the zgci hub H3 AND the MiniMax official
preset) splice them into the multimodal `content` array as
`{type:'image_url', image_url:{url}, role:'first_frame'|'last_frame'}`, and an
image-led request omits `ratio` (the API derives it from the first frame).
Other protocols ignore frames (Ark seedance has its own frames script; task-api
rejects unknown fields). A 0/1/2-image request maps to the documented
text-to-video / first-frame / last-frame / first-last modes.

### New commands### New commands

```
/synthmedia jobs [--limit N] [owner]
                             # caller-session-tree list (JSON payload; running first)
                             # --limit ∈ 1..200 (default 50, never pruned)
/synthmedia reveal <jobId>   # open the artifact's folder in the file manager
/synthmedia cancel <jobId>   # cancel one running job
```

`jobs`, `reveal` and `cancel` are session-scoped: the invoking agent (the
command contract's `invocation.agent`) is the authority, the parent session
sees its spawn tree, and an explicit `jobs <owner>` is honored only for the
caller itself. Another conversation's owner, job id or artifact is refused —
the generation of a cybernetics task agent is visible to the round's parent
conversation, never to unrelated sessions.

### Manual verification (needs a running host + browser refresh)

1. Restart the host (the profile symlink already points at this repo) and
   hard-refresh the Web GUI.
2. Open the sidebar「+」menu →「生成任务」tab appears; empty state explains
   how to start a job.
3. In a session, run `synthmedia_generate` (an offline/mock profile keeps
   this cost-free), then check: progress bar advances, cancel works, artifact
   click opens the sidebar editor,「⋯」menu actions behave (download via
   `http://127.0.0.1:<port>/synthmedia/api/artifact/…`).
4. Switch to another tab / close the sidebar and confirm (DevTools network)
   that `/synthmedia jobs` polling stops while hidden.
5. Uninstall/disable better-sidebar, restart: settings cards and the
   conversation「媒体服务」view must still work with the jobs panel present.
6. cybernetics attribution: run a goal round whose task agent generates an
   image on an offline profile; `/synthmedia jobs` in the parent shows the
   child session id as `owner` and `ancestors` containing the parent, while
   another conversation's `/synthmedia jobs` does not list it at all.
7. HMR/reload: reload the Web GUI with the plugin active — the tab registers
   once (no duplicate-id error), and closing the tab stops the polling.

## Workbench（工作台）

A direct GUI submit path: pick an image or video model, type a prompt, press
「生成」and watch the job to its artifacts — **no agent round-trip**. The
workbench is a `conversation.view` tab (id `synthmedia-workbench`, order 19,
right next to「媒体服务」order 18, zh/en labels through the `synthmedia`
locale namespace), registered by the same client module as the settings card
and the media tab.

### Form fields

| Field | Notes |
|---|---|
| Modality | 图像 / 视频 toggle; the backend and model lists are filtered by it |
| Backend / provider | every configured profile that serves the modality, ranked profiles first; shows online / protocol-verified / live-verified / real-submit badges, priority rank, effective-default and ecosystem |
| Model | the models of that backend for the modality, with the capability notes |
| Prompt | required; trimmed, ≤ 8000 chars |
| Negative prompt | optional, ≤ 4000 chars |
| Size / resolution | free text (`1280x720`, `720p`, `2K`, `832*480`); the model's declared sizes are offered as one-click chips |
| Duration (video) | number bounded by the model's `min/maxDurationSeconds`, plus chips for models that only accept discrete `durations` |
| Seed | optional integer `0 … 2147483647` |
| Output directory | optional; the configured default (`defaultOutputDir`, i.e. `resolve(config.outputDir)`) is shown as the placeholder, **leaving it empty submits to the default directory** |
| Reference images | optional, JPEG / PNG / WebP, only rendered for models whose capability declares `supportsReferenceImages`; otherwise the form shows「该模型不支持参考图」and plain text-to-image / text-to-video still works |

Submitting posts to the generate route; the returned job id is polled (2.5 s)
over the SAME token-gated jobs endpoint the「生成任务」panel uses, so the
workbench never writes a `command/run` + `command/done` pair into the session
log while polling. Terminal jobs render their artifacts inline (`<img>` /
`<video>` through `?disposition=inline`) next to a download link that keeps the
route's default `attachment` semantics.「取消任务」uses the existing
session-scoped `/synthmedia cancel <jobId>` command (one click, one session
event, as before). Prompt and parameters are kept in `localStorage`
(`dsh-synthmedia:workbench-draft`) so they survive a tab switch or reload.

### Output directory (optional, additive)

`outputDir` moves ONE job's artifacts without touching the plugin
configuration:

- **Unset / empty ⇒ the configured default.** The layout stays
  `<defaultOutputDir>/<jobId>/job.json` + `result.<ext>`, `job.json` carries no
  `outputDir` field, no index pointer is written — byte-for-byte the previous
  behavior.
- **Absolute path** is used as-is; a **relative path** resolves against
  `process.cwd()` (exactly the semantics the configured `outputDir` always
  had); a leading `~/` expands to the home directory. The resolved ABSOLUTE
  base is persisted as `JobRecord.outputDir` and the artifacts land in
  `<resolvedOutputDir>/<jobId>/`.
- Validation: string only, trimmed, ≤ 1024 chars, no NUL / control
  characters; a directory that cannot be created fails the submit with the
  structured `E_OUTPUT_DIR` (400). The client shows the default directory as
  the placeholder and sends `outputDir` only when the user typed something.
- Lookup: a job outside the default root is found through a small pointer
  `<defaultOutputDir>/.job-index/<jobId>.json` (`{ id, baseDir }`).
  `JobManager.get()` / `list()` merge the default-root jobs with the indexed
  ones; **every pointer is re-validated** against the `job.json` it names
  (`id` must match) and a missing / malformed / relative / mismatched pointer
  is skipped, never trusted and never fatal. The artifact route
  (`GET /synthmedia/api/artifact/<jobId>/<file>`) resolves the job directory
  through the same verified path and fences the file inside
  `<jobBase>/<jobId>/` (strict id/file patterns, realpath containment, so a
  symlink escape, a traversal, a forged job id or a tampered pointer is a 404
  that leaks no path). `?disposition=inline`, the attachment download and
  `/synthmedia reveal <jobId>` keep working for custom-directory jobs.

### The workbench APIs

```
GET  /synthmedia/api/workbench?token=<page token>&session=<session id>
→ 200 { modalities:["image","video"],
        backends:[{ id, protocol, modalities, online, protocolVerified, liveVerified,
                    realSubmitAllowed, priority?, effectiveDefault?, ecosystem?,
                    supported?, ecosystemReason?,
                    models:[{ id, modality, sizes?, ratios?, durations?,
                              minDurationSeconds?, maxDurationSeconds?, formats?, notes?,
                              supportsReferenceImages?, maxReferenceImages? }] }],
        defaults:{ image:{backend,model}, video:{backend,model} },
        defaultOutputDir,                     # resolve(config.outputDir)
        limits:{ maxPromptChars, maxNegativePromptChars, maxBodyBytes,
                 maxFrameDataUriChars, maxImageDataUriChars,
                 maxReferenceImageDataUriChars, maxReferenceImages, maxTotalImages,
                 maxOutputDirChars, maxDurationSeconds, maxSeed },
        artifactBase? }

POST /synthmedia/api/generate?token=<page token>&session=<session id>
     { backend, model, modality:"image"|"video", prompt,
       negativePrompt?, size?, durationSeconds?, seed?,
       firstFrame?, lastFrame?,          # inline data URIs only, video only
       referenceImages?,                 # ≤ 4 inline data URIs, magic-byte checked
       outputDir? }                      # optional; empty ⇒ default directory
→ 201 { job:{ id, backend, model, modality, status, progress, createdAt, owner, promptPreview, outputDir? } }
→ 400 { error:{ code, message } }      # E_JSON / E_BODY / E_BACKEND / E_MODEL / E_MODALITY /
                                        # E_PROMPT / E_NEGATIVE_PROMPT / E_SIZE / E_DURATION /
                                        # E_SEED / E_FRAMES / E_REFERENCE_IMAGES / E_OUTPUT_DIR /
                                        # E_SESSION (+ sanitized start() errors)
→ 403 { error:{ code:"E_UNAUTHORIZED" } }
→ 413 { error:{ code:"E_BODY_TOO_LARGE" } }   # body > 16 MiB
```

The inventory is capability data only: no base URL, no credential env NAME and
never a credential VALUE (`buildWorkbenchPayload` copies nothing but the fields
above, and every free-text field goes through `sanitizeText`). Audio and text
backends/models are dropped — the workbench is image/video only. The job is
started through the SAME `JobManager` as the agent tool, with
`start(request, { owner: session })`, so a workbench job is owned by the
submitting session and appears in that session's「生成任务」panel and in
`/synthmedia jobs` (session-tree scoped) exactly like a tool-started job.

### 清理产物（cleanup, additive）— 默认清空全部历史（含其它会话）

「清理产物」is the third workbench route. In the workbench UI the default is
**全部历史（含其它会话）**: it clears **every visible historical job** — not
just the calling session's — because the user asked that anything worth
keeping be saved by hand first and that clearing removes the whole history.
The artifact files, the job record (`job.json`), the emptied job directory,
the `.job-index` pointer and any backend spool copy (including the sd-cli
`ref-*.png` reference-image copies) are all removed, so the cleared jobs
disappear from「生成任务」and from the draft's recent list. **不可撤销**
(there is no recycle bin / undo).

Three scopes exist (all validated server-side against a whitelist):

- **`all` — 全部历史（含其它会话）** (the UI default): every job under the
  default output root plus every custom-output job reachable through a
  **strictly verified** `.job-index` pointer, regardless of owner/session.
  No owner/ancestors filter is applied.
- **`session` — 本会话**: only jobs visible to the calling session tree
  (`owner === session` or `session` among the owner's `ancestors`); another
  session's job is neither touched nor named.
- **`job` — 当前任务**: exactly one job id (strict UUID) visible to the calling
  session; the scope button is disabled in the UI when no current job exists.

```
POST /synthmedia/api/cleanup?token=<page token>&session=<session id>
     { scope:"job"|"session"|"all",     # whitelist; anything else is E_SCOPE
       jobId?,                           # strict UUID, REQUIRED when scope is "job" (E_JOB_ID)
       deleteRecords?,                   # omit/false = keep the record; true = delete job.json
                                         # (+ the emptied job dir, .job-index pointer and spool)
       dryRun?,                          # plan only: nothing is written
       confirm? }                        # a real deletion REQUIRES confirm:true (400 E_CONFIRM)
→ 200 { dryRun,
        jobs:[{ id, backend, model, status, dir, files, bytes, recordsDeleted? }],
        skipped:[{ id, reason }],
        totalFiles, totalBytes }
→ 400 { error:{ code, message } }   # E_JSON / E_BODY / E_SCOPE / E_JOB_ID / E_SESSION / E_CONFIRM
→ 403 { error:{ code:"E_UNAUTHORIZED" } }
→ 413 { error:{ code:"E_BODY_TOO_LARGE" } }   # body > 64 KiB
```

Semantics (`JobManager.clearArtifacts({ session?, all?, ids?, deleteRecords?, dryRun? })`):

- **Scope.** With `scope:"all"` (or `all:true`) there is **no owner/ancestors
  filter**: default-root job directories whose name is a strict UUID and whose
  `job.json` agrees with it are enumerated, plus custom-directory jobs through
  `.job-index` pointers. Every pointer is re-verified (UUID id, absolute
  `baseDir`, `<base>/<id>/job.json` with matching `id`, base/record agreement);
  a broken or tampered pointer is reported as `skipped`
  (`index-invalid` / `index-unverified` / `index-bad-id` /
  `index-base-mismatch`) and is never fatal, never deletes anything.
  `scope:"session"` keeps the session-tree filter (a job is in scope when
  `owner === session` or `session` is among the owner's `ancestors`; another
  session's job is neither touched nor named, an explicitly requested
  invisible id is `skipped: not-found` so existence is never confirmed), and
  `scope:"job"` narrows to exactly that id.
- **Confirm + dry run.** `dryRun:true` returns the plan and writes NOTHING (no
  unlink, no `job.json` rewrite, no spool purge). A real deletion without
  `confirm:true` is refused with `E_CONFIRM` before the JobManager is reached.
- **`deleteRecords:true` — 清空历史 (the UI default)**: every regular file in
  the job directory (artifacts AND `job.json`) is deleted, an emptied job
  directory is `rmdir`ed and its `.job-index/<jobId>.json` pointer is removed.
  The record is only reported as `recordsDeleted:true` when `job.json` was
  actually unlinked (a failed unlink is `delete-failed: job.json`, the pointer
  stays, and the UI keeps the job). **The base directory itself is never
  deleted** (only `<base>/<jobId>/`).
- **`deleteRecords:false` / omitted — 仅删产物、保留记录**: every regular file
  in the job directory except `job.json` is deleted, then `job.json` is
  rewritten with `artifacts: []`, a new `artifactsClearedAt` (ISO) and a fresh
  `updatedAt` — status, owner, timings and `remoteId` are preserved, so the job
  stays in the list with no preview/download links. (The HTTP API defaults an
  omitted flag to false; the workbench UI always sends `true` unless the user
  opts out.)
- **Fences (unchanged in every scope, `all` included).** The job directory must be exactly `<base>/<jobId>`, where `base`
  is the default output root or the `outputDir` **the record itself names** — a
  pointer that disagrees with the record is `index-base-mismatch`. The real
  path must be exactly `<real base>/<jobId>` (a symlinked job directory is
  `fence-refused`). Inside the directory only regular files that sit directly
  in it are deleted (`lstat().isFile()`): a symlink is never followed and a
  subdirectory is never descended into — both are reported as
  `entry-not-a-regular-file: <name>`. The base directory itself is never
  deleted (only `<base>/<jobId>/`). In `session` / `job` scope a broken or
  tampered pointer is reported as `skipped` only when the caller named that
  id and ignored otherwise (an unverifiable pointer can never disclose another
  session's job id); in `all` scope every unusable pointer is reported as
  skipped.
- **Running / queued jobs are skipped** (`reason: "running"`) — a live job is
  never touched.
- **Spool copies go too.** A backend that keeps something outside the job
  directory implements the optional `GenerationBackend.purge(remoteId)`; when
  the record carries a `remoteId`, cleanup calls it (best-effort: a failure is
  `spool-purge-failed` and never fails the cleanup). `sd-cli-image` and
  `sd-cli-video` implement it — the whole `<spoolRoot>/sdcli-<uuid>` directory
  (rendered output, the **prompt-bearing** `sd-cli.log`, `state.json`, and the
  `ref-*.png` reference-image copies) is removed, fenced by the exact
  `sdcli-<uuid>` pattern, a non-symlink directory check and realpath
  containment inside the spool root. Every other protocol keeps nothing on
  disk and therefore needs no purge.

UI flow: the workbench toolbar has a「清理产物」button. Clicking it requests a
**dry-run plan** for the default「全部历史（含其它会话）」scope and opens a
confirm panel showing the irreversible warning
「此操作不可撤销；需要保留的产物请先下载保存。」,「N 个任务 / M 个文件 / 约
X MB」plus「将删除 N 条任务记录（含 job.json 与索引指针）」, a three-way scope
switch（全部历史（含其它会话） / 本会话 / 当前任务, default 全部历史;
当前任务 is disabled when no job is selected）, an **opt-out** checkbox
「保留任务记录（只删产物文件）」(unchecked by default ⇒ clears history;
checking it re-plans with `deleteRecords:false` and shows「仅删除产物文件，任务
记录会保留」) and「确认清理（N 个任务）」/「取消」. An empty plan is shown
explicitly as「没有可清理的任务。」and keeps confirm disabled. Every
scope/checkbox change re-plans through a fresh dry run. Confirming posts
`confirm:true`, shows「已清理 M 个文件，共 X MB」plus「已删除 N 条任务记录」
when records went and any skipped reasons; every cleared job id is removed
from the draft's `recent` list, and when the selected record was deleted the
job panel is cleared instead of showing「任务未出现在本会话的任务列表里」.
「生成任务」(JobsPanel) re-reads the job list whenever it becomes visible and on
its visible poll, so deleted records are no longer listed (kept records with
`artifacts:[]` still are, with no preview/download links). Other HTTP errors
render as `[E_CODE] message`.

If the cleanup route is unavailable — the running host has not loaded the new
route yet (HTTP 404) or the page token is stale after a host restart
(401/403), or the POST fails at the network level — the workbench renders the
explicit hint「清理接口不可用：宿主尚未加载新路由，请重启 DSH 宿主并硬刷新浏览器
后重试」instead of a bare `http 404`; the panel is not opened, nothing hangs,
and the next click retries. **Restart DSH and hard-refresh the browser** after
updating the plugin so the route and the page token both come from the new
host.

`node scripts/cleanup-dry-run.mjs [sessionId] [outputDir] [deleteRecords] [scope]`
prints the same plan from the CLI — it is dry-run by construction (`dryRun:
true` is hard-coded and there is no flag to make it delete). Pass `true` as the
fourth argument to preview the history-clearing plan (artifacts + `job.json`
+ index pointer); pass `all` as the fifth argument to preview the
whole-history scope (default `session`).

**Cleanup debug log.** Every `POST /synthmedia/api/cleanup` request appends one
sanitized line to the repo-root `cleanup-debug.log` (absolute path derived from
the module location via `import.meta.url`, not a hard-coded home directory):
time, session, scope, jobId, dryRun, confirm, deleteRecords, result
job/file/byte/skipped counts, skipped `id:reason` pairs and the error code
(including `E_UNAUTHORIZED` / `E_SESSION` / `E_CONFIRM` / `E_JSON` etc.).
It never records prompt text, artifact contents or credential material, and a
logging failure never affects the response. A dry-run plan followed by no
confirm leaves `dryRun=true confirm=false` lines and no deletion line, which
distinguishes「只点了第一个按钮」from a failed confirmed POST.

### Security

All three workbench routes are gated by the same per-activation random token as
`GET /synthmedia/api/jobs` — the host injects it into the served page through
the `webserver/index-inject` seat (`globalThis.__SYNTHMEDIA_JOBS_TOKEN__`) and
the shared `tokenMatches` helper compares it with `timingSafeEqual` (query
`token=` or the `x-synthmedia-token` header). A `session` query parameter is
required on both routes. The submit body is strictly validated before anything
reaches the JobManager (non-empty prompt, modality whitelist, numeric ranges,
size token pattern, 16 MiB body cap enforced both by `content-length` and while
streaming), and every failure answer is a sanitized structured JSON error.
`firstFrame` / `lastFrame` accept an INLINE `data:image/jpeg|png|webp;base64,…`
only — a filesystem path is rejected, the workbench never reads the server's
disk. `realSubmitAllowed:false` profiles stay readable but the form disables
submit for them.

### Reference images (additive)

`referenceImages: string[]` lets a model use up to 4 reference pictures
(`role: 'reference_image'` — subject/style guidance; prompt and size still
drive the output, unlike `firstFrame` / `lastFrame`, whose semantics are
unchanged). Server-side validation:

- inline `data:image/jpeg|png|webp;base64,…` ONLY (a filesystem path or a
  remote URL is refused), ≤ 2.5 MiB of data-URI text per image, ≤ 4 reference
  images and ≤ 6 images in total per request (frames + references);
- **magic bytes are checked on the DECODED payload**, so a declared MIME can
  never be faked (`data:image/png;…` carrying JPEG bytes is `E_REFERENCE_IMAGES`);
- the body cap was raised from 1 MiB to **16 MiB** for inline images;
- the selected model must DECLARE the capability: an undeclared model /
  backend is refused with `E_REFERENCE_IMAGES` before a job (and its
  directory) exists and before any network I/O — **a reference image is never
  silently dropped**.

Wire mapping (protocol adapters, never provider branches):

| Protocol | Reference images |
|---|---|
| `volcengine-ark-compatible` (video, Seedance 2.x) | appended to the `content` array as `{type:'image_url', image_url:{url}, role:'reference_image'}`; text content, `resolution`/`ratio`/`duration`/`seed` unchanged |
| `volcengine-ark-compatible` (image, Seedream 5.0) | the request body gains `image` — a data URI string for one image, an array for several; prompt / size / `response_format` unchanged |
| `minimax-video-compatible` (MiniMax-H3 family) | `image_url` entries with `role:'reference_image'` in the documented `content` array; the existing "image present ⇒ omit `ratio`" rule is kept |
| `sd-cli-image` (local Qwen-Image-2.1 Uncensored, **one** image) | the data URI is decoded, magic-byte re-checked and written into the run's spool directory as `ref-<index>.<ext>`; argv gains `--ref-image <file> --llm_vision <mmproj>` right before `-o`. `first_frame` / `last_frame` are refused with `E_REQUEST`; a profile without `sdcli.visionModel` refuses a reference submit with `E_OFFLINE_UNAVAILABLE`. Locally verified (see the uncensored section) |
| every other protocol (openai-images / dashscope / google / sd-cli-video / task-api / chat / audio) | refuses with `E_REFERENCE_IMAGES` before any network I/O or process spawn |

Capability declarations (`ModelCapabilitySpec.referenceImages` /
`maxReferenceImages`) exist ONLY for `doubao-seedance-2.0`,
`-2.0-fast`, `-2.0-mini`, `-2.5`, `doubao-seedream-5.0-flash`,
`-5.0-pro`, the official `MiniMax-H3` / `-Highspeed` / `-Lite` / `-Max` and the
three local `qwen-image-2.1-uncensored*` models (the last with
`maxReferenceImages: 1`). The per-model COUNT limit (4) for the cloud models is
a conservative plugin-side cap, **not a provider-quoted maximum**. The official
`qwen-image` profile stays text-to-image only (this checkout carries no
Qwen2.5-VL vision projector and the reference path is unverified for it).

> **Honest status:** the reference-image WIRE SHAPES above follow the
> documented create surfaces, but they have **NOT been exercised against a
> real paid endpoint** in this round (all verification is mock/localhost).
> Treat a first live reference-image generation as a verification step, and
> check the provider's current reference-image count limit before relying on
> more than one image.

### Current limits

- Image and video only (audio/text remain agent-tool surfaces).
- Frames and reference images are inline data URIs capped by the 16 MiB body
  limit (no file upload, no server-side file read).
- Reference images are declared for the Ark Seedance 2.x / Seedream 5.0 and
  MiniMax-H3 tiers (wire shape documented-but-not-live-verified, see above) and
  for the three local `qwen-image-2.1-uncensored*` models (locally verified,
  **one** image). Reference images live in memory only — they are deliberately
  NOT persisted in the `localStorage` draft, so a reload requires re-picking
  them (the draft stores text parameters and `outputDir` only).
- A custom `outputDir` job is discovered through `.job-index` pointers under
  the default root: if that directory is deleted or the pointer is lost, the
  job disappears from `get()` / `list()` (its files stay on disk).
- 清理产物 covers the job directory and (through `purge`) the sd-cli spool only;
  a backend that stores bytes anywhere else would need its own `purge`
  implementation. The cleanup plan counts files inside the job directory — the
  spool size is not added to `totalFiles` / `totalBytes`.
- Progress polling reads the session's job list (`limit=50`), so a workbench job
  older than the newest 50 jobs of that session shows「任务未出现在本会话的
  任务列表里」instead of its status.
- The workbench does not estimate cost; the model badge and the caption only
  remind that real submissions are billed.
- **The new routes (workbench inventory, submit AND 清理产物) and the new tab
  need a DSH host restart plus a hard browser refresh.** Until then the running
  host serves neither route, the page has no token for them, and the tab renders
  an explicit「工作台接口不可用」notice (no blank pane, no thrown error). A
  cleanup POST against such a host (404/401/403 or a fetch failure) renders
  the dedicated「清理接口不可用：宿主尚未加载新路由，请重启 DSH 宿主并硬刷新浏览器
  后重试」hint instead of `http 404`.

## Tools

```
synthmedia_capabilities()
→ backends with protocol, models, per-model capability limits, online,
  protocolVerified, liveVerified, realSubmitAllowed

synthmedia_generate({ backend: "zgci-h3", model: "minimax-h3", modality: "video",
                      prompt: "aurora over mountains", durationSeconds: 4, size: "1280x720" })
→ { job: { id, status: "running", progress: 10, ... } }   // also in the host Jobs UI

synthmedia_status({ id })
synthmedia_wait({ id })
synthmedia_cancel({ id })
```

Jobs persist `job.json` + artifacts (`result.mp4` / `result.png` / `result.jpg` /
`result.mp3` / `result.wav` / `result.txt` / `result.bin`) under
`<outputDir>/<jobId>/`. Artifacts are written from raw `Buffer`s fetched through
`response.arrayBuffer()` — no character decoding anywhere, so `0xff`, `0x80` and
multi-byte UTF-8 bytes survive byte-for-byte (regression-tested for video, image
and audio).

`job.json` timestamps keep the two clocks apart: `createdAt` / `downloadedAt` /
`finishedAt` are **local** (`downloadedAt` is written only after the artifact
bytes have landed), while `remoteCompletedAt` is the **provider's** terminal
instant (`completed_at`, or the terminal `updated_at`). Either one may be
absent; neither is ever derived from the other.

## Guarantees & limits

- **No silent routing/fallback**: a job is pinned to one profile; unknown
  backend/model/modality are structured errors (`E_NO_BACKEND`, `E_MODEL`,
  `E_MODALITY`); offline failures map to `E_OFFLINE_UNAVAILABLE`.
- **No unverified submission**: `protocolVerified: true` is required on the
  profile; otherwise `E_PROTOCOL_UNVERIFIED` before any network I/O.
- **No silently ignored size**: for the Ark video task API a tool-level `size`
  is mapped to `resolution` + `ratio`, and an inexpressible size fails with
  `E_SIZE` before any request (request-body regression-tested). The official
  MiniMax V2 API follows the same rule (resolution tiers / value-matched
  ratios, `E_SIZE` otherwise).
- **Remote time ≠ local time**: `remoteCompletedAt` is only ever the
  provider-reported terminal instant (`completed_at`, or a terminal status's
  `updated_at`); `downloadedAt` and `finishedAt` are **local** clocks, written
  only after the artifact bytes finished downloading/writing. A provider that
  reports no timestamp yields no `remoteCompletedAt` — the plugin never invents
  one, and never labels a local time as remote.
- **Documented fields only**: adapters submit the documented wire fields. The
  MiniMax V2 schema has no `seed` / `negative_prompt`, so the adapter does not
  send them; gateway-specific extras are configuration (`extraBody`,
  `queryParams`, `headers`), not code.
- **Host Jobs UI (optional service)**: the DSH jobs registry is read through the
  service seam `ctx.get('jobs')` and late-bound with `ctx.inject(['jobs'], …)`,
  so a composition that loads `@deepseek-ai/dsh-jobs` after this plugin still
  gets jobs in the UI. Each host job is kind `synthmedia` with `owner` = the
  initiating agent session id (from `exec.agent.id`) plus the creating
  `toolCall`, and carries `updateProgress`, a cancel hook and a mapped `done`
  outcome. Without a registry the plugin degrades to its private records.
- **Credential safety**: credential **references** only (env name or DSH
  credential reference), resolved per call; `Bearer`/`Basic`/`sk-`/`key=`
  shapes are redacted from every error path; signed artifact URLs are fetched
  without the API key.
- **Cancellation**: abort-responsive sleep (no poll-interval-scale latency),
  listener cleanup, `exec.signal` forwarded by the cancel tool, best-effort
  remote DELETE where the protocol documents one.

## Verification boundary (real vs mock)

- **Contract/mock tests** (all green via `pnpm test`): zgci `/v1/videos` shape,
  videogen shape, vLLM-Omni sidecar (async + sync), Ark video/image/TTS shapes,
  **MiniMax official V2 create/query/cancel/binary** shape, protocol reuse
  across two profiles (including two MiniMax-compatible gateways),
  **Aliyun Wanxiang** (dashscope-wan video + wanx image: submit/async-header/
  query/cancel/binary/error shapes plus a third-party gateway reusing the same
  adapter), **Google GenAI** (Imagen `:predict` base64, Veo LRO poll/download/
  cancel/safety-error), **OpenAI media** (images `b64_json` + auth error;
  the `/v1/videos` task cycle + DELETE cancel is covered via a custom
  openai-video-compatible profile since the Sora preset was removed),
  preset overrides, DSH credential
  resolution, ctx.jobs wiring, remote-vs-local timestamps, binary integrity,
  cancellation/timeout, offline→no-cloud.
- **Real calls**: `bza-*` relays have **never** been contacted by this project;
  their presets advertise `protocolVerified: false`. **MiniMax was never
  contacted at all** — `minimax-official` is documented-and-mocked only
  (`protocolVerified: true`, `liveVerified: false`) and `minimax-relay` stays
  blocked (`protocolVerified: false`, `blockRealSubmit: true`). **The three
  newer ecosystems (Aliyun Wanxiang, Google GenAI, OpenAI media) were never
  contacted either** — the operator has no account on any of them, so all six
  new profiles ship `protocolVerified: false` + `blockRealSubmit: true`
  (mock-only; the unverified gate refuses real submission before any network
  I/O). One minimal `zgci-h3` real task was executed under explicit
  authorization — see the record below. Offline H3 runtimes were not deployed
  here (no GPU); their protocols are covered by mock contract tests. Note that
  the OpenAI Sora videos API was **shut down by OpenAI on 2026-09-24**; the
  former `openai-video` preset profile was removed from this build and the
  `openai-video-compatible` adapter now serves third-party compatible
  gateways only.
- **Current build vs the live record**: this build adds the MiniMax official
  V2 protocol, the remote/local timestamp split, the value-matched Ark ratio
  mapping, and three new ecosystem protocols (dashscope-wan-compatible,
  google-genmedia-compatible, openai-images-compatible; the former
  `openai-video` Sora-shape preset profile was removed). The real zgci video
  was produced by an earlier authorized
  build; no remote generation (zgci, bza, MiniMax, Aliyun, Google, OpenAI or
  any relay) was executed by this build. The current tree's remote-facing paths
  are covered by **mock contract tests only**.
- No global plugin activation (`cordis.patch.yml` absent), no DSH profile
  changes, no long-running services.

## Live validation record (zgci hub, once)

| Field | Value |
|---|---|
| Endpoint | `https://hub.zgci.org` — `openai-video-compatible` (`POST /v1/videos`, `GET /v1/videos/{id}`) |
| Requested model | `minimax-h3` — the hub's response carried `model: zgcai-minimax-h3` (informational gateway naming; routing stays pinned to the requested id) |
| Prompt | `一只纸船在安静水面上缓慢前行，无人物` — 4 s, `size: "1280x720"` (this protocol has a real `size` field; the Ark resolution/ratio mapping does not apply to it) |
| Remote task id | `task_7pxiHV7kEES4kzOqjcUF4j8tuFxzdkWn` |
| Remote final status | `succeeded` with `progress: 100`. The hub returned no remote completion timestamp, so this record has **no** `remoteCompletedAt`; the local finish time below must **not** be read as a remote completion time. |
| Polling while queued | `queued` / `running` with progress **0** for most of the wait (expected: progress only moves once generation starts) |
| Local submit time | `job.json` `createdAt` = `2026-11-12T10:42:38.430Z` — **local clock**, when the job record was created and the POST issued |
| Local finish time | `job.json` `finishedAt` = `2026-11-12T11:12:14.462Z` — **local clock**, written after the final successful poll *and* the content download completed. It labels local polling/download completion, **not** the remote completion time. Records written by the current build additionally carry `downloadedAt` for that same local instant; this older run predates the split. Local elapsed ≈ 29m36s. |
| Artifact | `synthmedia-output/zgci-real/65e7c85d-1a0f-49dd-90bb-fe046d9a4e96/result.mp4` |
| Integrity | 1,426,282 bytes, `ftyp`/`moov`/`mdat` present, sha256 `76f5edfa0ecde149ac59cd1eca824e83b4556c39006813035af23d7d7e3946d0` |
| Duplicate guard | `synthmedia-output/zgci-real-runs.json` records the attempt **before** the POST; any future run also scans the output root (job records and logs, `scripts/zgci-guard.mjs`) for a remote id and then resumes query only — a missing ledger cannot cause a second create |

Only one task was created; no retry was attempted, no remote cancel was claimed,
and the credential came from the existing PhotoStory `.env` variable — never
printed, logged or committed.

### bza relays (2026-11-17, one wire-validation session)

| Backend | Outcome |
|---|---|
| `bza-seedance` | Live-validated via direct wire submit (not a plugin-side submission): task `cgt-c-20261117152106-dtbms`, doubao-seedance-2.5, 720p/16:9/5s, end-to-end 2m41s, 5,155,070 B ⇒ `protocolVerified: true`, `liveVerified: true`. Plugin-side real submission still to be re-proven after host reload. |
| `bza-seedream` | Live-validated: `doubao-seedream-5.0-pro`, HTTP 200 in 26,921 ms, 2496×1664 JPEG (295,303 B), usage `total_tokens: 16224` ⇒ `protocolVerified: true`, `liveVerified: true`. |
| `bza-seed-tts` | Not validated: full route probe on 2026-11-17 (see [probe notes](<docs/bza-seed-tts-probe-notes.md>)) — official host route exists but the gateway-scoped plan key is rejected (401, structured error; Bearer returns 400, X-Api-Key required), and the bza gateway 404s all 7 probed paths (`server: uvicorn`, route explicitly registered / absent). Plugin side needs a new streaming adapter (chunked/WebSocket, not submit→query). Triple lock kept (`protocolVerified: false`, `liveVerified: false`, `blockRealSubmit: true`). 产品决定（2026-11-17）：Seed TTS 暂不实现，保持未验证状态，待 bza 就托管与密钥归属给出答复后再评估。 |
