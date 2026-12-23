import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url)),repo=resolve(process.argv[2]??'.');
const require=createRequire(repo+'/package.json'),{build}=require('esbuild');
await build({stdin:{contents:(await readFile(here+'/mounted-anchor-fixture.mjs','utf8')).replaceAll('__EVIDENCE_DIR__',here),resolveDir:repo},format:'esm',bundle:true,platform:'browser',outfile:here+'/mounted.js',logLevel:'warning'});
