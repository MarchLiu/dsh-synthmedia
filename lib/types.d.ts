/**
 * SynthMedia shared types: generation requests, jobs, artifacts, backends.
 * @module
 */
/** Generation modality. */
export type Modality = 'video' | 'text' | 'image' | 'audio';
/** A normalized generation request handed to a backend. */
/**
 * One conditioned image (additive, optional). `dataUri` is a small inlined
 * image.
 *
 * `reference_image` (additive, workbench round) is a REFERENCE image, not a
 * first/last frame: the model uses it for subject/style guidance and the
 * output shape stays driven by prompt/size. Only models whose capability
 * preset declares `referenceImages: true` accept it; every other backend or
 * model refuses with `E_REFERENCE_IMAGES` BEFORE any network I/O — a reference
 * image is never silently dropped.
 */
export interface FrameImage {
    readonly role: 'first_frame' | 'last_frame' | 'reference_image';
    /** `data:image/jpeg;base64,…` or an https URL; never a local path on the wire. */
    readonly dataUri: string;
}
export interface GenerationRequest {
    readonly backend: string;
    readonly model: string;
    readonly modality: Modality;
    readonly prompt: string;
    readonly negativePrompt?: string;
    /** Optional first/last frame conditioning (video backends that accept images). */
    readonly images?: readonly FrameImage[];
    /**
     * Optional per-request output BASE directory (additive). Absolute paths are
     * used as-is, relative paths resolve against `process.cwd()` (the same
     * semantics as the plugin's configured `outputDir`) and a leading `~/`
     * expands to the home directory. Undefined ⇒ the configured default output
     * directory, i.e. exactly the previous behavior. Artifacts of this job land
     * in `<resolvedOutputDir>/<jobId>/`.
     */
    readonly outputDir?: string;
    /** Seconds (video) clamped by the backend to its supported range. */
    readonly durationSeconds?: number;
    /** "WxH" or "W*H"; backends map to their supported sizes. */
    readonly size?: string;
    readonly seed?: number;
    /** Extra backend-specific options; never carries credentials. */
    readonly options?: Record<string, unknown>;
}
/** Immutable artifact produced by a finished job. */
export interface Artifact {
    readonly path: string;
    readonly kind: 'video' | 'text' | 'image' | 'audio' | 'json';
    readonly bytes?: number;
    readonly mimeType?: string;
}
export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timeout';
/** Unified async job record. */
export interface JobRecord {
    readonly id: string;
    readonly backend: string;
    readonly model: string;
    readonly modality: Modality;
    readonly promptPreview: string;
    /** Additive: roles of conditioned frames, e.g. ['first_frame','last_frame']. */
    readonly frameImages?: readonly string[];
    /**
     * Resolved ABSOLUTE base output directory of this job (additive). Absent on
     * default-directory jobs (legacy + default layout stay byte-identical);
     * present only when the job was submitted with a custom `outputDir`.
     */
    readonly outputDir?: string;
    status: JobStatus;
    progress: number;
    createdAt: string;
    updatedAt: string;
    /** LOCAL clock: this job finished (after any artifact download completed). */
    finishedAt?: string;
    /**
     * REMOTE clock: when the provider says the task reached a terminal state
     * (`completed_at`, or the `updated_at` of a terminal status). Never set from
     * local time and never used in place of `finishedAt`; undefined when the
     * provider reports no timestamp.
     */
    remoteCompletedAt?: string;
    /**
     * LOCAL clock: the artifact bytes finished downloading/writing. Set only for
     * fetched (async task) artifacts, never for inline responses.
     */
    downloadedAt?: string;
    /**
     * LOCAL clock: the artifact files of this job were deleted by a cleanup
     * (`JobManager.clearArtifacts`) that KEPT the record. `artifacts` is `[]`
     * from then on; status / owner / timings stay untouched.
     */
    artifactsClearedAt?: string;
    remoteId?: string;
    artifacts: Artifact[];
    error?: SanitizedError;
    /**
     * Owning agent session id (the "task agent" attribution): the host jobs
     * registry fences access by it and the sidebar groups per session. Absent
     * on legacy records — additive field, always optional.
     */
    owner?: string;
    /**
     * Ancestor agent session ids of the owner, nearest parent first. Lets a
     * parent session's sidebar list the generation jobs of the task agents it
     * spawned (the session tree) without a separate child registry. Absent on
     * legacy records and on root agents.
     */
    ancestors?: string[];
    /** Durable creating tool invocation (callId + rootCallId of the parent). */
    toolCall?: {
        callId: string;
        rootCallId: string;
    };
}
/** Structured, secret-free error payload. */
export interface SanitizedError {
    readonly code: string;
    readonly message: string;
    readonly backend: string;
    readonly retriable: boolean;
}
/** Progress update emitted by a backend poll. */
export interface BackendPoll {
    status: 'running' | 'succeeded' | 'failed' | 'cancelled';
    progress: number;
    error?: {
        code: string;
        message: string;
    };
    /**
     * Provider-reported terminal instant (ISO), when the wire response carries
     * one. Distinct from the local download/finish time kept by the job manager.
     */
    remoteCompletedAt?: string;
}
/**
 * Architecture layers (three-way decoupling), named explicitly per contract:
 * - ProtocolAdapter = GenerationBackend: one implementation per WIRE PROTOCOL
 *   only (`volcengine-ark-compatible`, `openai-video-compatible`,
 *   `minimax-video-compatible`, plus the extra `videogen-task-api` /
 *   `openai-chat-compatible`); it never mentions any provider id.
 * - ProviderProfile = BackendConfig (config.ts): id + protocol + baseURL +
 *   apiKeyEnv / DSH credential reference + path mapping + timeouts +
 *   non-sensitive defaults + verification state.
 * - ModelCapability = ModelCapabilitySpec (presets.ts): modality, duration /
 *   size / format limits, the protocol a model speaks. No URL, no credential,
 *   no provider id.
 */
