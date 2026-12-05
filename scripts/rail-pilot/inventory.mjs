// Print the deployed-style contract, including layers which share an endpoint.
// Supply a saved deployed world.style.json to compare it with the candidate.
import {readFile} from 'node:fs/promises';
import {RAIL_COMPOSITE_PATHS} from '../../styles/rail-source-catalog.mjs';
import {SOURCE_CONTRACTS} from '../style/source-contract.mjs';

const style = JSON.parse(await readFile(process.argv[2] || 'styles/world.style.json'));
const inventory = Object.entries(style.sources).filter(([, source]) =>
  source.url?.startsWith('https://openrailwaymap.app/')).map(([source, def]) => {
  const url = new URL(def.url), endpoint = url.pathname.slice(1);
  return {source, endpoint, physical:RAIL_COMPOSITE_PATHS[endpoint] || endpoint,
    zoom:[def.minzoom, def.maxzoom], overrides:url.hash.slice(1),
    fields:SOURCE_CONTRACTS[source], layers:style.layers.filter(l => l.source === source)
      .map(l => ({id:l.id, type:l.type, layer:l['source-layer'], min:l.minzoom ?? 0,
        max:l.maxzoom ?? 24, views:l.metadata?.['atlas:views'], settings:l.metadata?.['atlas:settings']}))};
});
console.log(JSON.stringify(inventory, null, 2));
