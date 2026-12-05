// Prepare one working copy with the #330 selection plus the pinned importer's
// extra selectors. This never modifies the scheduled national extract.
import {createReadStream} from 'node:fs';
import {readFile, writeFile, mkdtemp, rm, stat, rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join, dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {expressionsFile} from '../extract-filter.mjs';

const [input, pinPath, importer, output] = process.argv.slice(2);
const pin = JSON.parse(await readFile(pinPath));
const hash = createHash('sha256');
for await (const chunk of createReadStream(input)) hash.update(chunk);
if ((await stat(input)).size !== pin.bytes || hash.digest('hex') !== pin.sha256)
  throw new Error('Pilot input size/checksum mismatch');
const stage = await mkdtemp(join(dirname(output),'.rail-prepare-'));
try {
  const extra = await readFile(join(importer,'import/osmium-tags-filter'),'utf8');
  const filter = [...new Set((expressionsFile()+extra).split('\n').filter(Boolean))].join('\n')+'\n';
  const expressions = join(stage,'expressions');
  await writeFile(expressions,filter);
  const file = join(stage,'working.osm.pbf');
  execFileSync('osmium',['tags-filter',input,'-e',expressions,'-o',file],{stdio:'inherit'});
  execFileSync('osmium',['check-refs',file],{stdio:'inherit'});
  await rename(file,output);
  console.log('Filter SHA-256',createHash('sha256').update(filter).digest('hex'));
} finally { await rm(stage,{recursive:true,force:true}); }
