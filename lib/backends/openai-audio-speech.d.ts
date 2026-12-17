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
import { type CredentialResolver } from '../http.js';
export declare function createOpenAIAudioSpeechBackend(cfg: BackendConfig, resolve?: CredentialResolver): GenerationBackend;
