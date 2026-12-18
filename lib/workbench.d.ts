/**
 * Token-gated workbench endpoints — the GUI submit path that needs no agent
 * round-trip.
 *
 * Why this exists: `synthmedia_generate` is an AGENT tool; a user who only
 * wants "pick a model, type a prompt, press generate" had to ask the model to
 * call it. These two routes give the「工作台」conversation tab a direct,
 * token-gated face over the SAME JobManager:
 *
 * - `GET  /synthmedia/api/workbench` — the image/video inventory the form needs
 *   (backends, per-model capabilities, online/verified/submit flags, priority
 *   and ecosystem enrichment, defaults, server-side limits). Capability data
 *   only: no base URL, no credential NAME, and never a credential VALUE.
 * - `POST /synthmedia/api/generate`  — a strictly validated JSON submit that
 *   starts a job owned by the calling session (`JobManager.start(req, { owner:
 *   session })`), so the job shows up in that session's JobsPanel and in
 *   `/synthmedia jobs` exactly like a tool-started job.
 * - `POST /synthmedia/api/cleanup`   — 「清理产物」: plan (`dryRun`) or delete the
 *   artifact files of the CALLING session's jobs — or, with the explicit
 *   `scope: 'all'`（「全部历史（含其它会话）」）, every historical job the
 *   manager can enumerate (`JobManager.clearArtifacts`). `confirm: true` is
 *   required for a real deletion. Each request appends one sanitized line to
 *   the repo-root `cleanup-debug.log`.
 *
 * Security level is the jobs route's: the per-activation random token the host
 * injects into the served page (`__SYNTHMEDIA_JOBS_TOKEN__`), compared with
 * `timingSafeEqual` through the shared `tokenMatches` helper. Every failure
 * answer is a sanitized structured JSON error — no key material, no paths.
 *
 * Frames: `firstFrame` / `lastFrame` accept an INLINE data URI only
 * (`data:image/jpeg|png|webp;base64,…`). A filesystem path is not a valid input
 * here — the workbench never reads the server's disk on a user's behalf.
 * @module
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { GenerationRequest } from './types.js';
/** Modalities the workbench serves (audio/text stay agent-tool only). */
export declare const WORKBENCH_MODALITIES: readonly ["image", "video"];
export type WorkbenchModality = (typeof WORKBENCH_MODALITIES)[number];
/** Server-side validation limits, echoed to the client so the form can mirror them. */
export declare const MAX_PROMPT_CHARS = 8000;
export declare const MAX_NEGATIVE_PROMPT_CHARS = 4000;
export declare const MAX_BODY_BYTES: number;
export declare const MAX_FRAME_DATA_URI_CHARS = 700000;
/** One reference image, as an inline data URI (≈2.5 MiB of base64 text). */
export declare const MAX_REFERENCE_IMAGE_DATA_URI_CHARS = 2621440;
/** Upper bound of the per-image data URI any role accepts. */
export declare const MAX_IMAGE_DATA_URI_CHARS = 2621440;
export declare const MAX_REFERENCE_IMAGES = 4;
/** first/last frame + reference images in ONE request. */
export declare const MAX_TOTAL_IMAGES: number;
export declare const MAX_OUTPUT_DIR_CHARS = 1024;
export declare const MAX_DURATION_SECONDS = 600;
export declare const MAX_SEED = 2147483647;
/**
 * Body cap of `POST /synthmedia/api/cleanup`. A cleanup request carries a
 * handful of flags and one job id — anything bigger is refused before it is
 * buffered.
 */
export declare const MAX_CLEANUP_BODY_BYTES: number;
/**
 * Cleanup request debug log (repo root `cleanup-debug.log`), mirroring the
 * jobs endpoint's trace file. The absolute path is derived from this module's
 * location (lib/ → repo root), never hard-coded to a user home directory.
 *
 * Only routing facts are ever written: time, session, scope, jobId, the three
 * flags, result counts/sizes, skipped id:reason pairs and the error code.
 * Prompt text, artifact contents and credential material are never logged, and
 * a logging failure must never affect the response.
 */
