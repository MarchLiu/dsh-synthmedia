/**
 * Custom provider profiles: the persisted, user-authored part of the config
 * page. Storage = the plugin's OWN config field `customProfiles` (a JSON
 * string), written through the host settings/config API — the same face
 * dsh-cybernetics uses for its volatile fields — never into the
 * cordis.patch.yml registration row by hand.
 *
 * The schema here is narrow and validated on EVERY read; a corrupt payload
 * degrades to an empty list plus a diagnostic string (损坏兜底), never a
 * crash. Secrets: only environment-variable NAMES are ever stored
 * (`authEnv`); no field accepts a key value.
 * @module
 */
import { normalizeProtocol, validateBackend } from '../config.js';
import type { BackendConfig } from '../config.js';
import { SynthError } from '../errors.js';
import { PROTOCOLS } from '../presets.js';

export interface CustomProfileInput {
  readonly id: string;
  /**
   * Required for FULL entries; optional pass-through for PARTIAL overrides —
   * a partial that omits it does not pin the preset's wire protocol, so a
   * pure model toggle never freezes a protocol the preset may evolve away
   * from. Absence means "inherit the preset" in the merge.
   */
  readonly protocol?: string;
  /**
   * Required for FULL entries; optional for PARTIAL overrides — a partial
   * that omits it must NOT clobber the preset/operator baseUrl (env
   * customization) with a build-time snapshot. Only an explicit user edit
   * carries this field.
   */
  readonly baseUrl?: string;
  readonly authEnv?: string;
  /**
   * Explicit-only pass-through: the parser NEVER invents a default for
   * partial entries (a default would clobber the preset's authStyle in the
   * merge — bearer/raw/none are meaningful deployment facts). Full entries
   * keep the historical bearer/none default since they materialize alone.
   */
  readonly authStyle?: 'bearer' | 'basic' | 'raw' | 'none';
  /** Custom header that carries the credential (e.g. Ark TTS `X-Api-Key`). */
  readonly authHeader?: string;
  readonly models: readonly string[];
  readonly modalities: ReadonlyArray<'video' | 'image' | 'audio'>;
  /** Optional path overrides; per-protocol defaults apply when omitted. */
  readonly paths?: {
    readonly submit: string;
    readonly status?: string;
    readonly content?: string;
    readonly cancel?: string;
  };
  /** Ark TTS tunables (required for `audio` modality: voice id). */
  readonly tts?: {
    readonly speaker: string;
    readonly uid?: string;
    readonly format?: string;
    readonly sampleRate?: number;
    /** X-Api-Resource-Id header value, e.g. `seed-tts-2.0`. */
    readonly resourceId?: string;
  };
  readonly protocolVerified?: boolean;
  readonly liveVerified?: boolean;
  readonly online?: boolean;
  /**
   * Partial override: merge onto the built-in preset with the same id
   * instead of materializing a full profile. Used by the provider cards to
   * persist model toggles for a preset without restating its protocol
   * fields (paths / tts / authHeader / headers), so the preset's
   * protocol-specific shape is never lost or corrupted by the UI.
   */
  readonly partial?: boolean;
  /** Generic protocol knobs — the extension surface for multi-API combos. */
  readonly extraBody?: Record<string, string | number | boolean>;
  readonly queryParams?: Record<string, string>;
  readonly headers?: Record<string, string>;
  readonly timeoutMs?: number;
  readonly pollIntervalMs?: number;
  readonly defaultDurationSeconds?: number;
  readonly syncEndpoint?: string;
  readonly submitEncoding?: 'json' | 'multipart';
  readonly secondsAsString?: boolean;
  readonly cancelMethod?: 'POST' | 'DELETE';
}

