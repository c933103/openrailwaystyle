import {readFile,writeFile,realpath} from 'node:fs/promises';
import {build} from 'esbuild';
import assert from 'node:assert/strict';
const dir=await realpath('node_modules/maplibre-gl/src');
const mode=process.argv[2]||'old';
const patch=mode!=='old';
const sourceRel='source/vector_tile_source.ts';
function swap(text,a,b){
 assert.equal(text.split(a).length-1,1,'pinned source site moved: '+a);
 return text.replace(a,b);
}
const plugin={name:'fixture-source-edit',setup(b){
 if(!patch)return;
 b.onLoad({filter:/\/vector_tile_source\.ts$/},async ({path})=>{
  assert.equal(path,dir+'/'+sourceRel);
  let s=await readFile(path,'utf8');
  s=swap(s,'        params.request.collectResourceTiming','        if (tile.aborted) return;\n        params.request.collectResourceTiming');
  s=swap(s,'        tile.abortController = new AbortController();\n        try {','        const atlas = globalThis.__atlasFixtureDemand;\n        const selectedRequest = params.overzoomParameters?.overzoomRequest ?? params.request;\n        const lease = /^atlas(?:rail|text):\\/\\//.test(selectedRequest.url) ? atlas.begin(tile) : null;\n        if (lease) Object.assign(selectedRequest, lease);\n        tile.abortController = new AbortController();\n        try {');
  s=swap(s,'            this._afterTileLoadWorkerResponse(tile, null);\n        }','            this._afterTileLoadWorkerResponse(tile, null);\n        } finally {\n            if (lease) atlas.finish(tile, lease);\n        }');
  s=swap(s,'    async abortTile(tile: Tile): Promise<void> {','    async abortTile(tile: Tile): Promise<void> {\n        globalThis.__atlasFixtureDemand.retire(tile);');
  if (mode==='evict' || mode==='gen') {
   s=swap(s,'    async unloadTile(tile: Tile): Promise<void> {','    async unloadTile(tile: Tile): Promise<void> {\n        const atlas = globalThis.__atlasFixtureDemand;\n        if (atlas.evict(tile)) tile.aborted = true;');
   s=swap(s,'        const selectedRequest = params.overzoomParameters?.overzoomRequest ?? params.request;','        const selectedRequest = params.overzoomParameters?.overzoomRequest ?? params.request;\n        if (atlas.evicted(tile) && /^atlas(?:rail|text):\\/\\//.test(selectedRequest.url)) return;');
  }
  if (mode==='gen') {
   s=swap(s,'        tile.abortController = new AbortController();\n        try {','        const requestController = new AbortController();\n        tile.abortController = requestController;\n        if (lease) atlas.attach(lease, requestController);\n        try {');
   s=swap(s,'tile.actor.sendAsync({type: messageType, data: params}, tile.abortController);','tile.actor.sendAsync({type: messageType, data: params}, requestController);');
   s=s.replaceAll('            delete tile.abortController;\n\n            if (tile.aborted) {','            if (tile.abortController === requestController) delete tile.abortController;\n\n            if (tile.aborted || (lease && !atlas.current(tile, lease))) {');
   assert.equal(s.split('!atlas.current(tile, lease)').length,3);
  }
  return {contents:s,loader:'ts',resolveDir:dir+'/source'};
 });
}};
const pkg=JSON.parse(await readFile('node_modules/maplibre-gl/package.json','utf8'));
assert.equal(pkg.version,'5.24.0');
const main=`
 export {Actor} from './util/actor';
 export {VectorTileSource} from './source/vector_tile_source';
 export {TileManager} from './tile/tile_manager';
 export {TileCache} from './tile/tile_cache';
 export {OverscaledTileID} from './tile/tile_id';
 export {MessageType} from './util/actor_messages';
 export {getArrayBuffer, GLOBAL_DISPATCHER_ID} from './util/ajax';
`;
const result=await build({stdin:{contents:main,loader:'ts',resolveDir:dir},bundle:true,write:false,format:'iife',globalName:'fixtureMapLibre',platform:'browser',plugins:[plugin]});
await writeFile(new URL('fixture-'+mode+'.js',import.meta.url),result.outputFiles[0].text);