export type ProtocolAdapter = GenerationBackend;
/** Wire protocol ids. Adapters are selected by protocol, never by provider. */
export type ProtocolKind = 'volcengine-ark-compatible' | 'openai-video-compatible' | 'videogen-task-api' | 'openai-chat-compatible' | 'minimax-video-compatible' | 'dashscope-wan-compatible' | 'google-genmedia-compatible' | 'openai-images-compatible' | 'openai-audio-speech-compatible' | 'sd-cli-image' | 'sd-cli-video';
/** Capability of ONE model — limits only, no provider/connection data. */
export interface ModelCapabilitySpec {
    readonly id: string;
    readonly protocol: ProtocolKind;
    readonly modality: Modality;
    /**
     * The model accepts `role: 'reference_image'` images (additive). Only
     * declared presets may receive them; anything undeclared is refused.
     */
    readonly referenceImages?: boolean;
    /** Maximum number of reference images the model accepts. */
    readonly maxReferenceImages?: number;
    /** The model accepts an optional first-frame image (`role: 'first_frame'`). */
    readonly firstFrame?: boolean;
    /** The model accepts an optional last-frame image (`role: 'last_frame'`). */
    readonly lastFrame?: boolean;
    readonly minDurationSeconds?: number;
    readonly maxDurationSeconds?: number;
    /** Exact discrete duration values (s) when the model only allows a set. */
    readonly durations?: readonly number[];
    readonly sizes?: readonly string[];
    /** Aspect ratios the wire protocol accepts, when the protocol names them. */
    readonly ratios?: readonly string[];
    readonly formats?: readonly string[];
    readonly notes?: string;
}
/** Capabilities a backend advertises for routing/validation. */
export interface ModelCapability {
    modalities: Modality[];
    models: string[];
    online: boolean;
    /**
     * The WIRE SHAPE is confirmed (official docs and/or a verified harness).
     * This is what gates real submission.
     */
    protocolVerified: boolean;
    /**
     * A REAL call against THIS deployment has succeeded. Independent of
     * `protocolVerified`: a documented-but-never-called profile is
     * protocolVerified=true / liveVerified=false (mock-only).
     */
    liveVerified: boolean;
    realSubmitAllowed: boolean;
    protocol?: ProtocolKind;
    /** Per-model limits (see presets.ts); capability data only. */
    modelCapabilities?: Record<string, ModelCapabilitySpec>;
}
/** One generation backend. All methods must honor `signal` and settle safely. */
export interface GenerationBackend {
    readonly id: string;
    /** Modality + model ids this backend claims to serve (advertised, not probed). */
    capabilities(): ModelCapability;
    /** Submit a generation; returns a remote task id (or an immediately-completed inline result). */
    create(req: GenerationRequest, signal: AbortSignal): Promise<{
        remoteId: string;
        inline?: {
            text?: string;
            bytes?: Buffer;
            mimeType?: string;
        };
    }>;
    /** Poll one remote task. */
    poll(remoteId: string, signal: AbortSignal): Promise<BackendPoll>;
    /** Download the finished artifact bytes (video/image) — unused for inline text. */
    fetch(remoteId: string, signal: AbortSignal): Promise<{
        bytes: Buffer;
        mimeType: string;
    }>;
    /** Best-effort remote cancellation. */
    cancel?(remoteId: string, signal: AbortSignal): Promise<void>;
    /**
     * Best-effort deletion of whatever this backend left OUTSIDE the job
     * directory for one finished run (a local spool copy, its log, its state
     * file). Called by `JobManager.clearArtifacts` when a job record carries a
     * `remoteId`; a backend that keeps nothing on disk simply omits it. Must
     * fence `remoteId` itself (strict pattern + containment) and must never
     * throw for an already-purged run.
     */
    purge?(remoteId: string): Promise<void>;
}