export interface CustomProfilesResult {
  readonly profiles: readonly CustomProfileInput[];
  /** Present when the stored JSON was corrupt / invalid (UI shows it). */
  readonly error?: string;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const MODALITIES: ReadonlyArray<CustomProfileInput['modalities'][number]> = ['video', 'image', 'audio'];

/**
 * Parse and validate the stored customProfiles JSON. Never throws: problems
 * are reported through `error` and the valid prefix of entries is kept.
 */
export function parseCustomProfiles(raw: unknown): CustomProfilesResult {
  if (raw === undefined || raw === null || raw === '') return { profiles: [] };
  let parsed: unknown;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { profiles: [], error: 'customProfiles 不是合法 JSON，已忽略（可在配置页重新保存）' };
    }
  } else {
    parsed = raw;
  }
  if (!Array.isArray(parsed)) {
    return { profiles: [], error: 'customProfiles 必须是数组，已忽略' };
  }
  const profiles: CustomProfileInput[] = [];
  const problems: string[] = [];
  for (const [i, item] of parsed.entries()) {
    const check = validateOne(item, i);
    if (typeof check === 'string') problems.push(check);
    else profiles.push(check);
  }
  return { profiles, ...(problems.length > 0 ? { error: problems.join('；') } : {}) };
}

