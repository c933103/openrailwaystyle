// Main-only maintenance in the existing service workflow. Retain historical
// runs, but disable removed diagnostic workflows. Rebuild missing, outdated
// or map-mismatched aggregates; deploying code alone cannot apply new matching semantics.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {TIMETABLE_MATCHER_REVISION} from './timetable-frequency-version.mjs';
const execute = promisify(execFile);
const obsolete = /^\.github\/workflows\/(?:pr(?:71|73)-[\w-]+|repair-pr73|audit-country-label)\.ya?ml$/;

export function removedDiagnosticWorkflows(workflows, trackedPaths) {
  const tracked = new Set(trackedPaths);
  return workflows.filter(w => w.state === 'active' && Number.isSafeInteger(w.id) && w.id > 0 &&
    obsolete.test(w.path) && !tracked.has(w.path));
}

// Limit map-driven dispatches across successive commits and failed releases.
// Manual and scheduled rebuilds remain independent of maintenance.
async function recentDispatch(api, repo, now) {
  const page = await api('GET', `repos/${repo}/actions/workflows/service-frequency.yml/runs?branch=main&event=workflow_dispatch&status=completed&per_page=1`);
  if (!Array.isArray(page?.workflow_runs)) throw new Error('Invalid recent frequency runs');
  if (!page.workflow_runs.length) return false;
  const last = page.workflow_runs[0];
  const started = Date.parse(last?.created_at);
  if (last?.head_branch !== 'main' || last.event !== 'workflow_dispatch' || last.status !== 'completed' ||
      !Number.isFinite(started) || !Number.isFinite(now)) throw new Error('Invalid recent frequency run');
  return now - started < (last.conclusion === 'success' ? 6 : 24) * 3600_000;
}

export async function maintainDataWorkflows({repo, ref, trackedPaths, api, readManifest, serviceDigest, now = Date.now()}) {
  if (ref !== 'refs/heads/main') throw new Error('Data maintenance requires main');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('Invalid repository');
  const pages = await api('GET', `repos/${repo}/actions/workflows?per_page=100`, true);
  if (!Array.isArray(pages) || pages.some(p => !Array.isArray(p.workflows))) throw new Error('Invalid workflow inventory');
  const removed = removedDiagnosticWorkflows(pages.flatMap(p => p.workflows), trackedPaths);
  const manifest = await readManifest();
  if (!manifest || manifest.schema !== 3) throw new Error('Invalid published frequency manifest');
  const hasAggregate = Object.hasOwn(manifest, 'applied_profiles');
  // Presence alone is insufficient: malformed upgrade metadata must block,
  // rather than suppressing the refresh or flooding the production queue.
  if (hasAggregate && (!manifest.applied_profiles || manifest.applied_profiles.schema !== 1 ||
    manifest.applied_profiles.file !== 'profiles.json.gz' ||
    !/^[a-f0-9]{64}$/.test(manifest.applied_profiles.sha256 || '') ||
    !/^[a-f0-9]{64}$/.test(manifest.applied_profiles.osm_sha256 || '') ||
    !Number.isSafeInteger(manifest.applied_profiles.sections) || manifest.applied_profiles.sections < 0)) throw new Error('Invalid aggregate publication metadata');
  const revision=manifest.applied_profiles?.matcher_revision;
  if(revision!==undefined&&(!Number.isSafeInteger(revision)||revision<1||revision>TIMETABLE_MATCHER_REVISION))throw new Error('Invalid aggregate matcher revision');
  if (typeof serviceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(serviceDigest))
    throw new Error('Invalid Service matcher digest');
  const reason = !hasAggregate ? 'missing' : revision !== TIMETABLE_MATCHER_REVISION ? 'matcher-revision' :
    manifest.applied_profiles.osm_sha256 !== serviceDigest ? 'route-table-changed' : null;
  const current = reason === null;
  let active = [];
  if (!current) {
    const statuses = ['queued', 'in_progress', 'requested', 'waiting', 'pending'];
    const runs = await Promise.all(statuses.map(status => api('GET',
      `repos/${repo}/actions/workflows/service-frequency.yml/runs?status=${status}&per_page=100`, true)));
    if (runs.some(pages => !Array.isArray(pages) || pages.some(p => !Array.isArray(p.workflow_runs)))) throw new Error('Invalid frequency run inventory');
    active = runs.flatMap(pages => pages.flatMap(p => p.workflow_runs)).filter(r => r.head_branch === 'main' &&
      ['schedule', 'workflow_dispatch'].includes(r.event) && r.status !== 'completed');
  }
  const wait = reason === 'route-table-changed' && !active.length && await recentDispatch(api, repo, now);
  for (const w of removed) await api('PUT', `repos/${repo}/actions/workflows/${w.id}/disable`);
  if (!current && !active.length && !wait) await api('POST',
    `repos/${repo}/actions/workflows/service-frequency.yml/dispatches`, false, {ref:'main'});
  return {disabled: removed.map(w => w.path), reason, serviceDigest, aggregateDigest: manifest.applied_profiles?.osm_sha256 ?? null,
    frequency: current ? 'aggregate-present' : active.length ? 'already-running' : wait ? 'retry-later' : 'refresh-dispatched'};
}

async function run() {
  const repo = process.env.GITHUB_REPOSITORY, ref = process.env.GITHUB_REF;
  const api = async (method, endpoint, paginate = false, body) => {
    const args = ['api', '--method', method, endpoint];
    if (paginate) args.push('--paginate','--slurp');
    if (body) for (const [key,value] of Object.entries(body)) args.push('-f',`${key}=${value}`);
    const {stdout} = await execute('gh', args, {maxBuffer:16_000_000, timeout:120_000});
    return stdout.trim() ? JSON.parse(stdout) : null;
  };
  const directory = await mkdtemp(join(tmpdir(),'atlas-frequency-maintenance-'));
  try {
    const trackedPaths = (await readdir('.github/workflows')).map(n => '.github/workflows/'+n);
    const result = await maintainDataWorkflows({repo, ref, trackedPaths, api, serviceDigest: process.env.SERVICE_MATCHER_DIGEST, readManifest: async () => {
      await execute('gh', ['release','download','service-frequency-data','--repo',repo,'--pattern','manifest.json','--dir',directory], {timeout:120_000});
      return JSON.parse(await readFile(join(directory,'manifest.json'),'utf8'));
    }});
    console.log(JSON.stringify(result));
  } finally { await rm(directory,{recursive:true,force:true}); }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
