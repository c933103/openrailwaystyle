// Pin the same source policy as Pages. Never select an extract by branch
// existence alone, or reread a moving tip after checking its marker.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync, gzipSync} from 'node:zlib';
import {SOURCES_FILE, parseConfig, parseFile, resolve, settings} from './data-source.mjs';
import {readServiceFromGit, SERVICE_FILE} from './service-table-parts.mjs';

const GRAPH = 'branch-lines.ndjson.gz';
const git = (args, options) => execFileSync('git', args, {stdio: 'pipe', ...options});

export async function frequencySnapshot(id, chosen, run = git) {
  if (!['branch-lines', 'service-routes'].includes(id)) throw Error('Unknown frequency input');
  const file = id === 'branch-lines' ? GRAPH : SERVICE_FILE;
  function lsRemote(branch) {
    try { run(['ls-remote', '--exit-code', '--heads', 'origin', 'refs/heads/' + branch]); return 0; }
    catch (error) { return typeof error.status === 'number' ? error.status : -1; }
  }
  let commit;
  function fetchBranch(branch) {
    run(['fetch', '--no-tags', '--depth=1', 'origin', 'refs/heads/' + branch]);
    commit = String(run(['rev-parse', 'FETCH_HEAD'])).trim();
    if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Invalid snapshot commit');
  }
  const choices = await resolve({[id]: chosen[id]}, {
    lsRemote,
    readMarker(branch) {
      fetchBranch(branch);
      return String(run(['show', 'FETCH_HEAD:source.json'], {maxBuffer: 1024 ** 2}));
    }
  });
  const choice = choices.find(option => option.id === id);
  if (choice.source === 'overpass') {
    const status = lsRemote(choice.branch);
    // As before, a repository without this optional baseline can compile
    // supplied shapes and audit gaps. Other lookup failures are errors.
    if (status === 2) return {choice, file, commit: null, sha256: 'unavailable',
      bytes: file === SERVICE_FILE ? gzipSync('') : null};
    if (status !== 0) throw Error(`Cannot look up ${choice.branch} (git exit ${status})`);
    fetchBranch(choice.branch);
  }
  const bytes = file === SERVICE_FILE ? readServiceFromGit(run) :
    run(['show', 'FETCH_HEAD:' + GRAPH], {maxBuffer: 1024 ** 3});
  gunzipSync(bytes);
  return {choice, file, commit, sha256: createHash('sha256').update(bytes).digest('hex'), bytes};
}

// The matcher hashes decoded, normalized rows, not their gzip representation.
// Keep parsing dependencies out of the graph-only reader and the privileged
// maintenance step. A missing or empty selection cannot authorize a rebuild.
export async function serviceMatcherDigest(snapshot) {
  if (snapshot.file !== SERVICE_FILE || !snapshot.commit) throw Error('Missing Service snapshot');
  const {readServiceTable} = await import('./service-routes-files.mjs');
  const {tableDigest} = await import('./timetable-frequency.mjs');
  const table = await readServiceTable(snapshot.bytes);
  if (!table.routes.size || !table.ways.size) throw Error('Empty Service snapshot');
  return tableDigest(table);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [id, directory] = process.argv.slice(2);
  if (!directory) throw Error('Usage: frequency-osm-snapshot.mjs <dataset> <directory>');
  const chosen = settings(parseFile(await readFile(SOURCES_FILE, 'utf8')), parseConfig(process.env.DATA_SOURCES));
  const snapshot = await frequencySnapshot(id, chosen);
  const {choice, file, commit, sha256, bytes} = snapshot;
  if (directory === '--matcher-digest') {
    const digest = await serviceMatcherDigest(snapshot);
    console.log('Selected Service matcher SHA-256 ' + digest);
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'matcher_digest=' + digest + '\n');
  } else {
    await mkdir(directory, {recursive: true});
    if (bytes) await writeFile(join(directory, file), bytes, {flag: 'wx'});
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'digest=' + sha256 + '\n');
  }
  const fallback = choice.source !== choice.configured ? ' (extract unavailable, using fallback)' : '';
  const line = `${id} from ${choice.branch}${fallback} at ${commit ?? 'absent'}, SHA-256 ${sha256}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, line + '\n');
}