function validateOne(item: unknown, index: number): CustomProfileInput | string {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return `条目 ${index + 1}：不是对象`;
  const rec = item as Record<string, unknown>;
  // Guard against secret VALUES: any key that smells like a credential value
  // makes the entry invalid instead of silently storing it. Applies to the
  // top-level field names AND the free-form knob objects (extraBody /
  // queryParams / headers), which otherwise would smuggle key values under
  // generic-sounding field names.
  //
  // Coverage: the common authentication header / parameter spellings —
  // authorization, proxy-authorization, x-api-key, api-key, apikey,
  // x-auth-token, auth-token, access-token plus their case/hyphen/underscore
  // variants — alongside the generic secret/token/password/apikey heuristics.
  // The credential NAME surface is authEnv + authHeader; a literal value must
  // never persist. Authentication headers that do not follow the value shape
  // (e.g. `Proxy-Authorization`) are still refused in free-form knobs: the
  // only supported way to send credentials is the authEnv/authHeader pair,
  // where the VALUE stays in the environment. Legitimate non-secret headers
  // (User-Agent, Accept, Content-Type, X-Request-Id, …) are unaffected.
  const AUTH_KEY_VARIANTS = new Set([
    'authorization',
    'proxyauthorization',
    'xapikey',
    'apikey',
    'xauthtoken',
    'authtoken',
    'accesstoken',
  ]);
  const secretKey = (key: string): boolean => {
    if (/apikey$|apikeyvalue|secret|token|password/i.test(key)) return true;
    // Normalize header/parameter spellings: `X-Api-Key` → `xapikey`,
    // `Proxy_Authorization` → `proxyauthorization`, then exact-match the
    // authentication name catalogue. Normalization (not substring matching)
    // is deliberate: `X-Token-Expiry`/`tokenize`/`authored-by` stay usable.
    const squashed = key.toLowerCase().replace(/[-_]/g, '');
    return AUTH_KEY_VARIANTS.has(squashed);
  };
  for (const key of Object.keys(rec)) {
    if (secretKey(key)) {
      return `条目 ${index + 1}：不允许存储凭据值字段 '${key}'（只允许环境变量名 authEnv）`;
    }
  }
  const id = rec['id'];
  if (typeof id !== 'string' || !ID_RE.test(id)) return `条目 ${index + 1}：id 必须是 [a-z0-9-] 开头的短横线串`;
  // Partial detection FIRST: the connection-field requirements below differ
  // between full entries (materialize standalone ⇒ everything mandatory) and
  // partial overrides (field-level patch semantics ⇒ only explicitly present
  // fields participate in the merge).
  const partial = rec['partial'] === true;
  // Safety: a partial override merges onto a preset AFTER its verification
  // flags, so letting it set those flags would bypass the wire-verification
  // gate. Full entries keep the existing explicit-flag semantics.
  if (partial && (rec['protocolVerified'] === true || rec['liveVerified'] === true)) {
    return `条目 '${id}'：partial 覆盖不允许设置 protocolVerified/liveVerified（安全标志只能随完整条目显式给出）`;
  }
  // protocol: required for full entries, optional pass-through for partials
  // (absent ⇒ inherit the preset; never pins a build-time snapshot).
  let protocol: string | undefined;
  if (rec['protocol'] !== undefined || !partial) {
    try {
      protocol = normalizeProtocol(rec['protocol'], id);
    } catch {
      return `条目 '${id}'：protocol 必须是 ${PROTOCOLS.join(' / ')} 之一`;
    }
  }
  // baseUrl: same rule — a pure model toggle must not carry the build-time
  // URL, otherwise it would clobber the operator's backends/env customized
  // baseUrl in the server-side merge.
  const rawBase = rec['baseUrl'] ?? rec['baseURL'];
  let baseUrl: string | undefined;
  if (rawBase !== undefined) {
    if (typeof rawBase !== 'string' || !/^https?:\/\//.test(rawBase)) return `条目 '${id}'：baseUrl 必须是 http(s) URL`;
    baseUrl = rawBase.replace(/\/+$/, '');
  } else if (!partial) {
    return `条目 '${id}'：baseUrl 必须是 http(s) URL`;
  }
  const rawModels = rec['models'];
  const models = Array.isArray(rawModels) ? rawModels.filter((m): m is string => typeof m === 'string' && m.length > 0) : [];
  if (models.length === 0) return `条目 '${id}'：至少需要一个模型 id`;
  const rawModalities = rec['modalities'];
  const modalities = Array.isArray(rawModalities)
    ? rawModalities.filter((m): m is 'video' | 'image' | 'audio' => typeof m === 'string' && (MODALITIES as readonly string[]).includes(m))
    : [];
  if (modalities.length === 0) return `条目 '${id}'：modalities 至少一项（video/image/audio）`;
  const authEnv = typeof rec['authEnv'] === 'string' && rec['authEnv'] !== '' ? rec['authEnv'] : undefined;
  // authStyle: PARTIAL entries keep the "not explicitly provided" state — a
  // parser-invented default would overwrite the preset's authStyle (raw for
  // Ark TTS, bearer for the hubs) in the merge. FULL entries keep the legacy
  // bearer/none default: they materialize standalone, where the field is
  // required by validateBackend. An invalid explicit value behaves as absent
  // (the historical lenient behaviour), never as a hard failure.
  const explicitAuthStyle = typeof rec['authStyle'] === 'string' && ['bearer', 'basic', 'raw', 'none'].includes(rec['authStyle'])
    ? (rec['authStyle'] as 'bearer' | 'basic' | 'raw' | 'none')
    : undefined;
  const authStyle = partial ? explicitAuthStyle : (explicitAuthStyle ?? (authEnv ? 'bearer' : 'none'));
  if (authStyle !== undefined && authStyle !== 'none' && !authEnv) return `条目 '${id}'：authStyle '${authStyle}' 需要提供凭据环境变量名 authEnv`;
  const authHeader = typeof rec['authHeader'] === 'string' && rec['authHeader'] !== '' ? rec['authHeader'] : undefined;
  // Optional path overrides: absolute-path strings only; the secret-value
  // guard above already rejects any key that smells like a credential.
  let paths: CustomProfileInput['paths'] | undefined;
  if (rec['paths'] !== undefined) {
    const rawPaths = rec['paths'];
    if (rawPaths === null || typeof rawPaths !== 'object' || Array.isArray(rawPaths)) {
      return `条目 '${id}'：paths 必须是对象`;
    }
    const rp = rawPaths as Record<string, unknown>;
    const submit = rp['submit'];
    if (typeof submit !== 'string' || !submit.startsWith('/')) return `条目 '${id}'：paths.submit 必须是以 / 开头的路径`;
    const parsed: { submit: string; status?: string; content?: string; cancel?: string } = { submit };
    for (const key of ['status', 'content', 'cancel'] as const) {
      const v = rp[key];
      if (v === undefined) continue;
      if (typeof v !== 'string' || !v.startsWith('/')) return `条目 '${id}'：paths.${key} 必须是以 / 开头的路径`;
      parsed[key] = v;
    }
    paths = parsed;
  }
  // Optional Ark TTS tunables: names only carry no secret; `speaker` is a
  // voice id required by the Ark audio surface.
  let tts: CustomProfileInput['tts'] | undefined;
  if (rec['tts'] !== undefined) {
    const rawTts = rec['tts'];
    if (rawTts === null || typeof rawTts !== 'object' || Array.isArray(rawTts)) {
      return `条目 '${id}'：tts 必须是对象`;
    }
    const rt = rawTts as Record<string, unknown>;
    if (typeof rt['speaker'] !== 'string' || rt['speaker'] === '') return `条目 '${id}'：tts.speaker（音色 id）必填`;
    if (rt['sampleRate'] !== undefined && (typeof rt['sampleRate'] !== 'number' || !Number.isFinite(rt['sampleRate']))) {
      return `条目 '${id}'：tts.sampleRate 必须是数字`;
    }
    if (rt['format'] !== undefined && rt['format'] !== '' && !['mp3', 'pcm', 'ogg_opus', 'wav'].includes(rt['format'] as string)) {
      return `条目 '${id}'：tts.format 必须是 mp3 / pcm / ogg_opus / wav`;
    }
    tts = {
      speaker: rt['speaker'],
      ...(typeof rt['uid'] === 'string' && rt['uid'] !== '' ? { uid: rt['uid'] } : {}),
      ...(typeof rt['format'] === 'string' && rt['format'] !== '' ? { format: rt['format'] } : {}),
      ...(typeof rt['sampleRate'] === 'number' ? { sampleRate: rt['sampleRate'] } : {}),
    };
  }
  // Generic protocol knobs: an object of plain scalar values (or string→string
  // for headers). Types validated loosely but strictly enough to keep the
  // merged BackendConfig well-formed; the secret-value key guard above still
  // applies to the top-level field names.
  const scalarRecord = (v: unknown): Record<string, string | number | boolean> | string => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return '必须是对象';
    const out: Record<string, string | number | boolean> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (secretKey(k)) return `不允许存储凭据值字段 '${k}'（只允许环境变量名 authEnv）`;
      if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') {
        return `字段 '${k}' 的值必须是 string/number/boolean`;
      }
      out[k] = val;
    }
    return out;
  };
  let extraBody: CustomProfileInput['extraBody'];
  if (rec['extraBody'] !== undefined) {
    const r = scalarRecord(rec['extraBody']);
    if (typeof r === 'string') return `条目 '${id}'：extraBody ${r}`;
    extraBody = r;
  }
  let queryParams: CustomProfileInput['queryParams'];
  if (rec['queryParams'] !== undefined) {
    if (rec['queryParams'] === null || typeof rec['queryParams'] !== 'object' || Array.isArray(rec['queryParams'])) {
      return `条目 '${id}'：queryParams 必须是对象`;
    }
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(rec['queryParams'] as Record<string, unknown>)) {
      if (secretKey(k)) return `条目 '${id}'：不允许存储凭据值字段 '${k}'（只允许环境变量名 authEnv）`;
      if (typeof val !== 'string') return `条目 '${id}'：queryParams.'${k}' 的值必须是字符串`;
      out[k] = val;
    }
    queryParams = out;
  }
  let headers: CustomProfileInput['headers'];
  if (rec['headers'] !== undefined) {
    if (rec['headers'] === null || typeof rec['headers'] !== 'object' || Array.isArray(rec['headers'])) {
      return `条目 '${id}'：headers 必须是对象`;
    }
    const out: Record<string, string> = {};
    for (const [k, val] of Object.entries(rec['headers'] as Record<string, unknown>)) {
      if (secretKey(k)) return `条目 '${id}'：不允许存储凭据值字段 '${k}'（只允许环境变量名 authEnv）`;
      if (typeof val !== 'string') return `条目 '${id}'：headers.'${k}' 的值必须是字符串`;
      out[k] = val;
    }
    headers = out;
  }
  const positiveNum = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v > 0;
  let timeoutMs: number | undefined;
  if (rec['timeoutMs'] !== undefined) {
    if (!positiveNum(rec['timeoutMs'])) return `条目 '${id}'：timeoutMs 必须是正数`;
    timeoutMs = rec['timeoutMs'] as number;
  }
  let pollIntervalMs: number | undefined;
  if (rec['pollIntervalMs'] !== undefined) {
    if (!positiveNum(rec['pollIntervalMs'])) return `条目 '${id}'：pollIntervalMs 必须是正数`;
    pollIntervalMs = rec['pollIntervalMs'] as number;
  }
  let defaultDurationSeconds: number | undefined;
  if (rec['defaultDurationSeconds'] !== undefined) {
    if (!positiveNum(rec['defaultDurationSeconds'])) return `条目 '${id}'：defaultDurationSeconds 必须是正数`;
    defaultDurationSeconds = rec['defaultDurationSeconds'] as number;
  }
  let syncEndpoint: string | undefined;
  if (rec['syncEndpoint'] !== undefined) {
    if (typeof rec['syncEndpoint'] !== 'string' || !rec['syncEndpoint'].startsWith('/')) {
      return `条目 '${id}'：syncEndpoint 必须是以 / 开头的路径`;
    }
    syncEndpoint = rec['syncEndpoint'];
  }
  let submitEncoding: 'json' | 'multipart' | undefined;
  if (rec['submitEncoding'] !== undefined) {
    if (rec['submitEncoding'] !== 'json' && rec['submitEncoding'] !== 'multipart') {
      return `条目 '${id}'：submitEncoding 必须是 json / multipart`;
    }
    submitEncoding = rec['submitEncoding'];
  }
  let secondsAsString: boolean | undefined;
  if (rec['secondsAsString'] !== undefined) {
    if (typeof rec['secondsAsString'] !== 'boolean') return `条目 '${id}'：secondsAsString 必须是布尔值`;
    secondsAsString = rec['secondsAsString'];
  }
  let cancelMethod: 'POST' | 'DELETE' | undefined;
  if (rec['cancelMethod'] !== undefined) {
    if (rec['cancelMethod'] !== 'POST' && rec['cancelMethod'] !== 'DELETE') {
      return `条目 '${id}'：cancelMethod 必须是 POST / DELETE`;
    }
    cancelMethod = rec['cancelMethod'];
  }
  const profile: CustomProfileInput = {
    id,
    ...(protocol !== undefined ? { protocol } : {}),
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    models,
    modalities,
    ...(authEnv ? { authEnv } : {}),
    // authStyle only travels when meaningful: a partial without an explicit
    // value carries NOTHING (the preset's style survives the merge); a full
    // entry keeps the computed bearer/none default.
    ...(authStyle !== undefined ? { authStyle } : {}),
    ...(authHeader ? { authHeader } : {}),
    ...(paths ? { paths } : {}),
    ...(tts ? { tts } : {}),
    ...(rec['protocolVerified'] === true ? { protocolVerified: true } : {}),
    ...(rec['liveVerified'] === true ? { liveVerified: true } : {}),
    // online is field-level too: only an explicit boolean participates in a
    // merge — a pure model toggle must not resurrect `online: true` over an
    // operator-disabled preset.
    ...(typeof rec['online'] === 'boolean' ? { online: rec['online'] } : {}),
    ...(partial ? { partial: true } : {}),
    ...(extraBody ? { extraBody } : {}),
    ...(queryParams ? { queryParams } : {}),
    ...(headers ? { headers } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(pollIntervalMs !== undefined ? { pollIntervalMs } : {}),
    ...(defaultDurationSeconds !== undefined ? { defaultDurationSeconds } : {}),
    ...(syncEndpoint !== undefined ? { syncEndpoint } : {}),
    ...(submitEncoding !== undefined ? { submitEncoding } : {}),
    ...(secondsAsString !== undefined ? { secondsAsString } : {}),
    ...(cancelMethod !== undefined ? { cancelMethod } : {}),
  };
  // Full ProviderProfile validation via the existing contract (paths etc.).
  // task-protocol profiles (openai-video-compatible / videogen / minimax)
  // need paths — auto-fill the canonical shapes for those protocols when the
  // user omits them so
  // the form stays simple while validation stays strict. PARTIAL entries skip
  // this materialized check: they are merged onto the preset (which already
  // carries valid protocol fields) and the merged result is validated by the
  // normal resolveConfig pass.
  if (partial) return profile;
  try {
    validateBackend(backendOf(profile));
  } catch (err) {
    return `条目 '${id}'：${err instanceof Error ? err.message : String(err)}`;
  }
  return profile;
}

