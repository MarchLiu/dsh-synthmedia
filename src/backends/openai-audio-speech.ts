/**
 * `openai-audio-speech-compatible` protocol adapter — the OpenAI Audio
 * Speech surface (`POST {base}/v1/audio/speech`, synchronous raw audio bytes).
 * No provider branch: any gateway speaking the same shape is a profile.
 *
 * Shape (CosyVoice gateway docs, 2026-12-16):
 * - POST {base}/v1/audio/speech, `Authorization: Bearer <key>`,
 *   body `{model, input, voice?, instructions?, response_format?, speed?}`
 * - 200 → raw audio bytes (CosyVoice always returns wav 24 kHz mono)
 * - errors come as `{error:{message, code, type}}` with a real HTTP status
 *   (e.g. an unknown voice is a 400).
 *
 * Synchronous: the whole audio is available at create() time (inline bytes),
 * so no task polling exists. Guard: real submission requires the PROFILE to be
 * `protocolVerified: true` and not `blockRealSubmit`.
 * @module
 */
import type { GenerationBackend } from '../types.js';
import type { BackendConfig } from '../config.js';
import { SynthError, sanitizeText } from '../errors.js';
import {
  authHeaders,
  envCredentialResolver,
  httpRequestBytes,
  type CredentialResolver,
} from '../http.js';
import { modelCapabilitiesFor, PROTOCOL_OPENAI_AUDIO_SPEECH } from '../presets.js';

const FORMAT_MIME: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  pcm: 'audio/pcm',
  opus: 'audio/ogg',
  ogg_opus: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
};

/** Sniff the common audio container magic bytes. */
function sniffAudio(bytes: Buffer): string | undefined {
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WAVE') {
    return 'audio/wav';
  }
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'fLaC') return 'audio/flac';
  if (bytes.length >= 3 && bytes.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) return 'audio/mpeg';
  return undefined;
}

function speechFailure(status: number, body: string, backendId: string): SynthError {
  let message = body.slice(0, 300);
  let inner = '';
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; code?: string; type?: string } };
    if (parsed.error?.message) message = parsed.error.message;
    if (parsed.error?.code) inner = `, code ${parsed.error.code}`;
    else if (parsed.error?.type) inner = `, type ${parsed.error.type}`;
  } catch {
    // keep snippet
  }
  const code =
    status === 401 || status === 403
      ? 'E_AUTH'
      : status === 429
        ? 'E_RATE_LIMIT'
        : status === 400 || status === 404 || status === 422
          ? 'E_REQUEST'
          : 'E_REMOTE';
  return new SynthError(
    code,
    `audio/speech request failed (http ${status}${inner}): ${sanitizeText(message)}`,
    backendId,
    status >= 500 || status === 429,
  );
}

export function createOpenAIAudioSpeechBackend(
  cfg: BackendConfig,
  resolve: CredentialResolver = envCredentialResolver,
): GenerationBackend {
  const models = cfg.models && cfg.models.length > 0 ? [...cfg.models] : [cfg.model];
  const paths = cfg.paths!;
  const extra = cfg.extraBody ?? {};
  const realSubmitAllowed = cfg.protocolVerified === true && cfg.blockRealSubmit !== true;

  return {
    id: cfg.id,
    capabilities() {
      return {
        modalities: [...cfg.modalities],
        models,
        online: cfg.online,
        protocolVerified: cfg.protocolVerified === true,
        liveVerified: cfg.liveVerified === true,
        realSubmitAllowed,
        protocol: PROTOCOL_OPENAI_AUDIO_SPEECH,
        modelCapabilities: modelCapabilitiesFor(PROTOCOL_OPENAI_AUDIO_SPEECH, cfg.modalities, models),
      };
    },
    async create(req, signal) {
      if (!cfg.modalities.includes(req.modality)) {
        throw new SynthError('E_MODALITY', `backend '${cfg.id}' does not serve modality '${req.modality}'`, cfg.id);
      }
      if (!realSubmitAllowed) {
        throw new SynthError(
          'E_PROTOCOL_UNVERIFIED',
          `backend '${cfg.id}': openai-audio-speech-compatible is not verified for this deployment (protocolVerified=false / blockRealSubmit); real submission is disabled — mock/contract tests only`,
          cfg.id,
        );
      }
      if (req.prompt.trim().length === 0) {
        throw new SynthError('E_REQUEST', `backend '${cfg.id}': the audio/speech API requires non-empty input text`, cfg.id);
      }

      // Static knobs first; model/input are always fixed per request.
      const payload: Record<string, unknown> = {
        ...extra,
        model: req.model,
        input: req.prompt,
      };
      if (cfg.tts?.speaker) payload['voice'] = cfg.tts.speaker;
      if (cfg.tts?.format) payload['response_format'] = cfg.tts.format;

      const headers = { 'Content-Type': 'application/json', ...(await authHeaders(cfg, resolve)) };
      const res = await httpRequestBytes(cfg.id, `${cfg.baseUrl}${paths.submit}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal,
        timeoutMs: Math.min(cfg.timeoutMs, 300_000),
      });
      if (res.status !== 200) {
        throw speechFailure(res.status, res.bytes.toString('utf8'), cfg.id);
      }
      if (res.bytes.length === 0) {
        throw new SynthError('E_PROTOCOL', 'audio/speech response was empty (0 bytes)', cfg.id);
      }
      const rawType = (res.contentType ?? '').split(';')[0]!.trim().toLowerCase();
      if (rawType === 'application/json' || rawType === 'text/plain') {
        // A gateway that answers 200 with an error envelope is still a failure.
        throw new SynthError(
          'E_PROTOCOL',
          `audio/speech returned ${rawType} instead of audio: ${sanitizeText(res.bytes.toString('utf8').slice(0, 200))}`,
          cfg.id,
        );
      }
      const format = String(cfg.tts?.format ?? extra['response_format'] ?? 'wav');
      const mimeType = rawType.startsWith('audio/')
        ? rawType
        : (sniffAudio(res.bytes) ?? FORMAT_MIME[format] ?? 'audio/wav');
      return { remoteId: 'inline', inline: { bytes: res.bytes, mimeType } };
    },
    async poll() {
      // Synchronous surface: the job never enters the polling phase.
      return { status: 'succeeded', progress: 100 };
    },
    async fetch() {
      throw new SynthError(
        'E_PROTOCOL',
        `backend '${cfg.id}': the audio/speech API is synchronous — artifacts are returned inline by create()`,
        cfg.id,
      );
    },
  };
}
