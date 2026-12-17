// Run from this directory with the two externally prepared fixture files.
// Nothing in the renderer or these checks fetches a live map provider.
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {strict as assert} from 'node:assert';

const [ttc, rare] = process.argv.slice(2);
if (!ttc || !rare) throw Error('Usage: node setup.mjs <Unicode Sans Regular 0.111 TTC> <Jigmo 313.woff2>');
const root = resolve(process.env.ATLAS_PROJECT || '../..');
mkdirSync('evidence', {recursive:true});
const faces = execFileSync(process.env.PYTHON || 'python3',['prepare.py',ttc,rare]);
writeFileSync('evidence/faces.json',faces);
const build = execFileSync(process.execPath,['build.mjs']);
assert.equal(JSON.parse(build).candidate,'eb719501406470a9ecc2c89b2bf6154696a7751307d7a778ef8d6d37e60e24a8');
writeFileSync('evidence/build.json',build);
writeFileSync('evidence/audit.json',execFileSync(process.execPath,['audit.mjs']));
const {rows,center}=await import('./server.mjs');
writeFileSync('generated/data.json',JSON.stringify({center,pairs:rows(),bare:rows('bare'),single:rows('single')}));
for(const r of ['SC','TC']) copyFileSync(root+'/styles/fonts/atlas-cjk-'+r.toLowerCase()+'-v1.woff2','generated/'+r+'.woff2');
copyFileSync(root+'/styles/vendor/maplibre-gl-5.24.0.css','generated/map.css');
console.log('Built Atlas.12 IVS candidate and checked font coverage. Run python3 demo.py for the loopback demo.');
