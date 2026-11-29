import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkPolarFiles, POLAR_CAPS} from './polar-publication.mjs';
import {POLAR_SATELLITE, validatePolarSatellite} from './polar-satellite.mjs';

// A polar-only build must not redownload immutable NASA imagery or pick up
// different unreviewed imagery from a runner cache. Validate the complete
// previous pair and both declared images before modifying the raw cache.
export async function seedPolarImagery(published, cache) {
  await checkPolarFiles(published);
  const images = await Promise.all(POLAR_CAPS.map(async cap => {
    const index = JSON.parse(await readFile(join(published, cap + '-index.json'), 'utf8'));
    if (!index.satellite) throw new Error('The independent pilot requires published imagery for the ' + cap + ' cap');
    if (Object.keys(POLAR_SATELLITE).some(key => index.satellite[key] !== POLAR_SATELLITE[key]) ||
        index.satellite.projection !== (cap === 'north' ? 'EPSG:3413' : 'EPSG:3031')) {
      throw new Error('Unexpected published satellite provenance for the ' + cap + ' cap');
    }
    return validatePolarSatellite(await readFile(join(published, cap + '-satellite.jpg')));
  }));
  await mkdir(cache, {recursive:true});
  for (const [index, cap] of POLAR_CAPS.entries()) {
    const file = join(cache, 'polar-blue-marble-v1-' + cap + '.jpg');
    await writeFile(file, images[index]);
  }
  return [...POLAR_CAPS];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [published, cache] = process.argv.slice(2);
  if (!published || !cache) throw new Error('Pass the published polar pair and disposable cache paths');
  const seeded = await seedPolarImagery(published, cache);
  console.log('Seeded exact published imagery:', seeded.join(', '));
}
