import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createInspectorRows, createFeatureInspector, inspectionChoices, objectSelector, orderTrackHits, trackChoices, trackSelector, serviceChoices, serviceRelations, serviceSelector} from '../styles/feature-inspector.mjs';
import {renderLegendUI} from '../styles/legend-ui.mjs';

function ui() {
  const dom = new JSDOM('<div id="legend"></div><section id="details"><div id="detail-content"></div></section>');
  const document = dom.window.document, $ = id => document.getElementById(id);
  const textNode = (tag, value, className) => {
    const node = document.createElement(tag); node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  return {dom, document, $, textNode, ...createInspectorRows(textNode)};
}

test('service choices keep conflicting observations but never mix layer hits or infer segment sources', () => {
  const f = ui();
  try {
    const service = fields => ({
      layer:{id:'service-routes'}, properties:{id:'relation-2', name:'<img>', group_relation_ids:'[2,7]', segment_relation_ids:'[7]', ...fields},
    });
    const a = service({frequency_until:2, frequency_am:1});
    const copy = service({atlas_han:'cjkv', frequency_am:1, frequency_until:2, atlas_zh:'cn'});
    const updated = service({frequency_until:7, frequency_am:1});
    const rate = service({frequency_until:2, frequency_am:0});
    const station = {layer:{id:'station-detail-large-names'}, properties:{name:'Station'}};
    assert.deepEqual(serviceChoices([station,a,rate]),[]);
    assert.deepEqual(serviceChoices([a,copy,station]),[]);
    assert.deepEqual(serviceChoices([a,station,updated,copy,rate]),[a,updated,rate]);
    assert.deepEqual(serviceRelations(a.properties),{group:[2,7],segment:[7],representative:2});
    for(const bad of [{id:'relation-7'}, {segment_relation_ids:'[]'}, {segment_relation_ids:'[0]'},
        {segment_relation_ids:'[9]'}, {segment_relation_ids:'[7.5]'}, {segment_relation_ids:'["7"]'},
        {group_relation_ids:'[2,7,9007199254740993]'}, {group_relation_ids:null}, {segment_relation_ids:undefined}]) {
      assert.equal(serviceRelations(service(bad).properties), null);
    }
    const legacy = service({segment_relation_ids:'not a list'});
    const long = service({group_relation_ids:'[2,7,8,9,10]', segment_relation_ids:'[8,7,9,10,8]'});
    let selected;
    const label=serviceSelector(f.document,[a,updated,legacy,long],updated,'local',x=>{selected=x;});
    const select=label.querySelector('select');
    assert.equal(select.labels[0],label);
    assert.equal(select.selectedIndex,1);
    assert.equal(label.querySelector('img'),null);
    assert.match(select.options[0].textContent,/Relation 7/);
    assert.notEqual(select.options[0].textContent,select.options[1].textContent);
    assert.match(select.options[2].textContent,/Segment sources unavailable/);
    assert.match(select.options[3].textContent,/Relations 7, 8, 9 \+1/);
    select.selectedIndex=3;select.dispatchEvent(new f.dom.window.Event('change'));
    assert.equal(selected,long);
  } finally {f.dom.window.close();}
});

test('mixed inspection keeps one choice per object, role, lifecycle state and service observation', () => {
  const f = ui();
  try {
    const crossing = {source:'crossingsDetail', sourceLayer:'level_crossings', id:47,
      layer:{id:'infrastructure-crossing-marks'}, properties:{kind:'road'}};
    const track = {source:'railway', layer:{id:'infrastructure-tracks'}, properties:{osm_id:47, name:'<Track>'}};
    const former = {...track, properties:{...track.properties, state:'disused'}};
    const signal = {source:'railwaySignals', layer:{id:'infrastructure-signal-points'}, properties:{id:47}};
    const entrance = {source:'stationEntrances', layer:{id:'infrastructure-entrance-points'}, properties:{id:47}};
    const power = {source:'electricCatenary', layer:{id:'energy-masts'}, properties:{id:'47-mast'}};
    const route = {source:'serviceRoutes', layer:{id:'service-routes'}, properties:{id:47, ref:'Local', frequency_am:2}};
    const other = {...route, properties:{...route.properties, frequency_am:3}};
    const copy = {...route, properties:{...route.properties, atlas_zh:'cn'}};
    const marker = {...crossing, layer:{id:'infrastructure-crossing-dots'}};
    const list = inspectionChoices([crossing, marker, signal, entrance, power, track, {...track}, former, route, copy, other]);
    assert.deepEqual(list, {kind:'Object', choices:[crossing, signal, entrance, power, track, former, route, other]});
    assert.equal(inspectionChoices([marker, crossing]), null);
    assert.equal(inspectionChoices([track, former]).kind, 'Track');
    assert.equal(inspectionChoices([route, copy, other]).kind, 'Service');
    let selected;
    const label = objectSelector(f.document, list.choices, signal, 'en', next => { selected = next; });
    const select = label.querySelector('select');
    assert.equal(label.control, select);
    assert.match(label.textContent, /^Objects here \(8\)/);
    assert.equal(select.selectedIndex, 1);
    assert.match(select.options[0].text, /Crossing · node 47/);
    assert.match(select.options[4].text, /Track · <Track> · Way 47/);
    assert.equal(select.querySelector('track'), null);
    select.selectedIndex = 4;
    select.dispatchEvent(new f.dom.window.Event('change'));
    assert.equal(selected, track);
  } finally {f.dom.window.close();}
});

test('track ranking is stable across tile and layer order without displacing other objects', () => {
  const hit = (osm_id, distance, direct = true, state = 'present') => ({
    source:'railway', layer:{id:'infrastructure-tracks'}, properties:{osm_id, state}, direct, distance,
  });
  const a = hit(20, 1), b = hit(12, 1.001), far = hit(20, 3), inactive = hit(12, 1, true, 'disused');
  const tolerance = hit(55, 0.7, false), signal = {source:'railwaySignals', layer:{id:'infrastructure-signal-points'}, properties:{id:1}};
  for (const hits of [[far, a, b, inactive, tolerance], [tolerance, inactive, b, a, far]]) {
    hits.splice(1, 0, signal);
    const list = inspectionChoices(orderTrackHits(hits, f => f));
    assert.deepEqual(list.choices, [b, signal, a, inactive, tolerance]);
  }
  const overview = {...a, source:'control', layer:{id:'control-overview'}};
  assert.equal(inspectionChoices([a, overview]).choices.length, 2);
});

test('overlapping tracks preserve hit order, way identity, state and keyboard selection', () => {
  const f = ui();
  try {
    const hit=(osm_id,source='branchLines',id='infrastructure-branch-overview',state='present')=>({
      source, layer:{id}, properties:{osm_id,name:'<b>Line</b>', 'name:ja':'鉄道', state},
    });
    const first=hit(1672896), second=hit(22,'railway','infrastructure-tracks');
    const former=hit(22,'inactiveRegional','inactive-regional-disused','disused');
    const station=hit(1,'stations','station-detail-large-names');
    const service=hit(2,'serviceRoutes','service-routes');
    const context=hit(3,'openmaptiles','context-transport-bus-label');
    const crossing=hit(4,'levelCrossings','infrastructure-level-crossings');
    const hits=[first,hit(1672896),second,former,station,service,context,crossing,hit(undefined)];
    const choices=trackChoices(hits);
    assert.deepEqual(choices,[first,second,former]);
    for(const winner of [station,service,context,crossing,hit(undefined)])assert.deepEqual(trackChoices([winner,...hits]),[]);
    assert.deepEqual(trackChoices([]),[]);
    assert.deepEqual(trackChoices([first,hit(1672896)]),[]);
    const control=hit(23,'control','control-overview-system-2');
    assert.deepEqual(trackChoices([control,hit(23,'control','control-overview'),second]),[control,second]);
    const sameId=hit(23),mixed=trackChoices([control,sameId]);
    assert.deepEqual(mixed,[control,sameId]);
    const selector=trackSelector(f.document,mixed,control,'local',()=>{});
    assert.match(selector.querySelector('option').textContent,/Overview line/);
    assert.doesNotMatch(selector.querySelector('option').textContent,/Way 23/);
    assert.match(selector.querySelectorAll('option')[1].textContent,/Way 23/);
    let picked;
    const label=trackSelector(f.document,choices,second,'local',feature=>{picked=feature;});
    const select=label.querySelector('select');
    assert.ok(select.labels[0]===label);
    assert.equal(select.selectedIndex,1);
    assert.equal(label.querySelector('b'),null);
    assert.match(select.options[0].textContent,/1672896/);
    assert.match(select.options[2].textContent,/disused/);
    select.selectedIndex=2;
    select.dispatchEvent(new f.dom.window.Event('change'));
    assert.equal(picked,former);
    const translated=trackSelector(f.document,choices,picked,'ja',()=>{});
    assert.equal(translated.querySelector('select').selectedIndex,2);
    assert.match(translated.textContent,/鉄道/);
  } finally { f.dom.window.close(); }
});

test('inspector rows retain zero and render recorded markup as text', () => {
  const f = ui();
  try {
    const dl = f.document.createElement('dl');
    for (const value of [undefined, null, '']) f.row(dl, 'Omitted', value);
    f.row(dl, 'Zero', 0); f.row(dl, 'Recorded', '<img src=x onerror=alert(1)>');
    assert.deepEqual([...dl.querySelectorAll('dt')].map(n => n.textContent), ['Zero', 'Recorded']);
    assert.equal(dl.querySelector('dd').textContent, '0'); assert.equal(dl.querySelector('img'), null);
  } finally { f.dom.window.close(); }
});

test('legend redraw preserves displayed disclosures before queued toggle events', () => {
  const f = ui(), legendState = {help:false, service:false};
  try {
    const options = {...f, settings:{mode:'service', units:'metric'}, inView:[], legendState,
      serviceDataStatus:{state:'loading'}, periodCovered:() => false};
    renderLegendUI(options);
    f.$('legend').querySelector('details.legend-help').open = true;
    f.$('service-data-status').open = true;
    renderLegendUI(options);
    assert.equal(f.$('legend').querySelector('details.legend-help').open, true);
    assert.equal(f.$('service-data-status').open, true);
    options.settings.mode = 'infrastructure'; renderLegendUI(options);
    assert.equal(f.$('service-data-status'), null);
    options.settings.mode = 'service'; renderLegendUI(options);
    assert.equal(f.$('service-data-status').open, true);
  } finally { f.dom.window.close(); }
});

test('snapshot crossing text distinguishes CSV escaping, literal punctuation and equipment lists',async()=>{
  const f=ui();
  try{
    const inspector=createFeatureInspector({...f,settings:{language:'en'},osmLink:()=>{},
      signalSources:()=>[],getCurrentFeature:()=>null,crossingDataHasTags:async()=>true});
    const panel=f.$('detail-content');
    const inspect=properties=>{
      inspector.showInfrastructureContext({id:42,sourceLayer:'level_crossings',properties:{kind:'road',...properties}});
      return Object.fromEntries([...panel.querySelectorAll('dt')].map(dt=>[dt.textContent,dt.nextElementSibling.textContent]));
    };
    const first=inspect({ref:'"km 18,145"',name:'"St ""Anne""_1; 東"',description:'"a,\nb; c_1 <em>plain</em>"',
      'crossing:barrier':'half;double_half','crossing:light':'"red,amber"'});
    assert.equal(first.Reference,'km 18,145');
    assert.equal(first.Name,'St "Anne"_1; 東');
    assert.equal(first.Description,'a,\nb; c_1 <em>plain</em>');
    assert.equal(panel.querySelector('em'),null);
    assert.equal(first.Barriers,'half, double half');
    assert.equal(first.Lights,'red,amber');
    assert.equal(inspect({ref:'"""3,5"""'}).Reference,'"3,5"','decode just one field layer');
    assert.equal(inspect({name:'"literal"'}).Name,'"literal"');
    assert.equal(inspect({name:'"a,"b"'}).Name,'"a,"b"');
    assert.equal(inspect({name:'"a,b'}).Name,'"a,b');
    assert.equal(inspect({name:'Bridge_Lane;West'}).Name,'Bridge_Lane;West');
    assert.equal(inspect({ref:123}).Reference,undefined);
  }finally{f.dom.window.close();}
});

test('crossing associations are independent of display zoom, equipment and provider symbols', async () => {
  const f=ui();
  try {
    const inspector=createFeatureInspector({...f,settings:{language:'en'},osmLink:()=>{},
      signalSources:()=>[],getCurrentFeature:()=>null,crossingDataHasTags:async()=>true});
    const panel=f.$('detail-content');
    for(const [track_link,expected] of [
      ['track','Shares a node with mapped track'],
      ['mixed','Shares a node with mapped track and other railway features'],
      ['other','Only other railway features share this node'],
      ['unlinked','No railway way shares this node in the snapshot'],
      [undefined,'Unavailable in this snapshot'],['future','Unavailable in this snapshot'],
      ['constructor','Unavailable in this snapshot']]){
      for(const minor of [false,true]){
        inspector.showInfrastructureContext({id:42,sourceLayer:'level_crossings',
          properties:{kind:minor?'foot':'road',minor,track_link,'crossing:barrier':'half'}});
        assert.equal(panel.querySelector('dd').textContent,expected);
        assert.equal(panel.querySelector('h2').textContent,minor?'Pedestrian level crossing':'Road level crossing');
        assert.match(panel.textContent,/Barriershalf/);
        assert.equal(panel.textContent.includes('safe passage'),!expected.includes('Unavailable'));
      }
    }
    inspector.showInfrastructureContext({id:42,sourceLayer:'level_crossings',
      properties:{kind:'foot',track_link:'mixed',tags_unreadable:true}});
    assert.match(panel.textContent,/track and other railway features/);
    assert.match(panel.textContent,/tags could not be read/);
    inspector.showInfrastructureContext({id:42,sourceLayer:'level_crossings',
      properties:{kind:'road',track_link:'unlinked'}});
    await Promise.resolve();
    assert.match(panel.textContent,/No railway way shares/);
    assert.match(panel.textContent,/No equipment is tagged/);
    inspector.showInfrastructureContext({id:42,sourceLayer:'points_of_interest',
      properties:{feature:'general/light-barrier',track_link:'track'}});
    assert.match(panel.textContent,/Unavailable in this provider tile/);
    assert.match(panel.textContent,/Lights and barriers/);
    assert.doesNotMatch(panel.textContent,/Shares a node/);
    inspector.showInfrastructureContext({sourceLayer:'level_crossings',properties:{kind:'foot',minor:false}});
    assert.doesNotMatch(panel.textContent,/Railway link/);
  } finally { f.dom.window.close(); }
});

test('an overview dot uses the resolved node for the railway link', async () => {
  const f=ui();
  try {
    const selected={sourceLayer:'level_crossings',properties:{kind:'road'},clickLngLat:{lng:0,lat:0}};
    const inspector=createFeatureInspector({...f,settings:{language:'en'},osmLink:()=>{},
      signalSources:()=>[],getCurrentFeature:()=>selected,crossingDataHasTags:async()=>true,
      nearestCrossing:async()=>({id:12,properties:{kind:'foot',track_link:'other'}})});
    inspector.showInfrastructureContext(selected);
    await Promise.resolve();
    const panel=f.$('detail-content');
    assert.equal(panel.querySelector('h2').textContent,'Pedestrian level crossing');
    assert.equal(panel.querySelector('dd').textContent,'Only other railway features share this node');
  } finally { f.dom.window.close(); }
});

test('late crossing lookup cannot replace a different selected feature', async () => {
  const f = ui(); let resolve, selected;
  try {
    const inspector = createFeatureInspector({...f, settings:{language:'en'}, osmLink:() => {},
      signalSources:() => [], getCurrentFeature:() => selected,
      nearestCrossing:() => new Promise(done => {resolve = done;}), crossingDataHasTags:async () => true});
    selected = {sourceLayer:'level_crossings', properties:{}, clickLngLat:[0,0]};
    inspector.showInfrastructureContext(selected);
    selected = {source:'electricSubstations', properties:{ref:'Second selection'}};
    inspector.showPowerFacilityDetails(selected);
    resolve({id:1, properties:{kind:'foot'}});
    await Promise.resolve();
    assert.equal(f.$('detail-content').querySelector('h2').textContent, 'Second selection');
  } finally { f.dom.window.close(); }
});

test('Power separates network context and siding evidence from a railway supply claim',()=>{
  const f=ui();
  try{
    const inspector=createFeatureInspector({...f,settings:{language:'en'},osmLink:()=>{},signalSources:()=>[],getCurrentFeature:()=>null});
    for(const [tier,kind,role,heading] of [
      ['civil_network','generator','Civil network','ENERGY NETWORK'],
      ['rail_served','plant','Rail-related site','RAIL-RELATED SITE'],
      [undefined,'pipeline',null,'ENERGY NETWORK'],
      ['unrecognised','storage',null,'ENERGY NETWORK'],
      ['trackside','fuel','Trackside servicing','RAILWAY ENERGY SUPPLY'],
    ]){
      for(const source of ['energyNetworkOverview','energyNetworkContext','energyNetworkDetail']){
        inspector.showPowerFacilityDetails({source,properties:{supply_tier:tier,energy_kind:kind,name:'Example'}});
        const panel=f.$('detail-content');
        assert.equal(panel.querySelector('.eyebrow').textContent,heading,source+' '+tier);
        assert.equal(panel.querySelector('h2').textContent,'Example');
        if(role)assert.ok(panel.textContent.includes(role));
      }
    }
  }finally{f.dom.window.close();}
});

test('extracted Power UI retains energy context evidence and network legend',()=>{
 const f=ui();try{
  const settings={mode:'electrification',language:'en',units:'metric'};
  renderLegendUI({...f,settings,inView:[],legendState:{help:false,service:false},periodCovered:()=>false});
  assert.match(f.$('legend').textContent,/Fuel or gas pipeline/);
  assert.match(f.$('legend').textContent,/Explicit traction supply circuit/);
  const inspector=createFeatureInspector({...f,settings,osmLink:()=>{},signalSources:()=>[],getCurrentFeature:()=>null});
  inspector.showPowerFacilityDetails({source:'energyNetworkDetail',properties:{energy_kind:'battery_storage',supply_tier:'civil_network',siding_evidence:'Not recorded',power_state:'present',fuel:'hvo;diesel'}});
  const text=f.$('detail-content').textContent;assert.match(text,/battery storage/);assert.match(text,/Civil network/);assert.match(text,/Not recorded/);assert.match(text,/hvo;diesel/);
 }finally{f.dom.window.close();}
});

test('Service distinguishes missing route geometry from absence of trains in both width modes', () => {
  const f = ui();
  try {
    for (const serviceWidth of ['equal', 'frequency']) {
      renderLegendUI({...f, settings:{mode:'service', units:'metric', serviceWidth, frequencyPeriod:'offpeak'},
        inView:[], legendState:{}, serviceDataStatus:{state:'failed'}, periodCovered:() => false});
      const note = f.$('legend').querySelector('.legend-note').textContent;
      assert.match(note, /Grey track means no service overlay is visible here/);
      assert.match(note, /route selection, missing geometry or zoom/);
      assert.match(note, /Trains may still run/);
      assert.doesNotMatch(note, /grey tracks have no service mapped/i);
    }
  } finally { f.dom.window.close(); }
});
