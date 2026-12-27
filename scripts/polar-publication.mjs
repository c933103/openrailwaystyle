// Publication check shared by the polar builder and the lifecycle extract.
import {mkdtemp, readFile, rename, rm, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

// build-polar.mjs publishes the two caps together. Each cap's index names
// what the viewer loads: the relief and features files always; each contour
// band's tiles ({cap}-{units}-{band position}-{key}.json), the Carto detail
// tiles ({cap}-carto-{key}.json), and the depth and satellite images when
// the index describes them (satellite imagery is optional in build-polar,
// and its SHA-256 is in the index). Every one must be a nonempty file, or
// the caps are not complete and are not used.
export const POLAR_CAPS = ['north', 'south'];
export function polarFiles(cap, index) {
  if (index?.cap !== cap) throw new Error(`The ${cap} polar index names cap ${JSON.stringify(index?.cap)}`);
  const files = [`${cap}-index.json`, `${cap}-relief.png`, `${cap}-features.json`];
  for (const units of ['metric', 'imperial']) {
    const bands = index.units?.[units];
    if (!Array.isArray(bands) || !bands.length) throw new Error(`The ${cap} polar index has no ${units} contour bands`);
    bands.forEach((band, position) => {
      if (!Array.isArray(band?.tiles)) throw new Error(`The ${cap} polar index's ${units} band ${position} lists no tiles`);
      for (const key of band.tiles) files.push(`${cap}-${units}-${position}-${key}.json`);
    });
  }
  if (!Array.isArray(index.carto?.tiles)) throw new Error(`The ${cap} polar index lists no Carto tiles`);
  for (const key of index.carto.tiles) files.push(`${cap}-carto-${key}.json`);
  if (index.depth) files.push(`${cap}-depth.png`);
  if (index.satellite) files.push(`${cap}-satellite.jpg`);
  return files;
}
export async function checkPolarFiles(dir) {
  let count = 0;
  for (const cap of POLAR_CAPS) {
    let index;
    try { index = JSON.parse(await readFile(join(dir, `${cap}-index.json`), 'utf8')); }
    catch (error) { throw new Error(`The polar caps in ${dir} lack a readable ${cap}-index.json: ${error.message}`); }
    for (const name of polarFiles(cap, index)) {
      let info;
      try { info = await stat(join(dir, name)); } catch { throw new Error(`The polar caps in ${dir} lack ${name}, which the ${cap} index needs`); }
      if (!info.isFile() || info.size === 0) throw new Error(`The polar caps' ${name} is empty or not a file`);
      count++;
    }
    if (index.satellite) {
      const digest = createHash('sha256').update(await readFile(join(dir, `${cap}-satellite.jpg`))).digest('hex');
      if (digest !== index.satellite.sha256) throw new Error(`The polar caps' ${cap}-satellite.jpg does not match its index's SHA-256`);
    }
  }
  return count;
}

// The builder writes sibling directories on one filesystem. Reject a
// partial build before touching the previous complete pair.
export async function promoteCheckedPolar(staging, target) {
  const count = await checkPolarFiles(staging);
  const backup = await mkdtemp(target + '.previous-');
  const previous = join(backup, 'pair');
  let moved = false;
  try {
    try { await rename(target, previous); moved = true; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    await rename(staging, target);
  } catch (error) {
    // If rollback itself fails, leave the original pair in the backup.
    if (moved) await rename(previous, target);
    await rm(backup, {recursive:true, force:true});
    throw error;
  }
  await rm(backup, {recursive:true, force:true});
  return count;
}
