/**
 * Unified async job manager: persistent job records, artifacts on disk,
 * progress, cooperative cancellation, timeouts, sanitized structured errors.
 *
 * Host integration: when the DSH host provides `ctx.jobs` (JobRegistry), every
 * job is ALSO registered there via `start({kind:'synthmedia', ...})` so it
 * appears in the host Jobs UI with progress (`updateProgress`) and a proper
 * terminal outcome (`done`). The private JobManager remains the source of
 * truth for records/artifacts; the host registry is the UI face.
 *
 * Routing invariant: each job is pinned to exactly one backend. There is no
 * fallback path in this file — if the pinned (e.g. offline) backend fails, the
 * job fails; nothing is silently forwarded to an online provider.
 * @module
 */
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { Artifact, GenerationRequest, JobRecord, GenerationBackend, JobStatus, FrameImage } from './types.js';
import type { SynthMediaConfig } from './config.js';
import { SynthError, sanitizeUnknown, sanitizeText } from './errors.js';

/**
 * Directory (under the DEFAULT output root) holding one small JSON pointer
 * per job that lives in a CUSTOM output directory: `{ id, baseDir }`. It is
 * what lets `get()` / `list()` / the artifact route find a job outside the
 * default root without scanning the filesystem. A broken pointer is skipped,
 * never fatal.
 */
export const JOB_INDEX_DIR = '.job-index';

/** Ids are plugin-generated UUIDs; anything else never reaches the filesystem. */
const SAFE_JOB_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * STRICT job-id shape used by the cleanup path: a job id is always a
 * `randomUUID()` value, so a cleanup never even looks at a directory or an
 * index pointer whose name is not one.
 */
const CLEANUP_JOB_ID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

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

interface JobIndexEntry {
  readonly id: string;
  readonly baseDir: string;
}

/** Structural subset of the DSH `ctx.jobs` JobRegistry contract (@deepseek-ai/dsh-jobs). */
export interface HostJobHandle {
  readonly id: string;
  append(text: string, options?: { channel?: string }): void;
  updateProgress(line: string): void;
}

/** Structural subset of JobHooks + JobOutcome. */
export interface HostJobHooks {
  cancel(reason?: string): void;
  done: Promise<{ status: 'completed' | 'killed' | 'failed'; detail?: string }>;
}

/** Structural subset of JobSpec: only what this plugin supplies. */
export interface HostJobSpec {
  kind: string;
  label: string;
  /** Owning agent session id — the host fences read/kill access by it. */
  owner?: string;
  /** Creating tool invocation (durable lifecycle record in the host). */
  toolCall?: { callId: string; rootCallId: string };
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
  readonly toolCall?: { callId: string; rootCallId: string };
}

interface RunningJob {
  record: JobRecord;
  controller: AbortController;
  promise: Promise<void>;
}

export class JobManager {
  private readonly backends: Map<string, GenerationBackend>;
  private readonly config: SynthMediaConfig;
  private readonly running = new Map<string, RunningJob>();
  /** job id → resolved ABSOLUTE base output directory (custom dirs only). */
  private readonly jobBases = new Map<string, string>();
  private hostJobs?: HostJobRegistry;
  /** Per-job host face + the resolver that settles the host `done` promise. */
  private readonly hostHandles = new Map<string, HostJobHandle>();
  private readonly hostSettlers = new Map<string, (outcome: { status: 'completed' | 'killed' | 'failed'; detail?: string }) => void>();

  constructor(config: SynthMediaConfig, backends: Map<string, GenerationBackend>, hostJobs?: HostJobRegistry) {
    this.config = config;
    this.backends = backends;
    this.attachHostJobs(hostJobs);
  }

  /**
   * Bind (or replace) the host Jobs registry. Optional in the DSH contract:
   * the service may be loaded after this plugin (`ctx.get('jobs')` is
   * undefined until then), so apply() also binds it through `ctx.inject`.
   * Binding is idempotent; jobs started before a late binding simply have no
   * host UI face.
   */
  attachHostJobs(hostJobs?: HostJobRegistry): void {
    this.hostJobs = hostJobs && typeof hostJobs.start === 'function' ? hostJobs : undefined;
  }

