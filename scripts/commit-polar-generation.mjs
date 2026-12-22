import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {publishedPolarOsm, summarizePolarOsm} from './polar-osm.mjs';
import {POLAR_CAPS} from './polar-publication.mjs';
import {stagePolarPages} from './polar-pages.mjs';

const oid = /^[a-f0-9]{40}$/;

// Prepare a validated child on an isolated index. Never checkout or push.
// The caller publishes with an ordinary fast-forward, which rejects a
// concurrently advanced data branch.
export async function commitPolarGeneration(repo, base, source, builder, log, env = process.env) {
  if (!oid.test(base) || !oid.test(builder)) throw new Error('Expected exact Git commit IDs');
  if (/Using the previous copy:/.test(await readFile(log, 'utf8'))) {
    throw new Error('Builder used a stale source; keep the existing polar generation');
  }
  const temp = await mkdtemp(join(tmpdir(), 'polar-generation-'));
  try {
    const git = (...args) => execFileSync('git', ['-C', repo, ...args], {
      encoding:'utf8', env:{...env, GIT_INDEX_FILE:join(temp,'index')}, stdio:['ignore','pipe','pipe'],
      maxBuffer:4 * 1024 * 1024,
    }).trim();
    const parentTree = git('ls-tree', base);
    if (!/^040000 tree [a-f0-9]{40}\tpolar$/.test(parentTree)) {
      throw new Error('Base is not an independent polar generation');
    }
    const target = join(temp, 'polar');
    const staged = await stagePolarPages(target, {dir:source, sha:builder}, null);
    if (!staged) throw new Error('No candidate polar pair');
    await rm(join(target,'publication.json')); // Pages creates the deployment receipt.
    // The optional imagery cannot silently disappear or change attribution
    // when replacing a previously published, immutable composite.
    let preserveAttribution = false;
    for (const cap of POLAR_CAPS) {
      const index = cap + '-index.json';
      const before = JSON.parse(git('show', base + ':polar/' + index));
      const after = JSON.parse(await readFile(join(target,index),'utf8'));
      if (before.satellite) {
        if (!before.satellite.sha256 || before.satellite.sha256 !== after.satellite?.sha256) {
          throw new Error('Published ' + cap + ' satellite bytes changed; require a separate attribution review');
        }
        preserveAttribution = true;
      }
    }
    if (preserveAttribution) {
      const name = 'SATELLITE-SOURCES.md';
      const path = base + ':polar/' + name;
      // Preserve exact bytes using raw output, including its final newline.
      if (git('ls-tree', base, 'polar/' + name)) {
        const raw = execFileSync('git', ['-C',repo,'show',path], {env,stdio:['ignore','pipe','pipe']});
        await writeFile(join(target,name), raw);
      }
    }
    // The builder leaves this receipt beside the output, never in the tree.
    // Recompute freshness and bind every indexed file to this exact attempt.
    const receipt = JSON.parse(await readFile(join(source,'..','polar-osm.json'),'utf8'));
    const days = Number(env.POLAR_OSM_MAX_AGE_DAYS || 28);
    const osm = summarizePolarOsm(receipt.inputs, days, Date.now(), publishedPolarOsm(repo,base));
    if (receipt.days !== days || !isDeepStrictEqual(receipt.files, staged.files) ||
        Object.entries(osm).some(([key,value]) => receipt[key] !== value)) {
      throw new Error('Polar OSM evidence does not match the candidate');
    }
    git('read-tree','--empty');
    git('--work-tree=' + temp,'add','-f','--',target);
    const tree = git('write-tree');
    if (tree === git('rev-parse',base+'^{tree}')) return {changed:false, commit:base, tree, osm};
    const commit = git('commit-tree',tree,'-p',base,
      '-m','Publish complete independent polar caps',
      '-m','Builder commit: ' + builder + '\nBoth caps verified. No stale-source fallback was used.\n' +
      'Polar OSM: ' + JSON.stringify(osm),
      '-m','Polar-OSM-Inputs: ' + JSON.stringify(receipt.inputs));
    return {changed:true,commit,tree,osm};
  } finally { await rm(temp,{recursive:true,force:true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [repo,base,source,builder,log] = process.argv.slice(2);
  console.log(JSON.stringify(await commitPolarGeneration(repo,base,source,builder,log)));
}