/**
 * Materialize one custom profile as a BackendConfig for validation/merge.
 * Only meaningful for FULL entries (or fully-specified partials): the
 * connection fields are required here — a sparse partial must merge onto its
 * preset instead, which mergeCustomBackends decides.
 */
export function backendOf(p: CustomProfileInput): BackendConfig {
  if (p.protocol === undefined || p.baseUrl === undefined) {
    throw new SynthError(
      'E_CONFIG',
      `backend '${p.id}': materialization requires protocol+baseUrl (sparse partial overrides merge onto their preset instead)`,
      'config',
    );
  }
  const protocolPaths: Record<string, { submit: string; status: string; content?: string; cancel?: string }> = {
    'openai-video-compatible': { submit: '/v1/videos', status: '/v1/videos/{id}', content: '/v1/videos/{id}/content', cancel: '/v1/videos/{id}' },
    'videogen-task-api': { submit: '/v1/videogen', status: '/v1/videogen/{id}', content: '/v1/videogen/{id}/content', cancel: '/v1/videogen/{id}/cancel' },
    'minimax-video-compatible': { submit: '/v2/video_generation', status: '/v2/query/video_generation/{id}', cancel: '/v2/video_generation/{id}' },
    'volcengine-ark-compatible': { submit: '/contents/generations/tasks', status: '/contents/generations/tasks/{id}', cancel: '/contents/generations/tasks/{id}' },
    'openai-chat-compatible': { submit: '/chat/completions', status: '' },
    'openai-audio-speech-compatible': { submit: '/v1/audio/speech', status: '/v1/audio/speech' },
    'openai-images-compatible': { submit: '/v1/images/generations', status: '/v1/images/generations' },
  } as unknown as Record<string, { submit: string; status: string; content?: string; cancel?: string }>;
  return {
    id: p.id,
    protocol: p.protocol as BackendConfig['protocol'],
    model: p.models[0]!,
    models: [...p.models],
    modalities: [...p.modalities],
    baseUrl: p.baseUrl,
    ...(p.authEnv ? { authEnv: p.authEnv } : {}),
    authStyle: p.authStyle ?? (p.authEnv ? 'bearer' : 'none'),
    ...(p.authHeader ? { authHeader: p.authHeader } : {}),
    online: p.online !== false,
    timeoutMs: 600_000,
    ...(p.paths ? { paths: { submit: p.paths.submit, status: p.paths.status ?? '', content: p.paths.content, cancel: p.paths.cancel } } : {}),
    ...(p.tts
      ? {
          tts: {
            speaker: p.tts.speaker,
            uid: p.tts.uid,
            format: p.tts.format as 'mp3' | 'pcm' | 'ogg_opus' | 'wav' | undefined,
            sampleRate: p.tts.sampleRate,
            resourceId: p.tts.resourceId,
          },
        }
      : {}),
    ...(protocolPaths[p.protocol] && !p.paths ? { paths: protocolPaths[p.protocol] } : {}),
    ...(p.extraBody ? { extraBody: p.extraBody } : {}),
    ...(p.queryParams ? { queryParams: p.queryParams } : {}),
    ...(p.headers ? { headers: p.headers } : {}),
    ...(p.timeoutMs !== undefined ? { timeoutMs: p.timeoutMs } : {}),
    ...(p.pollIntervalMs !== undefined ? { pollIntervalMs: p.pollIntervalMs } : {}),
    ...(p.defaultDurationSeconds !== undefined ? { defaultDurationSeconds: p.defaultDurationSeconds } : {}),
    ...(p.syncEndpoint !== undefined ? { syncEndpoint: p.syncEndpoint } : {}),
    ...(p.submitEncoding !== undefined ? { submitEncoding: p.submitEncoding } : {}),
    ...(p.secondsAsString !== undefined ? { secondsAsString: p.secondsAsString } : {}),
    ...(p.cancelMethod !== undefined ? { cancelMethod: p.cancelMethod } : {}),
    protocolVerified: p.protocolVerified === true,
    liveVerified: p.liveVerified === true,
  };
}

