import type { GenerationRequest, JobRecord, GenerationBackend } from './types.js';
import type { SynthMediaConfig } from './config.js';
/**
 * Directory (under the DEFAULT output root) holding one small JSON pointer
 * per job that lives in a CUSTOM output directory: `{ id, baseDir }`. It is
 * what lets `get()` / `list()` / the artifact route find a job outside the
 * default root without scanning the filesystem. A broken pointer is skipped,
 * never fatal.
 */
export declare const JOB_INDEX_DIR = ".job-index";
/** One job as a cleanup reports it (capability-ish data only, no prompt). */
export interface CleanupJobReport {
    readonly id: string;
    readonly backend: string;
    readonly model: string;
    readonly status: string;
    /** The caller's OWN job directory (`<base>/<jobId>`, symlinks resolved). */
    readonly dir: string;
    /** Files deleted (planned, for a dry run). */
    readonly files: number;
    /** Bytes deleted (planned, for a dry run). */
    readonly bytes: number;
    /** `job.json` (and the index pointer) was / would be deleted too. */
    readonly recordsDeleted?: boolean;
}
/** One job (or one entry inside a job directory) that was NOT touched. */
export interface CleanupSkipped {
    readonly id: string;
    readonly reason: string;
}
export interface CleanupReport {
    readonly dryRun: boolean;
    readonly jobs: readonly CleanupJobReport[];
    readonly skipped: readonly CleanupSkipped[];
    readonly totalFiles: number;
    readonly totalBytes: number;
}
export interface ClearArtifactsOptions {
    /**
     * Calling session: only jobs whose owner (or ancestors) is this session.
     * Ignored (and optional) when `all: true`.
     */
    readonly session?: string;
    /**
     * Whole history: every job under the default output root and every custom
     * job reachable through a verified `.job-index` pointer, regardless of its
     * owner/session. Fences, running-job skips, dry-run and record semantics are
     * unchanged.
     */
    readonly all?: boolean;
    /** Restrict to these job ids (`scope: 'job'`); undefined ⇒ the whole session. */
    readonly ids?: readonly string[];
    /** Delete `job.json` (and the index pointer) too, not just the artifacts. */
    readonly deleteRecords?: boolean;
    /** Plan only: nothing is deleted, nothing is rewritten, no spool is purged. */
    readonly dryRun?: boolean;
}
/** Structural subset of the DSH `ctx.jobs` JobRegistry contract (@deepseek-ai/dsh-jobs). */
export interface HostJobHandle {
    readonly id: string;
    append(text: string, options?: {
        channel?: string;
    }): void;
    updateProgress(line: string): void;
}
/** Structural subset of JobHooks + JobOutcome. */
export interface HostJobHooks {
    cancel(reason?: string): void;
    done: Promise<{
        status: 'completed' | 'killed' | 'failed';
        detail?: string;
    }>;
}
/** Structural subset of JobSpec: only what this plugin supplies. */
export interface HostJobSpec {
    kind: string;
    label: string;
    /** Owning agent session id — the host fences read/kill access by it. */
    owner?: string;
    /** Creating tool invocation (durable lifecycle record in the host). */
    toolCall?: {
        callId: string;
        rootCallId: string;
    };
    run(job: HostJobHandle): HostJobHooks;
}
/** Structural subset of JobRegistry: only what this plugin calls. */
export interface HostJobRegistry {
    start(spec: HostJobSpec): string;
}
/** Identity the host needs to fence and record one owned job. */
export interface HostJobOwner {
    readonly owner?: string;
    /** Ancestor session ids of the owner (nearest parent first). */
    readonly ancestors?: readonly string[];
    readonly toolCall?: {
        callId: string;
        rootCallId: string;
    };
}
export declare class JobManager {
    private readonly backends;
    private readonly config;
    private readonly running;
    /** job id → resolved ABSOLUTE base output directory (custom dirs only). */
    private readonly jobBases;
    private hostJobs?;
    /** Per-job host face + the resolver that settles the host `done` promise. */
    private readonly hostHandles;
    private readonly hostSettlers;
    constructor(config: SynthMediaConfig, backends: Map<string, GenerationBackend>, hostJobs?: HostJobRegistry);
    /**
     * Bind (or replace) the host Jobs registry. Optional in the DSH contract:
     * the service may be loaded after this plugin (`ctx.get('jobs')` is
     * undefined until then), so apply() also binds it through `ctx.inject`.
     * Binding is idempotent; jobs started before a late binding simply have no
     * host UI face.
     */
    attachHostJobs(hostJobs?: HostJobRegistry): void;
    outputRoot(): string;
    /**
     * Resolve a per-request `outputDir` into the ABSOLUTE base directory of a
     * job. Absolute input is used as-is (normalized), a relative path resolves
     * against `process.cwd()` — exactly the semantics the configured
     * `outputDir` has always had — and a leading `~/` expands to the home
     * directory. Undefined / empty ⇒ the configured default root.
     *
     * A control character (NUL in particular) can never be part of a path and
     * is refused with `E_OUTPUT_DIR` instead of being handed to the filesystem.
     */
    resolveOutputDir(raw?: string): string;
    jobDir(id: string): string;
    /** Base directory of one job id (custom base when indexed, default otherwise). */
    jobBaseDir(id: string): Promise<string>;
    /**
     * Verified `<base>/<id>` directory of one job, or undefined when the job
     * cannot be located. A custom-base job must be reachable through the index
     * AND carry a `job.json` whose `id` matches — a tampered/stale pointer is
     * refused rather than trusted. Default-root jobs keep their legacy lookup.
     */
    resolveJobDir(id: string): Promise<string | undefined>;
    /** Directory of one record: its custom base, else the default output root. */
    private dirFor;
    private indexDir;
    private writeIndex;
    /**
     * Read one index pointer. A missing, unreadable, malformed, mismatched or
     * unverified pointer resolves to undefined (the caller then falls back to
     * the default root) — a tampered index can never redirect a read outside a
     * directory that really holds this job's `job.json` with this id.
     */
    private readIndex;
    listBackends(): Array<{
        id: string;
        protocol?: string;
        modalities: string[];
        models: string[];
        modelCapabilities?: Record<string, unknown>;
        online: boolean;
        protocolVerified: boolean;
        liveVerified: boolean;
        realSubmitAllowed: boolean;
    }>;
    /**
     * Create a job for an exact backend id. Unknown backend or unsupported
     * modality/model ⇒ immediate structured failure. No fallback exists.
     *
     * `hostOwner` carries the initiating agent session id (and tool call) so the
     * host jobs registry can fence access and record the durable owner. It is
     * optional: without it the host job stays unowned and every caller can read
     * or kill it.
     */
    start(req: GenerationRequest, hostOwner?: HostJobOwner): Promise<JobRecord>;
    private hostSettle;
    private runJob;
    private onAborted;
    private finish;
    private materializeInline;
    private materializeBytes;
    private persist;
    /** In-memory first, then on-disk (survives restarts of the plugin process). */
    get(id: string): Promise<JobRecord | undefined>;
    /**
     * Sub-task listing for the sidebar tab and /synthmedia jobs: every job
     * under the output root (in-memory running records first-class, the rest
     * read from the persisted job.json), running/queued first, then newest
     * first.
     *
     * Two filters exist:
     * - `owner` — exactly one agent session's jobs (a cybernetics task agent
     *   passes its own session id and sees exactly its own jobs);
     * - `session` — the SESSION TREE rooted at that session: jobs it owns plus
     *   jobs owned by agents it spawned (their `ancestors` contain it). This is
     *   what the parent conversation's sidebar tab asks for, so a round's task
     *   agent generation is visible from the conversation that started the
     *   round. Unowned legacy records never appear under a session filter.
     */
    list(filter?: {
        owner?: string;
        session?: string;
        limit?: number;
    }): Promise<JobRecord[]>;
    /**
     * Strict pointer reader for the cleanup path. Unlike {@link readIndex} it
     * reports WHY a pointer is unusable, because a cleanup must be able to say
     * "this pointer is broken" instead of silently falling back to the default
     * root (which could then delete the wrong directory's files).
     */
    private readPointerStrict;
    /** One job.json whose `id` matches the directory it was read from. */
    private readRecordFile;
    /**
     * Delete the artifact files of the calling session's jobs, or — with
     * `all: true` (the workbench's「全部历史（含其它会话）」scope) — of every
     * historical job this manager can enumerate.
     *
     * Scope and fencing (never negotiable):
     * - default (`all` unset): only jobs visible to `session` (owner === session,
     *   or session among the owner's `ancestors`) — another session's job is
     *   neither touched nor reported, an explicitly requested invisible id is
     *   reported as `not-found` so existence is never confirmed;
     * - `all: true`: no owner/session filter. Default-root job directories and
     *   custom directories reached through a STRICTLY verified `.job-index`
     *   pointer are all candidates; a broken/tampered pointer is reported as
     *   skipped and never fails the cleanup;
     * - a job directory is ALWAYS exactly `<base>/<jobId>` where `base` is the
     *   default output root or the `outputDir` the job record itself names; a
     *   pointer that disagrees with the record, a symlinked job directory, or a
     *   realpath outside the real base is refused (`fence-refused`). The BASE
     *   directory itself is never deleted;
     * - inside the job directory only REGULAR files that sit directly in it are
     *   deleted (`lstat().isFile()`): a symlink or a subdirectory is reported as
     *   skipped and never followed;
     * - running / queued jobs are skipped (`running`);
     * - `dryRun` writes nothing at all (no unlink, no job.json rewrite, no
     *   backend spool purge) and only returns the plan.
     *
     * Default (`deleteRecords: false`): every file except `job.json` is deleted
     * and `job.json` is rewritten with `artifacts: []`, `artifactsClearedAt` and
     * a fresh `updatedAt` — status / owner / timings stay untouched.
     * `deleteRecords: true`: `job.json` goes too, an emptied job directory is
     * `rmdir`ed and its `.job-index` pointer is removed.
     *
     * A backend that keeps a spool copy outside the job directory is asked to
     * drop it through the optional `GenerationBackend.purge(remoteId)`; that
     * call is best-effort (a failure is reported as `spool-purge-failed` and
     * never fails the cleanup).
     */
    clearArtifacts(options: ClearArtifactsOptions): Promise<CleanupReport>;
    wait(id: string, signal?: AbortSignal): Promise<JobRecord>;
    /**
     * Cancel one job. `signal` (e.g. the calling tool's exec.signal) bounds only
     * how long THIS call waits for the job to settle — the cancellation itself
     * proceeds in the background if the caller goes away. Remote cancellation is
     * best-effort and honors the signal.
     */
    cancel(id: string, signal?: AbortSignal): Promise<JobRecord>;
    dispose(): void;
}