export declare function cleanupDebugLogPath(): string;
/** One backend as `JobManager.listBackends()` reports it, plus apply() enrichment. */
export interface WorkbenchBackendInput {
    readonly id: string;
    readonly protocol?: string;
    readonly modalities: readonly string[];
    readonly models: readonly string[];
    /** Raw capability map from `JobManager.listBackends()`; read defensively. */
    readonly modelCapabilities?: Readonly<Record<string, unknown>>;
    readonly online: boolean;
    readonly protocolVerified: boolean;
    readonly liveVerified: boolean;
    readonly realSubmitAllowed: boolean;
    readonly priority?: number;
    readonly effectiveDefault?: boolean;
    readonly ecosystem?: string;
    readonly supported?: boolean;
    readonly ecosystemReason?: string;
}
/** One usable model of the workbench (capability data only). */
export interface WorkbenchModel {
    readonly id: string;
    readonly modality: WorkbenchModality;
    /** The model accepts reference images (role `reference_image`). */
    readonly supportsReferenceImages?: boolean;
    readonly maxReferenceImages?: number;
    /** The model accepts an optional first-frame / last-frame image. */
    readonly supportsFirstFrame?: boolean;
    readonly supportsLastFrame?: boolean;
    readonly sizes?: readonly string[];
    readonly ratios?: readonly string[];
    readonly durations?: readonly number[];
    readonly minDurationSeconds?: number;
    readonly maxDurationSeconds?: number;
    readonly formats?: readonly string[];
    readonly notes?: string;
}
export interface WorkbenchBackend {
    readonly id: string;
    readonly protocol?: string;
    readonly modalities: readonly WorkbenchModality[];
    readonly models: readonly WorkbenchModel[];
    readonly online: boolean;
    readonly protocolVerified: boolean;
    readonly liveVerified: boolean;
    readonly realSubmitAllowed: boolean;
    readonly priority?: number;
    readonly effectiveDefault?: boolean;
    readonly ecosystem?: string;
    readonly supported?: boolean;
    readonly ecosystemReason?: string;
}
export interface WorkbenchPayload {
    readonly modalities: readonly WorkbenchModality[];
    readonly backends: readonly WorkbenchBackend[];
    readonly defaults: Readonly<Record<string, {
        backend: string;
        model: string;
    }>>;
    /** Absolute default output directory (the plugin's configured outputDir). */
    readonly defaultOutputDir?: string;
    readonly limits: {
        readonly maxPromptChars: number;
        readonly maxNegativePromptChars: number;
        readonly maxBodyBytes: number;
        readonly maxFrameDataUriChars: number;
        readonly maxImageDataUriChars: number;
        readonly maxReferenceImageDataUriChars: number;
        readonly maxReferenceImages: number;
        readonly maxTotalImages: number;
        readonly maxOutputDirChars: number;
        readonly maxDurationSeconds: number;
        readonly maxSeed: number;
    };
    readonly artifactBase?: string;
}
/**
 * Shape the workbench inventory from a backend list. Backends that serve no
 * image/video model are dropped entirely; a model whose capability spec names a
 * non-workbench modality is dropped too. Nothing but capability data leaves
 * this function: no base URL, no credential name, no credential value.
 */
export declare function buildWorkbenchPayload(backends: readonly WorkbenchBackendInput[], options?: {
    defaults?: Readonly<Record<string, string>>;
    artifactBase?: string;
    defaultOutputDir?: string;
}): WorkbenchPayload;
export interface WorkbenchRouteDeps {
    /** Per-activation random token; never logged. */
    readonly token: string;
    /** Live backend inventory (JobManager.listBackends + priority/ecosystem enrichment). */
    readonly backends: () => readonly WorkbenchBackendInput[] | Promise<readonly WorkbenchBackendInput[]>;
    /** modality → configured default backend id (providerOrder routing). */
    readonly defaults?: () => Readonly<Record<string, string>> | undefined;
    /** Artifact route base for in-panel previews. */
    readonly artifactBase?: () => string | undefined;
    /** Absolute default output directory (JobManager.outputRoot()). */
    readonly defaultOutputDir?: () => string | undefined;
    readonly onUnauthorized?: (res: ServerResponse) => void;
}
/**
 * The `GET /synthmedia/api/workbench` route: the image/video inventory the
 * workbench form renders from.
 */
