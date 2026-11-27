import type { BackendConfig } from '../config.js';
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
/**
 * Parse and validate the stored customProfiles JSON. Never throws: problems
 * are reported through `error` and the valid prefix of entries is kept.
 */
export declare function parseCustomProfiles(raw: unknown): CustomProfilesResult;
/**
 * Materialize one custom profile as a BackendConfig for validation/merge.
 * Only meaningful for FULL entries (or fully-specified partials): the
 * connection fields are required here — a sparse partial must merge onto its
 * preset instead, which mergeCustomBackends decides.
 */
export declare function backendOf(p: CustomProfileInput): BackendConfig;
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
export declare function mergeCustomBackends(base: Record<string, BackendConfig>, custom: readonly CustomProfileInput[]): Record<string, BackendConfig>;
