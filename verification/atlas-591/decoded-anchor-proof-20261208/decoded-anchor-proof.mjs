// Evaluation only. This gate MUST receive the visible rail selection from
// the trusted local packaged source, not accept provenance from a remote
// tile URL, a requested-but-not-painted tile, or an arbitrary feature.
import {flatVectorTile} from '../../../styles/flat-vector.mjs';
import {readTile} from '../../../styles/tile-labels.mjs';

export const stationLayer = 'standard_railway_text_stations';
export const lineLayer = 'railway_line_high';
const validRevision = value => Number.isSafeInteger(value) && value>0;
const typed = (value, type) => typeof value==='string' && new RegExp('^'+type+'-[1-9]\\d*$').test(value);
const generation = value => typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const revision = (record, id) => Object.hasOwn(record??{},id) ? record[id] : undefined;
const point = p => [p.x,p.y];
const same = (a,b) => a?.length===2 && b?.length===2 && a[0]===b[0] && a[1]===b[1];

function decode(tile, layer, renderer) {
  if(renderer==='canvas') return flatVectorTile(tile).layer(layer);
  if(renderer!=='webgl') throw Error('Unknown renderer');
  const native=readTile(tile,[layer]).layers[layer];
  return Array.from({length:native?.length??0},(_,i)=>{
    const f=native.feature(i);
    return {id:f.id,type:f.type,properties:f.properties,extent:f.extent,paths:f.loadGeometry()};
  });
}
function encodePoint(c, {z,x,y}, extent) {
  if(!Array.isArray(c)||c.length!==2||!c.every(Number.isFinite)||Math.abs(c[0])>180||Math.abs(c[1])>85.051129
    ||!Number.isInteger(extent)||extent<=0||extent>65536) return null;
  const n=2**z, radians=c[1]*Math.PI/180;
  const ux=n*(c[0]+180)/360-x, uy=n*(1-Math.asinh(Math.tan(radians))/Math.PI)/2-y;
  if(ux<0||ux>=1||uy<0||uy>=1)return null;
  const q=[Math.round(extent*ux),Math.round(extent*uy)];
  return q.every(value=>value<extent)?q:null; // clipped seam: do not claim a match in either tile
}

export function selectDecodedAnchor({renderer,key,expected,stationTile,painted,anchor}) {
  const readStation=()=>decode(stationTile,stationLayer,renderer)
    .filter(f=>f.type===1 && f.properties.id===key && f.paths.length===1 && f.paths[0].length===1);
  let matches;
  try{matches=readStation();}catch{return null;}
  if(matches.length!==1)return null; // caller keeps the ordinary unmodified source path
  const source=matches[0], original=point(source.paths[0][0]);
  const result=(reason,display=original)=>({reason,display,source,original});
  const coordinates=expected?.tile;
  if(!anchor || !typed(key,'(?:node|way|relation)') || anchor.id!==key
    || !validRevision(anchor.stationVersion) || !validRevision(anchor.stopVersion)
    || !typed(anchor.stop,'node') || !Array.isArray(anchor.ways)
    || !coordinates || !Number.isInteger(coordinates.z)||coordinates.z<0||coordinates.z>24
    || ![coordinates.x,coordinates.y].every(value=>Number.isInteger(value)&&value>=0&&value<2**coordinates.z)
    || !generation(expected.assembly)||!generation(expected.stationSha256)
    || expected.assembly!==anchor.assembly||expected.stationSha256!==anchor.stationSha256
    || source.properties.atlas_assembly!==expected.assembly
    || source.properties.atlas_snapshot!==expected.stationSha256
    || source.properties.atlas_station_version!==anchor.stationVersion) return result('unbound-station');
  if(!painted||painted.assembly!==expected.assembly||painted.tile?.z!==coordinates.z
    || painted.tile.x!==coordinates.x||painted.tile.y!==coordinates.y)
    return result('unmatched-visible-tile');
  const display=encodePoint(anchor.coordinates,coordinates,source.extent);
  if(!display)return result('tile-seam-or-coordinate');
  let rails;
  try{rails=decode(painted.bytes,lineLayer,renderer);}catch{return result('invalid-visible-tile');}
  for(const f of rails){
    const p=f.properties, way=p.id, v=revision(anchor.wayVersions,way);
    if(f.type!==2||!typed(way,'way')||!anchor.ways.includes(way)||!validRevision(v)
      ||p.atlas_assembly!==expected.assembly||p.atlas_way_version!==v
      ||p.atlas_stop_id!==anchor.stop||p.atlas_stop_version!==anchor.stopVersion)continue;
    const vertex=encodePoint(anchor.coordinates,coordinates,f.extent);
    if(!vertex || display.some((q,i)=>q*f.extent!==vertex[i]*source.extent))continue;
    if(f.paths.some(path=>path.some((p,i)=>same(point(p),vertex)
      && ((i>0&&!same(point(path[i-1]),vertex)) || (i+1<path.length&&!same(point(path[i+1]),vertex))))))
      return result('verified-protected-vertex',display);
  }
  return result('no-protected-visible-vertex');
}