/**
 * The merge patch a PARTIAL entry contributes onto the preset profile with
 * the same id — FIELD-LEVEL semantics: only fields explicitly present in the
 * stored entry participate. Absent connection fields (baseUrl / protocol /
 * online / authEnv / authStyle) inherit the preset, so
 *   - a pure model toggle never clobbers the operator's backends[]/env
 *     customized baseUrl with a build-time snapshot, and
 *   - an entry without credential fields never rewrites the preset's
 *     authStyle (raw for Ark TTS / bearer for the hubs) into 'none'.
 * The preset's protocol-only fields (paths, tts, authHeader, …) are never
 * patchable through a partial at all. `model` is re-derived so the
 * default-model-in-models invariant holds after the merge.
 */
function patchOf(p: CustomProfileInput): Partial<BackendConfig> & Pick<BackendConfig, 'id'> {
  return {
    id: p.id,
    ...(p.protocol !== undefined ? { protocol: p.protocol as BackendConfig['protocol'] } : {}),
    model: p.models[0]!,
    models: [...p.models],
    modalities: [...p.modalities],
    ...(p.baseUrl !== undefined ? { baseUrl: p.baseUrl } : {}),
    ...(p.authEnv ? { authEnv: p.authEnv } : {}),
    ...(p.authStyle !== undefined ? { authStyle: p.authStyle } : {}),
    ...(p.online !== undefined ? { online: p.online } : {}),
    ...(p.extraBody ? { extraBody: p.extraBody } : {}),
    ...(p.queryParams ? { queryParams: p.queryParams } : {}),
    ...(p.headers ? { headers: p.headers } : {}),
    ...(p.timeoutMs !== undefined ? { timeoutMs: p.timeoutMs } : {}),
    ...(p.pollIntervalMs !== undefined ? { pollIntervalMs: p.pollIntervalMs } : {}),
    ...(p.defaultDurationSeconds !== undefined ? { defaultDurationSeconds: p.defaultDurationSeconds } : {}),
    ...(p.syncEndpoint !== undefined ? { syncEndpoint: p.syncEndpoint } : {}),
    ...(p.submitEncoding !== undefined ? { submitEncoding: p.submitEncoding } : {}),
    ...(p.secondsAsString !== undefined ? { secondsAsString: p.secondsAsString } : {}),
    ...(p.cancelMethod !== undefined ? { cancelMethod: p.cancelMethod } : {}),
  };
}

