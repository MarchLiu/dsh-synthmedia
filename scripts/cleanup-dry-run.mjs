#!/usr/bin/env node
/**
 * READ-ONLY cleanup planner: prints what `POST /synthmedia/api/cleanup` WOULD
 * delete, using the real JobManager and the real output root.
 *
 * It is dry-run by construction — `dryRun: true` is hard-coded and there is no
 * flag to turn it off — so it never unlinks a file, never rewrites a job.json
 * and never purges a backend spool.
 *
 * Usage:
 *   node scripts/cleanup-dry-run.mjs [sessionId] [outputDir] [deleteRecords] [scope]
 * scope: session (default) | all（全部历史（含其它会话），passes all:true）
 * Defaults: `session` and `~/.dsh/profiles/web/synthmedia-output` (override
 * both with argv on any machine).
 */
import { JobManager } from '../lib/jobs.js';
import { defaultConfig, resolveConfig } from '../lib/config.js';
import { createBackendRegistry } from '../lib/backends/index.js';
import { homedir } from 'node:os';
import { join } from 'node:path';

const session = process.argv[2] ?? 'session-a0b5117f-6444-4f44-afe0-d82e88b04b29';
const outputDir = process.argv[3] ?? join(homedir(), '.dsh', 'profiles', 'web', 'synthmedia-output');
const deleteRecords = process.argv[4] === 'true';
const scope = process.argv[5] ?? 'session';
if (scope !== 'session' && scope !== 'all') {
  console.error(`unknown scope: ${scope} (expected session | all)`);
  process.exit(2);
}

const resolved = resolveConfig({ ...defaultConfig({}), outputDir });
const jobs = new JobManager(resolved, createBackendRegistry(resolved, async () => undefined));

// dryRun: true is hard-coded below and has no CLI switch to turn it off.
const report = await jobs.clearArtifacts({
  ...(scope === 'all' ? { all: true } : { session }),
  deleteRecords,
  dryRun: true,
});
console.log(JSON.stringify(report, null, 2));
const dirs = new Set(report.jobs.map((j) => j.dir));
console.error(
  `dry-run (scope=${scope}): ${report.jobs.length} job(s), ${report.totalFiles} file(s), ${report.totalBytes} byte(s), `
  + `${dirs.size} job dir(s), `
  + `${report.skipped.length} skipped — NOTHING was written.`,
);
