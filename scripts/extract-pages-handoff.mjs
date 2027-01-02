import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {appendFile, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {anchorDescriptor} from './station-anchors/pages-anchor-member.mjs';
import {gapObservations} from './gap-refresh.mjs';
import {checkMarker, extractBranch, parseConfig, parseFile, settings, SOURCES_FILE} from './data-source.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sha256 = /^[a-f0-9]{64}$/;
const gitOid = /^[a-f0-9]{40}$/;
const ordered = entries => entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
const label = 'Retain verified extract generation ';
const repo = process.env.GITHUB_REPOSITORY;

export function inputIdentity(index, builder, polar, stationAnchors = null) {
  if (!sha256.test(builder) || !(polar === null || gitOid.test(polar))) throw Error('Invalid builder or polar tree');
  const regions = ordered(Object.entries(index.regions ?? {}));
  if (!regions.length || regions.some(([, value]) => !sha256.test(value.sha256) || !value.sourceTimestamp))
    throw Error('Extract inputs need a digest and source time for each region');
  return hash({regions: regions.map(([id, value]) => [id, value.sha256, value.sourceTimestamp,
    index.polygons?.[id] ?? null]), builder, polar, ...(stationAnchors ? {stationAnchors} : {})});
}

// A new release generation with identical station data and anchoring does
// not require a new Pages deployment. Added, removed or changed proof does.
export function stationAnchorIdentity(bytes, binding) {
  const {schema,assembly,stationSha256,stations}=JSON.parse(gunzipSync(bytes,{maxOutputLength:96*1024*1024}));
  if(schema!==1||!sha256.test(stationSha256)||!Array.isArray(stations))throw Error('Invalid station anchor output');
  // A digest of the sidecar alone cannot prove that it belongs to this
  // staged snapshot. Check the binding before excluding the release label
  // from the stable identity used to avoid unnecessary Pages rebuilds.
  if(binding){
    if(typeof assembly!=='string'||!assembly||assembly!==binding.generation)
      throw Error('Station anchor assembly mismatch');
    if(stationSha256!==createHash('sha256').update(binding.snapshot).digest('hex'))
      throw Error('Station anchor snapshot mismatch');
  }
  return hash({schema,stationSha256,stations});
}

export async function selectedGeneration(chosen, read) {
  const entries = ordered(Object.entries(chosen));
  const pinned = Object.fromEntries(await Promise.all(entries.map(async ([id, value]) => {
    if (value.source !== 'extract') return [id, null];
    const branch = extractBranch(id);
    const item = await read(branch);
    if (!item || checkMarker(item.marker, id)) return [id, null];
    const content = JSON.parse(item.marker);
    if (!gitOid.test(item.ref)) throw Error('Missing branch commit for ' + id);
    if (content.inputSha256 !== undefined && !sha256.test(content.inputSha256))
      throw Error('Invalid extracted input identity for ' + id);
    // Older markers have no stable input identity. Use their exact branch
    // commit until the first assembly writes the identity.
    return [id, {ref: item.ref, identity: content.inputSha256 ?? item.ref}];
  })));
  const selected = Object.entries(pinned).filter(([, value]) => value !== null);
  return {generation: selected.length ? hash(selected.map(([id, value]) => [id, value.identity])) : null,
    commits: Object.fromEntries(selected.map(([id, value]) => [id, value.ref]))};
}

// A normal main delivery adopts the complete generation observed before
// staging; an explicit assembly request remains a strict equality gate.
export function generationForPin(current, expected = '') {
  if (expected && (!sha256.test(expected) || current.generation !== expected))
    throw Error('Selected complete extract generation differs from requested generation');
  return expected || current.generation || '';
}

export function verifyExtractSelection(expected, used) {
  const extracts = used.filter(row => row.source === 'extract').map(row => row.id).sort();
  if (JSON.stringify(extracts) !== JSON.stringify(Object.keys(expected).sort()))
    throw Error('A pinned extract was not actually selected during staging, or an unpinned extract appeared');
}

export function verifyStagedCommits(expected, observed) {
  for (const [dataset, commit] of Object.entries(expected)) {
    const staged = observed.filter(row => row[0] === dataset).map(row => row[1]);
    if (staged.length !== 1 || staged[0] !== commit)
      throw Error('No exact staged commit for selected extract ' + dataset);
  }
}

export async function lastVerifiedGeneration(runs, readJobs) {
  const publications = [];
  for (const run of runs) {
    if (run.head_branch !== 'main' || run.event === 'pull_request') continue;
    for (let attempt = run.run_attempt; attempt > 0; attempt--) {
      const deploy = (await readJobs(run.id, attempt)).find(job => job.name === 'deploy');
      const publication = deploy?.steps?.find(step => step.name === 'Deploy to GitHub Pages');
      // A publication step that ran can already have changed the live site
      // even if its workflow, verification or upload receipt later failed.
      if (!publication || publication.conclusion === 'skipped' ||
          (!publication.started_at && !publication.conclusion)) continue;
      const step = deploy.steps.find(s => s.conclusion === 'success' && s.name.startsWith(label));
      const generation = step?.name.slice(label.length);
      publications.push({publishedAt: publication.started_at ?? deploy.started_at ?? run.updated_at ?? '',
        generation: publication.conclusion === 'success' && deploy.conclusion === 'success' &&
          sha256.test(generation ?? '') ? generation : null});
      // An older attempt of the same run cannot follow a newer publication.
      break;
    }
  }
  return publications.sort((a,b)=>b.publishedAt.localeCompare(a.publishedAt))[0]?.generation ?? null;
}

function github(path, notFoundOk = false, raw = false) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '') || !process.env.GITHUB_API_URL || !process.env.GH_TOKEN)
    throw Error('Missing trusted GitHub runner inputs');
  return fetch(process.env.GITHUB_API_URL + '/repos/' + repo + '/' + path, {
    redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: {Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      Authorization: 'Bearer ' + process.env.GH_TOKEN},
  }).then(response => {
    if (notFoundOk && response.status === 404) return null;
    if (!response.ok) throw Error('GitHub could not read ' + path + ': HTTP ' + response.status);
    return raw ? response.text() : response.json();
  });
}
async function remote(branch) {
  const reference = await github('git/ref/heads/' + encodeURIComponent(branch), true);
  if (!reference) return null;
  const ref = reference.object?.sha;
  if (!gitOid.test(ref)) throw Error('Invalid published commit for ' + branch);
  return {ref, marker: await github('contents/source.json?ref=' + ref, true, true)};
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [phase, indexPath, commit] = process.argv.slice(2);
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw Error('The Pages handoff runs only on main');
  if (phase === 'stamp') {
    const index = JSON.parse(await readFile(indexPath, 'utf8'));
    const marker = JSON.parse(await readFile('source.json', 'utf8'));
    // The published polar directory is already staged and copied byte for
    // byte from the known source, independent of the regional inputs.
    const tree = git => execFileSync('git', git, {encoding:'utf8'}).trim();
    const builder = hash(tree(['-C', process.env.GITHUB_WORKSPACE, 'ls-tree', 'HEAD', '--',
      'scripts', 'styles', 'package.json', 'package-lock.json', '.npmrc', '.github/workflows/osm-assemble.yml']));
    const root = tree(['write-tree']);
    const polar = tree(['ls-tree', root, 'polar']).split(/\s+/)[2] ?? null;
    let stationAnchors=null;
    if(marker.dataset==='station-points'){
      delete marker.stationTrackAnchors;
      // The branch publishes the index captured by write-tree, even if a
      // later retry replaced or deleted just one file in the working copy.
      const checkedFile=async name=>{
        const entry=tree(['ls-tree',root,'--',name]);
        const bytes=await readFile(name).catch(error=>{
          if(error.code==='ENOENT')return null;
          throw error;
        });
        if(!entry&&bytes===null)return null;
        const oid=bytes===null?null:execFileSync('git',['hash-object','--stdin'],{input:bytes,encoding:'utf8'}).trim();
        if(!oid||entry!==`100644 blob ${oid}\t${name}`)
          throw Error('Station publication differs from staged tree: '+name);
        return bytes;
      };
      const artifact=await checkedFile('station-track-anchors.json.gz');
      if(artifact){
        const snapshot=await checkedFile('stations.json.gz');
        if(!snapshot)throw Error('Missing staged station snapshot');
        stationAnchors=stationAnchorIdentity(artifact,{generation:index.generation,snapshot});
        marker.stationTrackAnchors=anchorDescriptor(artifact,{generation:index.generation,snapshot});
      }
    }
    marker.inputSha256 = inputIdentity(index, builder, polar, stationAnchors);
    marker.gapRefresh = gapObservations(index);
    await writeFile('source.json', JSON.stringify(marker, null, 2) + '\n');
  } else if (phase === 'staged') {
    if (!/^[a-z-]+$/.test(indexPath ?? '') || !gitOid.test(commit ?? '')) throw Error('Invalid staged dataset commit');
    await appendFile(join(process.env.RUNNER_TEMP, 'pages-extract-staged.jsonl'),
      JSON.stringify([indexPath, commit]) + '\n');
  } else {
    const chosen = settings(parseFile(await readFile(SOURCES_FILE, 'utf8')), parseConfig(process.env.DATA_SOURCES));
    const current = await selectedGeneration(chosen, remote);
    if (phase === 'request') {
      const previous = current.generation ? await lastVerifiedGeneration(
        (await github('actions/workflows/site.yml/runs?branch=main&per_page=12')).workflow_runs,
        async (id, attempt) => (await github('actions/runs/' + id + '/attempts/' + attempt + '/jobs?per_page=100')).jobs) : null;
      const pending = current.generation && current.generation !== previous ? current.generation : '';
      await appendFile(process.env.GITHUB_OUTPUT, 'generation=' + pending + '\n');
      console.log(pending ? 'A complete held extract generation is not the last verified Pages generation.' :
        'No selected complete extract generation needs a Pages request.');
    } else if (phase === 'pin' || phase === 'check') {
      const expected = process.env.EXPECTED_EXTRACT_GENERATION || '';
      const path = join(process.env.RUNNER_TEMP, 'pages-extract-pins.json');
      const stagedPath = join(process.env.RUNNER_TEMP, 'pages-extract-staged.jsonl');
      if (phase === 'pin') {
        const generation = generationForPin(current, expected);
        await writeFile(path, JSON.stringify(current.commits));
        await writeFile(stagedPath, '');
        // Only the runner environment (not public workflow input) is changed.
        await appendFile(process.env.GITHUB_ENV, 'EXPECTED_EXTRACT_GENERATION=' + generation + '\n');
      } else {
        // An empty pin must never certify an extract chosen after pinning.
        // Preserve normal Overpass fallback if no complete extract was selected.
        const pinned = JSON.parse(await readFile(path, 'utf8'));
        if (expected) {
          generationForPin(current, expected);
          if (JSON.stringify(pinned) !== JSON.stringify(current.commits))
            throw Error('Selected extract refs changed while building the site');
        } else if (Object.keys(pinned).length) {
          throw Error('Expected extract generation was lost between pin and check');
        }
        const used = JSON.parse(await readFile(join(process.env.RUNNER_TEMP, 'data-sources.json'), 'utf8'));
        verifyExtractSelection(pinned, used);
        const staged = (await readFile(stagedPath, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
        verifyStagedCommits(pinned, staged);
        await appendFile(process.env.GITHUB_OUTPUT, 'generation=' + expected + '\n');
      }
    } else throw Error('Expected stamp, request, pin, staged or check');
  }
}