/**
 * Merge custom profiles into a base backends map. A FULL entry materializes a
 * BackendConfig and wins over a built-in with the same id; a PARTIAL entry
 * merges its field-level patch ONTO the existing preset so protocol-specific
 * preset fields (paths / tts / authHeader / connection fields it does not
 * mention) are preserved — the card's model toggles never corrupt a preset's
 * wire shape or the operator's deployment customizations. A partial WITHOUT
 * a matching preset can only materialize when it carries its own
 * protocol+baseUrl; a sparse orphan is skipped (it can never produce a valid
 * backend, and failing the whole config over it would be worse).
 */
export function mergeCustomBackends(
  base: Record<string, BackendConfig>,
  custom: readonly CustomProfileInput[],
): Record<string, BackendConfig> {
  const out: Record<string, BackendConfig> = { ...base };
  for (const p of custom) {
    if (p.partial === true) {
      const preset = base[p.id];
      if (preset) {
        out[p.id] = { ...preset, ...patchOf(p) } as BackendConfig;
      } else if (p.protocol !== undefined && p.baseUrl !== undefined) {
        out[p.id] = backendOf(p);
      }
      // Sparse orphan partial: skipped — nothing valid to merge onto or into.
    } else {
      out[p.id] = backendOf(p);
    }
  }
  return out;
}
