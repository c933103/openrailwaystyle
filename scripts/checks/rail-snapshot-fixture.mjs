// Fully synthetic. Deliberately leave the basemap and station dot source
// empty so a passing map needs the detailed railway data.
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import geojsonvt from 'geojson-vt';
import encode from 'vt-pbf';
import {encodeBundle} from '../../styles/tile-bundles.mjs';

export const center = [101.6869,3.1335];
export const linePoint = [center[0],center[1]+0.0025];
export const xyz = ([lon,lat],z)=>{
  const n=2**z;
  return [z,Math.floor((lon+180)*n/360),Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*n/2)];
};

export function railwayFixture() {
  const [lon,lat]=center, [z,x,y]=xyz(center,10);
  const extent=4096*1024;
  const feature=(type,coordinates,properties)=>({type:'Feature',geometry:{type,coordinates},properties});
  const point=(properties,at=center)=>feature('Point',at,properties);
  const line=(dx,properties)=>feature('LineString',[[lon+dx,lat-.016],[lon+dx,lat+.016]],properties);
  const track={feature:'rail',state:'present',usage:'main',maxspeed:120,gaugeint0:1435,
    gauge0:'1435',electrification_state:'electrified',voltage:25000,frequency:50,owner:'Fixture Rail'};
  const station={id:'node-1-train-train-station',name:'Stesen Ujian','name:en':'Atlas Test Station',
    feature:'station',state:'present',station:'train',station_size:'large'};
  const area=[[lon-.0006,lat-.001],[lon+.0006,lat-.001],[lon+.0006,lat+.001],[lon-.0006,lat+.001],[lon-.0006,lat-.001]];
  const dataset={
    railway_line_high:[line(0,{...track,id:'10-0'}),line(.000055,{...track,id:'11-0'}),
      line(-.004,{...track,id:'12-0',service:'siding'})],
    standard_railway_text_stations:[point(station)],
    standard_railway_grouped_station_areas:[feature('Polygon',[area],{id:30})],
    standard_station_entrances:[point({id:31,label:'East'})],
    standard_railway_platforms:[line(.00003,{id:'way-40',feature:'platform',ref:'5'})],
    standard_railway_platform_edges:[line(.00002,{id:41,ref:'5',length:322.4})],
    railway_signals:[point({id:50,ref:'J20',category0:'main',deactivated0:true})],
    electrification_substation:[point({id:51,name:'Test substation'})],
    electrification_catenary:[point({id:52,feature:'mast'})],
    points_of_interest:[point({id:53,type:'level_crossing'})],
  };
  const layers=Object.fromEntries(Object.entries(dataset).map(([name,features])=>{
    const index=geojsonvt({type:'FeatureCollection',features},{indexMaxZoom:0,maxZoom:z,tolerance:0,extent});
    return [name,index.getTile(z,x,y)];
  }));
  const parent=encode.fromGeojsonVt(layers,{version:2,extent});
  const objects=new Map(), key=[z,x,y].join('/');
  const add=data=>{
    const bytes=gzipSync(data);
    const digest=createHash('sha256').update(bytes).digest('hex');
    objects.set(digest,bytes);
    return digest;
  };
  const pack=add(encodeBundle([[key,parent]]));
  const directory=add(JSON.stringify({files:[pack],tiles:{['detail/'+key]:0}}));
  const region=[x>>5,y>>5].join('-');
  const manifest={format:'atlas-rail-1',world:true,revision:'a'.repeat(40),regionCount:2,
    fromUTC:'2026-01-01T00:00:00Z',throughUTC:'2026-01-02T00:00:00Z',
    source:'20260102T000000Z-123',tileCount:2,packCount:2,
    regions:{[region]:directory,overview:add(JSON.stringify({files:[add(encodeBundle([['0/0/0',
      encode.fromGeojsonVt({standard_railway_line_low:{features:[{type:2,geometry:[[[1,1],[100,100]]],tags:{id:'1-0'}}]}},
        {version:2,extent:4096})]]))],tiles:{'standard/0/0/0':0}}))}};
  return {manifest,parent,objects,pack,directory,region};
}
