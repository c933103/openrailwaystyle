// Check the full mapping path from the OSM element, through an encoded
// station tile, to stop selection. No external stop lookups in these tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import {gunzipSync} from 'node:zlib';
import {VectorTile} from '@mapbox/vector-tile';
import Pbf from 'pbf';
import {decodeBundle} from '../styles/tile-bundles.mjs';
import {stationPoint,stationOverviewData,STATION_TILE_LAYER} from '../scripts/station-overview.mjs';
import {pickStops,stationStopLabels} from '../styles/departures.mjs';

const base={type:'node',id:1,version:1,lat:50.7678,lon:6.0915};
const tags={railway:'station',name:'Aachen Hauptbahnhof',official_name:'Aachen Hbf',uic_name:'Aachen Hbf','addr:country':'DE'};
const tile=(stationTags=tags)=>{
  const r=stationPoint({...base,tags:stationTags});
  const {archives}=stationOverviewData([r]);
  const evidence=[];
  for (const bytes of archives.values()) for (const data of decodeBundle(gunzipSync(bytes)).values()) {
    const layer=new VectorTile(new Pbf(data)).layers[STATION_TILE_LAYER];
    for (let i=0;i<layer.length;i++) evidence.push({...layer.feature(i).properties});
  }
  assert.ok(evidence.length >= 5);
  for(const e of evidence)assert.deepEqual(e,evidence[0]);
  return evidence[0];
};
const stop=(name,id,delta=0,modes=['REGIONAL_RAIL'])=>({type:'STOP',id,name,lat:base.lat+delta,lon:base.lon,modes});
const ids=(fields,candidates,station='train')=>pickStops(candidates,
  {lat:base.lat,lon:base.lon,names:[fields.name],station,exactNames:stationStopLabels(fields)}).map(s=>s.id);

test('station tiles retain a bounded distinct official or UIC label and explicit country for the board',()=>{
  const p=tile();
  assert.equal(p.name,tags.name);
  assert.equal(p.official_name,'Aachen Hbf');
  assert.equal(p['addr:country'],'DE');
  assert.deepEqual(stationStopLabels(p),['Aachen Hauptbahnhof (DE)','Aachen Hbf','Aachen Hbf (DE)']);
  const options=[stop('Aachen Hbf (BE)','neighbour'),stop('Aachen Hbf (DE)','mapped',.0001)];
  assert.deepEqual(ids(p,options),['mapped']);
  assert.deepEqual(ids({name:p.name},options),['neighbour','mapped']);
  assert.deepEqual(ids({...p,'addr:country':'NL'},options),['neighbour','mapped']);
  assert.deepEqual(ids({...p,official_name:undefined,uic_name:undefined},options),['neighbour','mapped']);
});

test('supplementary evidence does not drop qualifiers, platforms, city suffixes or other modes',()=>{
  const p=tile({railway:'halt',name:'West Port',uic_name:'Port (West)',official_name:'Pier 1','addr:country':'GB'});
  assert.equal(p.uic_name,'Port (West)');
  const near=stop('Harbour','nearby');
  for(const label of ['Port','Port West','Port (West) (NL)','Port (West) (gb)','Port (West) (GB) Platform 2',
    'West Port (North)','Pier 11','Pier 1-2','Port (East) (GB)']) {
    assert.deepEqual(ids(p,[near,stop(label,'other',.0006)]),['nearby','other'],label);
  }
  assert.deepEqual(ids(p,[near,stop('Pier 1','tram',.0006,['TRAM'])]),['nearby','tram']);
  assert.deepEqual(ids(p,[near,stop('Pier 1','tram',.0006,['TRAM'])],'tram'),['tram']);
  assert.deepEqual(ids(p,[near,stop('Pier 1','bus',.0006,['BUS']),stop('Port (West) (GB)','far',.005)]),['nearby']);
  assert.deepEqual(ids(p,[near,stop('Pier 1','second',.0006),stop('West Port','first',.0007)]),['first','second']);
  assert.deepEqual(ids(p,[near,stop('Port (West) (GB)','second',.0006)]),['second']);
});

test('station evidence separates station spellings from punctuation, UIC identifiers and organisations',()=>{
  const input={railway:'station',name:'River',official_name:'.',uic_name:'5314477',uic_ref:'5314477'};
  for(const extra of [{},{uic_ref:'8012259'},{uic_name:'５３１４４７７'},
    {uic_name:'MBGU','railway:ref':'MBGU'},
    {uic_name:'東日本旅客鉄道',operator:'西日本旅客鉄道; 東日本旅客鉄道'},
    {uic_name:'A Co',network:'A Co'},{uic_name:'ED.42',uic_ref:'ED.42'}]){
    const point=tile({...input,...extra});
    assert.equal(point.uic_name,undefined);
    assert.equal(point.official_name,undefined);
    assert.deepEqual(stationStopLabels(point),[]);
  }
  // A generic ref can itself be a full station spelling. A number in
  // an otherwise meaningful name is not a reason to drop it either.
  const p=tile({...input,uic_name:'West River',ref:'West River',official_name:'42nd Street'});
  assert.deepEqual(stationStopLabels(p),['42nd Street','West River']);
});

test('a clipped or multi-value map title cannot manufacture a country-qualified match',()=>{
  for (const name of ['A'.repeat(256),'B'.repeat(257),'South;West','A\nB','   ']){
    const p=tile({railway:'station',name,'addr:country':'DE',uic_name:'Alternative'});
    assert.deepEqual(stationStopLabels(p),['Alternative','Alternative (DE)']);
  }
  const exact=tile({railway:'station',name:'A'.repeat(255),'addr:country':'DE'});
  assert.deepEqual(stationStopLabels(exact),['A'.repeat(255)+' (DE)']);
});

test('no qualifier synthesis from mixed codes, guessed addresses, truncated aliases or multi-values',()=>{
  for(const country of ['de','DE;AT','Germany',' DE','D','ZZ','EU','UK','DD','XK','ZZZ',null]) {
    const p=tile({...tags,'addr:country':country,official_name:'x'.repeat(257),uic_name:'Aachen;Aachen Hbf'});
    assert.deepEqual(stationStopLabels(p),[]);
    assert.equal(p.uic_name,undefined);
    assert.equal(p.official_name,undefined);
    assert.equal(p['addr:country'],undefined);
  }
  const codes=tile({...tags,'is_in:country_code':'BE'});
  assert.deepEqual(stationStopLabels(codes),['Aachen Hbf']);
  const old=tile({railway:'station',name:'Central',old_name:'West',short_name:'C',operator:'DE',ref:'DE',official_name:'Central'});
  assert.deepEqual(stationStopLabels(old),[]);
  assert.deepEqual(ids(old,[stop('Central (DE)','other'),stop('Nearest','nearby',.0002)]),['other','nearby']);
});