export declare function createWorkbenchRoute(deps: WorkbenchRouteDeps): {
    kind: 'exact';
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
};
export type GenerateParseResult = {
    readonly ok: true;
    readonly request: GenerationRequest;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
/**
 * Validate one decoded generate body. Every rejection is a structured code the
 * form can render; nothing here touches the network or the JobManager.
 */
export declare function parseGenerateRequest(body: unknown): GenerateParseResult;
/** Minimal job face the submit answer needs (a JobRecord satisfies it). */
export interface StartedJob {
    readonly id: string;
    readonly backend: string;
    readonly model: string;
    readonly modality: string;
    readonly status: string;
    readonly progress: number;
    readonly createdAt?: string;
    readonly owner?: string;
    readonly promptPreview?: string;
    /** Resolved absolute base output directory when the job uses a custom one. */
    readonly outputDir?: string;
}
export interface GenerateRouteDeps {
    /** Per-activation random token; never logged. */
    readonly token: string;
    /** Starts the job owned by `session` (JobManager.start(req, { owner: session })). */
    readonly start: (request: GenerationRequest, session: string) => Promise<StartedJob>;
    /**
     * Optional model-capability probe: false ⇒ the selected model cannot take
     * reference images, and the submit is refused with E_REFERENCE_IMAGES
     * BEFORE any directory is created. Unknown (undefined) defers to the
     * backend adapter, which refuses undeclared models itself.
     */
    readonly referenceSupport?: (backend: string, model: string) => boolean | undefined;
    readonly onUnauthorized?: (res: ServerResponse) => void;
}
/**
 * The `POST /synthmedia/api/generate` route: validate → start a job owned by
 * the calling session → answer `{ job }`. Never returns credential material.
 */
export declare function createGenerateRoute(deps: GenerateRouteDeps): {
    kind: 'exact';
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
};
/** What a cleanup request asks for, after validation. */
export interface CleanupRequest {
    readonly scope: 'job' | 'session' | 'all';
    /** Required (strict UUID) when `scope === 'job'`. */
    readonly jobId?: string;
    readonly deleteRecords: boolean;
    readonly dryRun: boolean;
    readonly confirm: boolean;
}
export type CleanupParseResult = {
    readonly ok: true;
    readonly request: CleanupRequest;
} | {
    readonly ok: false;
    readonly code: string;
    readonly message: string;
};
/**
 * Validate one decoded cleanup body. Nothing here touches the filesystem:
 * scope is whitelisted, `scope: 'job'` demands a strict UUID, and the three
 * flags must be booleans when present.
 */
export declare function parseCleanupRequest(body: unknown): CleanupParseResult;
/** Answer shape of `JobManager.clearArtifacts` (structurally compatible). */
export interface CleanupAnswer {
    readonly dryRun: boolean;
    readonly jobs: readonly {
        readonly id: string;
        readonly backend: string;
        readonly model: string;
        readonly status: string;
        readonly dir: string;
        readonly files: number;
        readonly bytes: number;
        readonly recordsDeleted?: boolean;
    }[];
    readonly skipped: readonly {
        readonly id: string;
        readonly reason: string;
    }[];
    readonly totalFiles: number;
    readonly totalBytes: number;
}
export interface CleanupRouteDeps {
    /** Per-activation random token; never logged. */
    readonly token: string;
    /** Runs the cleanup for the calling session (JobManager.clearArtifacts). */
    readonly clear: (request: CleanupRequest, session: string) => Promise<CleanupAnswer>;
    readonly onUnauthorized?: (res: ServerResponse) => void;
}
/**
 * The `POST /synthmedia/api/cleanup` route: validate → plan (`dryRun`) or
 * delete → answer the plan/result. A real deletion demands `confirm: true`
 * (400 `E_CONFIRM` otherwise); a dry run never writes anything. With
 * `scope: 'session'` / `'job'` the answer only describes the CALLING
 * session's own jobs — another session's job is neither touched nor named.
 * The explicit `scope: 'all'`（「全部历史（含其它会话）」）covers every job under
 * the default output root and every verified custom job, regardless of owner;
 * each request is traced to `cleanup-debug.log` (counts, skipped reasons,
 * error code — never prompts, artifact contents or credentials).
 */
export declare function createCleanupRoute(deps: CleanupRouteDeps): {
    kind: 'exact';
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
};