  outputRoot(): string {
    return resolve(this.config.outputDir);
  }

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
  resolveOutputDir(raw?: string): string {
    if (typeof raw !== 'string' || raw.trim() === '') return this.outputRoot();
    const trimmed = raw.trim();
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
      throw new SynthError('E_OUTPUT_DIR', 'outputDir must not contain control characters', 'router');
    }
    if (trimmed === '~') return resolve(homedir());
    if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
      return resolve(homedir(), trimmed.slice(2));
    }
    return isAbsolute(trimmed) ? resolve(trimmed) : resolve(process.cwd(), trimmed);
  }

  jobDir(id: string): string {
    // id is plugin-generated (uuid) — never caller-supplied path input.
    return join(this.outputRoot(), id);
  }

  /** Base directory of one job id (custom base when indexed, default otherwise). */
  async jobBaseDir(id: string): Promise<string> {
    const running = this.running.get(id);
    if (running) return this.jobBases.get(id) ?? this.outputRoot();
    const indexed = await this.readIndex(id);
    return indexed ?? this.outputRoot();
  }

  /**
   * Verified `<base>/<id>` directory of one job, or undefined when the job
   * cannot be located. A custom-base job must be reachable through the index
   * AND carry a `job.json` whose `id` matches — a tampered/stale pointer is
   * refused rather than trusted. Default-root jobs keep their legacy lookup.
   */
  async resolveJobDir(id: string): Promise<string | undefined> {
    if (!SAFE_JOB_ID_RE.test(id)) return undefined;
    const running = this.running.get(id);
    if (running) {
      const base = this.jobBases.get(id) ?? this.outputRoot();
      return join(base, id);
    }
    const indexed = await this.readIndex(id);
    if (indexed !== undefined) return join(indexed, id);
    // Default-root jobs keep their legacy lookup: the directory itself is the
    // proof (the fence in task-agent.ts still validates the file).
    const dir = join(this.outputRoot(), id);
    try {
      const st = await stat(dir);
      if (!st.isDirectory()) return undefined;
      return dir;
    } catch {
      return undefined;
    }
  }

  /** Directory of one record: its custom base, else the default output root. */
  private dirFor(record: JobRecord): string {
    const live = this.jobBases.get(record.id);
    if (live !== undefined) return join(live, record.id);
    if (typeof record.outputDir === 'string' && record.outputDir !== '') {
      return join(resolve(record.outputDir), record.id);
    }
    return this.jobDir(record.id);
  }

  private indexDir(): string {
    return join(this.outputRoot(), JOB_INDEX_DIR);
  }

  private async writeIndex(entry: JobIndexEntry): Promise<void> {
    try {
      await mkdir(this.indexDir(), { recursive: true });
      await writeFile(join(this.indexDir(), `${entry.id}.json`), JSON.stringify(entry), 'utf8');
    } catch {
      // Index is a lookup aid, not the source of truth: a job that cannot be
      // indexed is still persisted and listed by the in-memory map.
    }
  }

  /**
   * Read one index pointer. A missing, unreadable, malformed, mismatched or
   * unverified pointer resolves to undefined (the caller then falls back to
   * the default root) — a tampered index can never redirect a read outside a
   * directory that really holds this job's `job.json` with this id.
   */
  private async readIndex(id: string): Promise<string | undefined> {
    if (!SAFE_JOB_ID_RE.test(id)) return undefined;
    try {
      const raw = await readFile(join(this.indexDir(), `${id}.json`), 'utf8');
      const parsed = JSON.parse(raw) as Partial<JobIndexEntry> | null;
      if (!parsed || typeof parsed !== 'object') return undefined;
      if (parsed.id !== id) return undefined;
      const baseDir = parsed.baseDir;
      if (typeof baseDir !== 'string' || baseDir === '' || !isAbsolute(baseDir)) return undefined;
      if (/[\u0000-\u001f\u007f]/.test(baseDir)) return undefined;
      const base = resolve(baseDir);
      const recordRaw = await readFile(join(base, id, 'job.json'), 'utf8');
      const record = JSON.parse(recordRaw) as Partial<JobRecord> | null;
      if (!record || typeof record !== 'object' || record.id !== id) return undefined;
      return base;
    } catch {
      return undefined;
    }
  }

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
  }> {
    return [...this.backends.values()].map((b) => {
      const caps = b.capabilities();
      return {
        id: b.id,
        protocol: caps.protocol,
        modalities: caps.modalities,
        models: caps.models,
        modelCapabilities: caps.modelCapabilities,
        online: caps.online,
        protocolVerified: caps.protocolVerified,
        liveVerified: caps.liveVerified,
        realSubmitAllowed: caps.realSubmitAllowed,
      };
    });
  }

  /**
   * Create a job for an exact backend id. Unknown backend or unsupported
   * modality/model ⇒ immediate structured failure. No fallback exists.
   *
   * `hostOwner` carries the initiating agent session id (and tool call) so the
   * host jobs registry can fence access and record the durable owner. It is
   * optional: without it the host job stays unowned and every caller can read
   * or kill it.
   */
  async start(req: GenerationRequest, hostOwner?: HostJobOwner): Promise<JobRecord> {
    const backend = this.backends.get(req.backend);
    if (!backend) {
      throw new SynthError(
        'E_NO_BACKEND',
        `unknown backend '${sanitizeText(req.backend)}'; use synthmedia_capabilities to list configured backends`,
        'router',
      );
    }
    const caps = backend.capabilities();
    if (!caps.modalities.includes(req.modality)) {
      throw new SynthError('E_MODALITY', `backend '${req.backend}' does not serve '${req.modality}'`, req.backend);
    }
    if (!caps.models.includes(req.model)) {
      // Unknown model ⇒ explicit error. No silent remap to another model.
      throw new SynthError('E_MODEL', `backend '${req.backend}' serves models [${caps.models.join(', ')}], not '${sanitizeText(req.model)}'`, req.backend);
    }
    // Reference images (additive): the MODEL capability is the authority.
    // An undeclared model is refused here — before a directory is created and
    // before any network I/O — so a reference image can never be dropped.
    const referenceImages = (req.images ?? []).filter(
      (img): img is FrameImage => img !== null && typeof img === 'object' && img.role === 'reference_image',
    );
    if (referenceImages.length > 0) {
      const spec = (caps.modelCapabilities ?? {})[req.model] as
        | { referenceImages?: unknown; maxReferenceImages?: unknown }
        | undefined;
      if (!spec || spec.referenceImages !== true) {
        throw new SynthError(
          'E_REFERENCE_IMAGES',
          `backend '${req.backend}': model '${sanitizeText(req.model)}' does not declare reference-image support; reference images are never silently dropped`,
          req.backend,
        );
      }
      const max = spec.maxReferenceImages;
      if (typeof max === 'number' && Number.isFinite(max) && referenceImages.length > max) {
        throw new SynthError(
          'E_REFERENCE_IMAGES',
          `backend '${req.backend}': model '${sanitizeText(req.model)}' accepts at most ${max} reference image(s), got ${referenceImages.length}`,
          req.backend,
        );
      }
    }

    // Per-job output base: the configured root unless the request names one.
    const base = this.resolveOutputDir(req.outputDir);
    const customBase = base !== this.outputRoot();

    const id = randomUUID();
    const now = new Date().toISOString();
    const record: JobRecord = {
      id,
      backend: req.backend,
      model: req.model,
      modality: req.modality,
      promptPreview: req.prompt.slice(0, 120),
      ...(Array.isArray(req.images) && req.images.length > 0 ? { frameImages: req.images.map((img) => img.role) } : {}),
      status: 'running',
      progress: 0,
      createdAt: now,
      updatedAt: now,
      artifacts: [],
      // Sub-task attribution (additive): persisted so the owner survives a
      // restart and the sidebar can group jobs per agent session.
      ...(hostOwner?.owner ? { owner: hostOwner.owner } : {}),
      ...(hostOwner?.ancestors && hostOwner.ancestors.length > 0 ? { ancestors: [...hostOwner.ancestors] } : {}),
      ...(hostOwner?.toolCall ? { toolCall: hostOwner.toolCall } : {}),
      ...(customBase ? { outputDir: base } : {}),
    };
    try {
      await mkdir(join(base, id), { recursive: true });
    } catch (err) {
      throw new SynthError(
        'E_OUTPUT_DIR',
        `cannot create the output directory for this job: ${sanitizeText(err instanceof Error ? err.message : String(err))}`,
        'router',
      );
    }
    this.jobBases.set(id, base);
    await this.persist(record);
    if (customBase) await this.writeIndex({ id, baseDir: base });

    const controller = new AbortController();
    const promise = this.runJob(record, req, backend, controller).catch(() => undefined);
    this.running.set(id, { record, controller, promise });

    // Register with the host Jobs UI (structural contract; best-effort).
    if (this.hostJobs) {
      try {
        const done = new Promise<{ status: 'completed' | 'killed' | 'failed'; detail?: string }>((res) => {
          this.hostSettlers.set(id, res);
        });
        this.hostJobs.start({
          kind: 'synthmedia',
          label: `${req.backend}/${req.model}: ${record.promptPreview.slice(0, 60)}`,
          ...(hostOwner?.owner ? { owner: hostOwner.owner } : {}),
          ...(hostOwner?.toolCall ? { toolCall: hostOwner.toolCall } : {}),
          run: (job: HostJobHandle) => {
            this.hostHandles.set(id, job);
            return {
              cancel: (reason?: string) => {
                void this.cancel(id).catch(() => undefined);
                if (reason) job.append(`cancel requested: ${sanitizeText(reason)}\n`, { channel: 'log' });
              },
              done,
            };
          },
        });
      } catch {
        // Host refused registration (e.g. no controller attached): the private
        // manager still runs the job; only the UI face is lost.
        this.hostSettlers.delete(id);
      }
    }
    return record;
  }

  private hostSettle(record: JobRecord): void {
    const resolve = this.hostSettlers.get(record.id);
    if (!resolve) return;
    this.hostSettlers.delete(record.id);
    this.hostHandles.delete(record.id);
    if (record.status === 'succeeded') resolve({ status: 'completed', detail: 'generation succeeded' });
    else if (record.status === 'cancelled') resolve({ status: 'killed', detail: record.error?.message ?? 'job cancelled' });
    else resolve({ status: 'failed', detail: record.error?.message ?? `job ended as ${record.status}` });
  }

  private async runJob(record: JobRecord, req: GenerationRequest, backend: GenerationBackend, controller: AbortController): Promise<void> {
    const timeoutMs = this.config.backends[req.backend]?.timeoutMs ?? this.config.defaultTimeoutMs;
    const timeoutErr = new SynthError('E_TIMEOUT', `job timed out after ${timeoutMs}ms`, req.backend);
    const timer = setTimeout(() => { record.error = timeoutErr.toSanitized(); controller.abort(timeoutErr); }, timeoutMs);
    try {
      const submitted = await backend.create(req, controller.signal);
      record.remoteId = submitted.remoteId;
      record.progress = 10;
      record.updatedAt = new Date().toISOString();
      await this.persist(record);
      this.hostHandles.get(record.id)?.updateProgress('submitted (10%)');

      if (submitted.inline) {
        // Inline artifact (text, or sync binary like /v1/videos/sync).
        const artifact = submitted.inline.bytes
          ? await this.materializeBytes(record, submitted.inline.bytes, submitted.inline.mimeType ?? 'video/mp4')
          : await this.materializeInline(record, submitted.inline.text ?? '', submitted.inline.mimeType ?? 'text/plain');
        await this.finish(record, 'succeeded', 100, [artifact]);
        return;
      }

      // Poll loop with per-backend cadence.
      const interval = this.config.backends[req.backend]?.pollIntervalMs ?? 10_000;
      for (;;) {
        await sleep(interval, controller.signal);
        if (controller.signal.aborted) return this.onAborted(record);
        const poll = await backend.poll(submitted.remoteId, controller.signal);
        record.progress = poll.progress;
        record.updatedAt = new Date().toISOString();
        if (poll.remoteCompletedAt) record.remoteCompletedAt = poll.remoteCompletedAt;
        await this.persist(record);
        this.hostHandles.get(record.id)?.updateProgress(`${poll.progress}% (${poll.status})`);
        if (poll.status === 'succeeded') {
          const dl = await backend.fetch(submitted.remoteId, controller.signal);
          const artifact = await this.materializeBytes(record, dl.bytes, dl.mimeType);
          // LOCAL clock: only now have the bytes finished downloading/writing.
          // `record.remoteCompletedAt` (if any) came from the provider instead.
          record.downloadedAt = new Date().toISOString();
          await this.finish(record, 'succeeded', 100, [artifact]);
          return;
        }
        if (poll.status === 'failed') {
          record.error = { code: poll.error?.code ?? 'E_REMOTE', message: poll.error?.message ?? 'backend reported failure', backend: req.backend, retriable: false };
          await this.finish(record, 'failed', poll.progress, []);
          return;
        }
        if (poll.status === 'cancelled') {
          await this.finish(record, 'cancelled', poll.progress, []);
          return;
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return this.onAborted(record);
      record.error = sanitizeUnknown(err, req.backend);
      await this.finish(record, 'failed', record.progress, []);
    } finally {
      clearTimeout(timer);
      this.running.delete(record.id);
      // The persisted record carries `outputDir` (custom bases) and the index
      // pointer resolves it from disk, so the in-memory base can go.
      this.jobBases.delete(record.id);
    }
  }

  private async onAborted(record: JobRecord): Promise<void> {
    const abortError = new SynthError('E_CANCELLED', 'job cancelled', record.backend);
    if (record.error?.code === 'E_TIMEOUT') {
      await this.finish(record, 'timeout', record.progress, []);
    } else {
      record.error = abortError.toSanitized();
      await this.finish(record, 'cancelled', record.progress, []);
    }
  }

  private async finish(record: JobRecord, status: JobStatus, progress: number, artifacts: Artifact[]): Promise<void> {
    record.status = status;
    record.progress = progress;
    record.artifacts = artifacts;
    record.finishedAt = new Date().toISOString();
    record.updatedAt = record.finishedAt;
    await this.persist(record);
    this.hostSettle(record);
  }

  private async materializeInline(record: JobRecord, text: string, mimeType: string): Promise<Artifact> {
    const path = join(this.dirFor(record), 'result.txt');
    await writeFile(path, text, 'utf8');
    return { path, kind: record.modality === 'video' ? 'video' : 'text', mimeType, bytes: Buffer.byteLength(text, 'utf8') };
  }

  private async materializeBytes(record: JobRecord, bytes: Buffer, mimeType: string): Promise<Artifact> {
    const extMap: Record<string, string> = {
      'video/mp4': 'mp4',
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'audio/wav': 'wav',
      'audio/x-wav': 'wav',
      'audio/mpeg': 'mp3',
      'audio/mp3': 'mp3',
      'audio/ogg': 'ogg',
      'audio/opus': 'opus',
      'audio/webm': 'weba',
      'audio/pcm': 'pcm',
    };
    const ext = extMap[mimeType] ?? 'bin';
    const path = join(this.dirFor(record), `result.${ext}`);
    await writeFile(path, bytes);
    return { path, kind: record.modality, mimeType, bytes: bytes.byteLength };
  }

  private async persist(record: JobRecord): Promise<void> {
    try {
      const dir = this.dirFor(record);
      await mkdir(dir, { recursive: true });
      // Atomic replace: concurrent readers (list/get/cleanup/tests) must never
      // observe a truncated job.json while a running job persists a progress
      // update. Write a sibling temp file first, then rename it into place.
      const target = join(dir, 'job.json');
      const tmp = join(dir, `.job.json.${randomUUID()}.tmp`);
      await writeFile(tmp, JSON.stringify(record, null, 2), 'utf8');
      await rename(tmp, target);
    } catch {
      // persistence is best-effort; in-memory state remains authoritative
    }
  }

  /** In-memory first, then on-disk (survives restarts of the plugin process). */
  async get(id: string): Promise<JobRecord | undefined> {
    const running = this.running.get(id);
    if (running) return running.record;
    // A job in a CUSTOM base is found through the index pointer (validated
    // against that directory's job.json id); everything else keeps the
    // legacy default-root lookup.
    const indexed = await this.readIndex(id);
    if (indexed !== undefined) {
      try {
        const raw = await readFile(join(indexed, id, 'job.json'), 'utf8');
        return JSON.parse(raw) as JobRecord;
      } catch {
        return undefined;
      }
    }
    try {
      const raw = await readFile(join(this.outputRoot(), id, 'job.json'), 'utf8');
      return JSON.parse(raw) as JobRecord;
    } catch {
      return undefined;
    }
  }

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
  async list(filter?: { owner?: string; session?: string; limit?: number }): Promise<JobRecord[]> {
    const limit = typeof filter?.limit === 'number' && filter.limit > 0 ? Math.min(filter.limit, 200) : 50;
    const owner = filter?.owner;
    const session = filter?.session;
    const records = new Map<string, JobRecord>();
    // In-memory running records win over the (possibly staler) disk copies.
    for (const r of this.running.values()) records.set(r.record.id, r.record);
    try {
      const entries = await readdir(this.outputRoot(), { withFileTypes: true });
      for (const entry of entries) {
        // `.job-index` holds pointers, not job directories.
        if (!entry.isDirectory() || entry.name === JOB_INDEX_DIR || records.has(entry.name)) continue;
        try {
          const raw = await readFile(join(this.outputRoot(), entry.name, 'job.json'), 'utf8');
          const parsed = JSON.parse(raw) as JobRecord;
          if (parsed && typeof parsed.id === 'string' && parsed.id === entry.name) records.set(parsed.id, parsed);
        } catch { /* unreadable stray directory: skip, never fail the list */ }
      }
    } catch { /* output root missing yet: empty list */ }
    // Jobs living in a CUSTOM output directory are merged through the index
    // pointers; each pointer is re-validated against the job.json it names,
    // and a broken one is skipped silently (never fails the list).
    try {
      const pointers = await readdir(this.indexDir(), { withFileTypes: true });
      for (const pointer of pointers) {
        if (!pointer.isFile() || !pointer.name.endsWith('.json')) continue;
        const id = pointer.name.slice(0, -'.json'.length);
        if (records.has(id)) continue;
        const base = await this.readIndex(id);
        if (base === undefined) continue;
        try {
          const raw = await readFile(join(base, id, 'job.json'), 'utf8');
          const parsed = JSON.parse(raw) as JobRecord;
          if (parsed && typeof parsed.id === 'string' && parsed.id === id) records.set(parsed.id, parsed);
        } catch { /* pointer target vanished: skip */ }
      }
    } catch { /* no index yet: default-root jobs only */ }
    const inSessionTree = (r: JobRecord): boolean => {
      if (typeof r.owner !== 'string' || r.owner.length === 0) return false;
      if (r.owner === session) return true;
      return Array.isArray(r.ancestors) && r.ancestors.includes(session!);
    };
    const filtered = [...records.values()]
      .filter((r) => {
        if (session !== undefined) return inSessionTree(r);
        return owner === undefined ? true : r.owner === owner;
      })
      .sort((a, b) => {
        const active = (r: JobRecord) => (r.status === 'running' || r.status === 'queued' ? 0 : 1);
        if (active(a) !== active(b)) return active(a) - active(b);
        return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
      });
    return filtered.slice(0, limit);
  }

  /**
   * Strict pointer reader for the cleanup path. Unlike {@link readIndex} it
   * reports WHY a pointer is unusable, because a cleanup must be able to say
   * "this pointer is broken" instead of silently falling back to the default
   * root (which could then delete the wrong directory's files).
   */
  private async readPointerStrict(id: string): Promise<{ ok: true; base: string } | { ok: false; reason: 'index-invalid' | 'index-unverified' }> {
    let raw: string;
    try {
      raw = await readFile(join(this.indexDir(), `${id}.json`), 'utf8');
    } catch {
      return { ok: false, reason: 'index-invalid' };
    }
    let parsed: Partial<JobIndexEntry> | null;
    try {
      parsed = JSON.parse(raw) as Partial<JobIndexEntry> | null;
    } catch {
      return { ok: false, reason: 'index-invalid' };
    }
    if (!parsed || typeof parsed !== 'object' || parsed.id !== id) return { ok: false, reason: 'index-invalid' };
    const baseDir = parsed.baseDir;
    if (typeof baseDir !== 'string' || baseDir === '' || !isAbsolute(baseDir)) return { ok: false, reason: 'index-invalid' };
    if (/[\u0000-\u001f\u007f]/.test(baseDir)) return { ok: false, reason: 'index-invalid' };
    const base = resolve(baseDir);
    const record = await this.readRecordFile(join(base, id), id);
    if (!record) return { ok: false, reason: 'index-unverified' };
    return { ok: true, base };
  }

  /** One job.json whose `id` matches the directory it was read from. */
  private async readRecordFile(dir: string, id: string): Promise<JobRecord | undefined> {
    try {
      const raw = await readFile(join(dir, 'job.json'), 'utf8');
      const parsed = JSON.parse(raw) as Partial<JobRecord> | null;
      if (!parsed || typeof parsed !== 'object' || parsed.id !== id) return undefined;
      return parsed as JobRecord;
    } catch {
      return undefined;
    }
  }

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
  async clearArtifacts(options: ClearArtifactsOptions): Promise<CleanupReport> {
    const dryRun = options?.dryRun === true;
    const deleteRecords = options?.deleteRecords === true;
    const all = options?.all === true;
    const session = typeof options?.session === 'string' ? options.session : '';
    const jobs: CleanupJobReport[] = [];
    const skipped: CleanupSkipped[] = [];
    if (!all && session === '') return { dryRun, jobs, skipped, totalFiles: 0, totalBytes: 0 };

    const wanted = Array.isArray(options?.ids)
      ? new Set(options.ids.filter((id): id is string => typeof id === 'string'))
      : undefined;
    const inScope = (id: string): boolean => wanted === undefined || wanted.has(id);
    const visible = (r: JobRecord): boolean => {
      if (all) return true;
      if (typeof r.owner !== 'string' || r.owner.length === 0) return false;
      if (r.owner === session) return true;
      return Array.isArray(r.ancestors) && r.ancestors.includes(session);
    };

    const seen = new Set<string>();
    const candidates: Array<{ record: JobRecord; base: string }> = [];

    // 1. In-memory jobs: every one of them is still running (or queued) — a
    //    cleanup never touches a live job, and an invisible one is not even
    //    reported (it ends up as `not-found` when explicitly requested).
    for (const running of this.running.values()) {
      const record = running.record;
      seen.add(record.id);
      if (!inScope(record.id) || !visible(record)) continue;
      skipped.push({ id: record.id, reason: 'running' });
    }

    // 2. Default output root: the directory name must be a strict job id and
    //    its job.json must agree with it; anything else is not a job of this
    //    plugin and is ignored without comment.
    try {
      const entries = await readdir(this.outputRoot(), { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === JOB_INDEX_DIR) continue;
        if (seen.has(entry.name) || !CLEANUP_JOB_ID_RE.test(entry.name) || !inScope(entry.name)) continue;
        const record = await this.readRecordFile(join(this.outputRoot(), entry.name), entry.name);
        if (!record) continue;
        seen.add(record.id);
        if (!visible(record)) continue;
        candidates.push({ record, base: this.outputRoot() });
      }
    } catch { /* output root missing yet: nothing to clean */ }

    // 3. Custom output directories through the index pointers. A broken or
    //    tampered pointer is NEVER fatal; it is reported as skipped when it can
    //    be attributed (the caller named the id) and ignored otherwise, so an
    //    unverifiable pointer can never disclose another session's job id.
    try {
      const pointers = await readdir(this.indexDir(), { withFileTypes: true });
      for (const pointer of pointers) {
        if (!pointer.isFile() || !pointer.name.endsWith('.json')) continue;
        const id = pointer.name.slice(0, -'.json'.length);
        if (seen.has(id) || !inScope(id)) continue;
        if (!CLEANUP_JOB_ID_RE.test(id)) {
          if (wanted?.has(id) || all) skipped.push({ id: sanitizeText(id), reason: 'index-bad-id' });
          continue;
        }
        const resolved = await this.readPointerStrict(id);
        if (!resolved.ok) {
          if (wanted?.has(id) || all) skipped.push({ id, reason: resolved.reason });
          continue;
        }
        const record = await this.readRecordFile(join(resolved.base, id), id);
        if (!record) {
          if (wanted?.has(id) || all) skipped.push({ id, reason: 'index-unverified' });
          continue;
        }
        seen.add(id);
        if (!visible(record)) continue;
        candidates.push({ record, base: resolved.base });
      }
    } catch { /* no index yet: default-root jobs only */ }

    for (const candidate of candidates) {
      const { record } = candidate;
      const id = record.id;
      if (record.status === 'running' || record.status === 'queued') {
        skipped.push({ id, reason: 'running' });
        continue;
      }
      // The RECORD is the authority for the base directory; a pointer (or a
      // default-root directory) that disagrees with it is refused.
      let expectedBase: string;
      try {
        expectedBase = typeof record.outputDir === 'string' && record.outputDir !== ''
          ? resolve(record.outputDir)
          : this.outputRoot();
      } catch {
        skipped.push({ id, reason: 'fence-refused' });
        continue;
      }
      if (expectedBase !== candidate.base) {
        skipped.push({ id, reason: 'index-base-mismatch' });
        continue;
      }
      // Fence: the job directory must be a REAL directory whose real path is
      // exactly `<real base>/<jobId>` — never the base itself, never a symlink
      // pointing somewhere else.
      let realDir: string;
      try {
        const dir = join(expectedBase, id);
        const st = await lstat(dir);
        if (!st.isDirectory()) throw new Error('not a directory');
        const realBase = await realpath(expectedBase);
        realDir = await realpath(dir);
        if (realDir !== join(realBase, id) || !realDir.startsWith(realBase + sep)) throw new Error('outside the base');
      } catch {
        skipped.push({ id, reason: 'fence-refused' });
        continue;
      }

      let entries: Dirent[];
      try {
        entries = await readdir(realDir, { withFileTypes: true });
      } catch {
        skipped.push({ id, reason: 'job-dir-unreadable' });
        continue;
      }
      const targets: Array<{ name: string; bytes: number }> = [];
      for (const entry of entries) {
        const name = entry.name;
        let st: Stats;
        try {
          st = await lstat(join(realDir, name));
        } catch {
          skipped.push({ id, reason: `entry-unreadable: ${sanitizeText(name)}` });
          continue;
        }
        // Regular files only: a symlink is never followed, a subdirectory is
        // never descended into, and both are reported instead.
        if (!st.isFile()) {
          skipped.push({ id, reason: `entry-not-a-regular-file: ${sanitizeText(name)}` });
          continue;
        }
        if (!deleteRecords && name === 'job.json') continue;
        targets.push({ name, bytes: st.size });
      }

      let files = targets.length;
      let bytes = targets.reduce((sum, t) => sum + t.bytes, 0);
      let recordsDeleted: boolean | undefined;

      if (!dryRun) {
        files = 0;
        bytes = 0;
        const failed = new Set<string>();
        for (const target of targets) {
          try {
            await unlink(join(realDir, target.name));
            files += 1;
            bytes += target.bytes;
          } catch {
            failed.add(target.name);
            skipped.push({ id, reason: `delete-failed: ${sanitizeText(target.name)}` });
          }
        }
        if (deleteRecords) {
          // The record is only gone when job.json was actually unlinked; a
          // failed unlink leaves the record on disk and must not be reported
          // as deleted (the UI would hide a job that still exists).
          if (!failed.has('job.json')) {
            recordsDeleted = true;
            const pointerPath = join(this.indexDir(), `${id}.json`);
            try {
              const st = await lstat(pointerPath);
              if (st.isFile()) await unlink(pointerPath);
            } catch (err) {
              // ENOENT is the normal "no pointer for this job" case; anything
              // else means the pointer may still name the deleted job.
              if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                skipped.push({ id, reason: 'index-pointer-remove-failed' });
              }
            }
          }
          try {
            const left = await readdir(realDir);
            if (left.length === 0) await rmdir(realDir);
          } catch {
            skipped.push({ id, reason: 'job-dir-remove-failed' });
          }
        } else {
          const now = new Date().toISOString();
          const next: JobRecord = { ...record, artifacts: [], artifactsClearedAt: now, updatedAt: now };
          try {
            await writeFile(join(realDir, 'job.json'), JSON.stringify(next, null, 2), 'utf8');
          } catch {
            skipped.push({ id, reason: 'record-rewrite-failed' });
          }
        }
        // Whatever the backend left outside the job directory (spool copy +
        // prompt-bearing log) goes too — best-effort, never fatal.
        const backend = this.backends.get(record.backend);
        if (typeof record.remoteId === 'string' && record.remoteId !== '' && typeof backend?.purge === 'function') {
          try {
            await backend.purge(record.remoteId);
          } catch {
            skipped.push({ id, reason: 'spool-purge-failed' });
          }
        }
      } else if (deleteRecords) {
        recordsDeleted = true;
      }

      jobs.push({
        id,
        backend: sanitizeText(String(record.backend ?? '')),
        model: sanitizeText(String(record.model ?? '')),
        status: sanitizeText(String(record.status ?? '')),
        dir: realDir,
        files,
        bytes,
        ...(recordsDeleted === true ? { recordsDeleted: true } : {}),
      });
    }

    // Explicitly requested ids that were neither cleaned nor skipped are
    // reported as unknown — never as "exists but belongs to someone else".
    if (wanted !== undefined) {
      for (const id of wanted) {
        if (jobs.some((j) => j.id === id) || skipped.some((s) => s.id === id)) continue;
        skipped.push({ id: sanitizeText(id), reason: 'not-found' });
      }
    }

    jobs.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return {
      dryRun,
      jobs,
      skipped,
      totalFiles: jobs.reduce((sum, j) => sum + j.files, 0),
      totalBytes: jobs.reduce((sum, j) => sum + j.bytes, 0),
    };
  }

  async wait(id: string, signal?: AbortSignal): Promise<JobRecord> {
    const running = this.running.get(id);
    if (running) {
      const onAbort = () => this.cancel(id);
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        await running.promise;
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    }
    const record = await this.get(id);
    if (!record) throw new SynthError('E_NO_JOB', `unknown job id '${sanitizeText(id)}'`, 'router');
    return record;
  }

  /**
   * Cancel one job. `signal` (e.g. the calling tool's exec.signal) bounds only
   * how long THIS call waits for the job to settle — the cancellation itself
   * proceeds in the background if the caller goes away. Remote cancellation is
   * best-effort and honors the signal.
   */
  async cancel(id: string, signal?: AbortSignal): Promise<JobRecord> {
    const running = this.running.get(id);
    if (!running) {
      const record = await this.get(id);
      if (!record) throw new SynthError('E_NO_JOB', `unknown job id '${sanitizeText(id)}'`, 'router');
      return record;
    }
    running.controller.abort();
    if (running.record.remoteId) {
      const backend = this.backends.get(running.record.backend);
      if (backend?.cancel) {
        await backend.cancel(running.record.remoteId, signal ?? new AbortController().signal);
      }
    }
    await (signal
      ? Promise.race([
          running.promise,
          new Promise<void>((res) => {
            if (signal.aborted) res();
            else signal.addEventListener('abort', () => res(), { once: true });
          }),
        ])
      : running.promise);
    return (await this.get(id))!;
  }

  dispose(): void {
    for (const running of this.running.values()) running.controller.abort();
    this.running.clear();
    this.jobBases.clear();
  }
}

/**
 * Abort-responsive sleep: returns IMMEDIATELY when the signal is already
 * aborted, wakes on abort mid-wait, and always removes its listener.
 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((res) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      res();
    };
    const timer = setTimeout(finish, ms);
    const onAbort = () => finish();
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
