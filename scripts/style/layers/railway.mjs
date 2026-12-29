import { MODES, INFRASTRUCTURE, speedPaint as speedColours, speedLabel, electrificationPaint, controlPaint, controlSystemExpression, controlCountExpression, gaugePaint, gaugeWidthExpression, loadingPaint, ownerPaint, loadingLabel, axlePaint, axleLabel, labelExpression, controlLabelExpression } from '../../../styles/map-model.mjs';
import {present, notFerry, hasService, byKindZoom, hasRack} from './railway-expressions.mjs';
import {POWER_METHOD_STROKES} from '../../../styles/power-facilities.mjs';
import {serviceFrequencyPaint} from '../../../styles/service-frequency.mjs';
import {railwayOverviewWidth,railwayTrackWidth} from '../../../styles/map-model.mjs';

// Each group has a fixed position in the atlas composition. Returning separate
// groups keeps roads and structural cues ordered without searching layer IDs.
export function createRailwayLayers() {
  const groups = {backbone: [], referenceDetail: [], overviewPrefix: [], overview: [], structures: [], infrastructureTracks: [], thematic: [], details: [], names: [], badges: [], values: []};
  const speedPaint = speedColours('metric');
  const infrastructurePaint = ['case',
    ['==', ['get', 'highspeed'], true], INFRASTRUCTURE[0][0],
    ['match', ['get', 'feature'], ['subway', 'light_rail', 'monorail'], true, false], INFRASTRUCTURE[3][0],
    ['==', ['get', 'feature'], 'tram'], INFRASTRUCTURE[4][0],
    ['==', ['get', 'feature'], 'funicular'], INFRASTRUCTURE[6][0],
    hasService, INFRASTRUCTURE[5][0],
    ['==', ['get', 'usage'], 'branch'], INFRASTRUCTURE[2][0], INFRASTRUCTURE[1][0]];
  const electricPaint = electrificationPaint();
  // World-scale railways need a full CSS pixel, including negative camera zoom.
  const width = railwayOverviewWidth();
  const line = (id, source, sourceLayer, minzoom, maxzoom, paint, extra = {}) => ({
    id, type: 'line', source, 'source-layer': sourceLayer, minzoom, ...(maxzoom === undefined ? {} : {maxzoom}),
    filter: ['all', present, notFerry, ...(source === 'railway' || source === 'ownerRail' || source === 'axleRail' ? [byKindZoom] : [])], layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': paint, 'line-width': width, ...extra },
  });
  // Track width by zoom; scale multiplies each stop, so halves and offsets
  // follow the same curve (zoom expressions cannot be nested in arithmetic).
  const trackWidth = railwayTrackWidth;
  // Concurrent protection systems occupy adjacent longitudinal bands. All
  // bands use the same count and offsets, keeping them centred on the track.
  // A small minimum band width preserves multiple colours at overview zooms.
  // Bind the count once around each interpolation. MapLibre accepts a zoom
  // curve inside a top-level let, keeping both parsing and transfer compact.
  const controlCount = ['max', 1, controlCountExpression()];
  const controlBandPaint = (baseWidth, index, minimum = 0.65) => {
    const count = ['var','n'];
    const band = value => ['case', ['>', count, 1], ['max', minimum, ['/', value, count]], value];
    const scaled = fn => [...baseWidth.slice(0, 3), ...baseWidth.slice(3).flatMap((value, i) => i % 2 ? [fn(value)] : [value])];
    return {
      'line-width': ['let', 'n', controlCount, scaled(band)],
      'line-offset': ['let', 'n', controlCount, scaled(value => ['*', band(value), ['-', index, ['/', ['-', count, 1], 2]]])],
    };
  };
  // Dual or multiple gauge: the track is split lengthwise, the first gauge's
  // colour on one half and the second's on the other. Dashes would clash with
  // the dashed tunnel core and the inactive-line patterns.
  // A second gauge may be described without a known width. Keep its
  // unknown-colour half as well as supporting numeric-only provider tiles.
  const isDual = ['any',
    ['>', ['to-number', ['coalesce', ['get','gaugeint1'], 0], 0], 0],
    ['!=', ['coalesce', ['get','gauge1'], ''], '']];
  const halfWidth = ['interpolate', ['linear'], ['zoom'],
    7, ['case', isDual, 0.8, 1.6], 11, ['case', hasService, ['case', isDual, 0.55, 1.1], ['case', isDual, 1.4, 2.8]],
    16, ['case', hasService, ['case', isDual, 1, 2], ['case', isDual, 2.4, 4.8]], 20, ['case', isDual, 3.5, 7]];
  const dualOffset = sign => ['interpolate', ['linear'], ['zoom'],
    7, ['case', isDual, 0.4 * sign, 0], 11, ['case', isDual, ['case', hasService, 0.275 * sign, 0.7 * sign], 0],
    16, ['case', isDual, ['case', hasService, 0.5 * sign, 1.2 * sign], 0], 20, ['case', isDual, 1.75 * sign, 0]];
  // Independent, generalized mainline continuity for world/regional zooms.
  // The two Natural Earth rail layers are distinct geographical coverages.
  // Draw BEHIND thematic OpenRailwayMap lines: data without infrastructure
  // attributes must never inherit a theme colour or masquerade as verified.
  const neutralViews = MODES.filter(mode => mode !== 'infrastructure');
  for (const sourceLayer of ['railroads','railroads_north_america']) groups.backbone.push({
    id:`rail-backbone-${sourceLayer}`, type:'line', source:'railBackbone',
    'source-layer':sourceLayer, minzoom:4, maxzoom:7,
    metadata:{'atlas:views':neutralViews,'atlas:initial-hidden':true},
    layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color':'#728783','line-width':['interpolate',['linear'],['zoom'],4,1,6,1.2,7,1.5],
      'line-opacity':0.8,'line-dasharray':[2,2]},
  });
  // Atlas OSM geometry is independent of every live thematic provider.
  // Hold its z6 tiles through the z7 detail handoff; detail paints above it.
  // Neutral styles encode only directly mapped usage, never speed/power/etc.
  // Infrastructure colours come from those same mapped tags (highspeed=yes,
  // usage=branch), so that view uses the live layer's colours from the first
  // frame instead of grey; every other view keeps the neutral strokes.
  const referenceInfrastructure = ['case',
    ['==', ['get', 'highspeed_tag'], 'yes'], INFRASTRUCTURE[0][0],
    ['==', ['get', 'classification'], 'branch'], INFRASTRUCTURE[2][0], INFRASTRUCTURE[1][0]];
  for(const [kind,color,dash,minzoom] of [['branch','#93999c',null,3],
    ['unknown','#93999c',[2,1],undefined],['main','#70777b',null,undefined]]) {
    const reference = (id, paint, views) => ({
      id,type:'line',source:'railReference',
      'source-layer':'atlas_mainline_overview',...(minzoom===undefined?{}:{minzoom}),maxzoom:8,
      filter:['==',['get','classification'],kind],
      layout:{'line-cap':'round','line-join':'round','line-sort-key':['-',3,['get','rank']]},
      paint:{'line-width':['interpolate',['linear'],['zoom'],0,1,6,1.3,8,1.7],...paint},
      metadata:{'atlas:views':views,'atlas:initial-hidden':!views.includes('infrastructure')},
    });
    groups.backbone.push(
      reference(`rail-reference-${kind}`,{'line-color':color,...(dash?{'line-dasharray':dash}:{})},neutralViews),
      reference(`infrastructure-reference-${kind}`,{'line-color':referenceInfrastructure},['infrastructure']));
  }
  // Branch lines at zooms 4–7 are split the same way (the overview width).
  const branchHalfWidth = ['interpolate', ['linear'], ['zoom'], 4, ['case', isDual, 0.575, 1.15], 7, ['case', isDual, 0.9, 1.8]];
  const branchDualOffset = sign => ['interpolate', ['linear'], ['zoom'], 4, ['case', isDual, 0.2875 * sign, 0], 7, ['case', isDual, 0.45 * sign, 0]];
  const SERVICE_TRACK = '#b8c0c5';
  // Close views otherwise depend entirely on the live detailed rail source:
  // the Atlas-owned overview ends at z8 and the basemap never drew its rails.
  // Reuse already-loaded OpenMapTiles geometry beneath detailed tracks.
  // Infrastructure reads only recorded subclass/service; the other views
  // retain neutral strokes rather than inventing thematic attributes.
  groups.referenceDetail.push({
    id:'rail-basemap-reference',type:'line',source:'openmaptiles','source-layer':'transportation',minzoom:8,
    filter:['all',['==',['geometry-type'],'LineString'],
      ['any',
        ['all',['==',['get','class'],'rail'],['match',['coalesce',['get','subclass'],''],['','rail','narrow_gauge','preserved','funicular'],true,false]],
        ['all',['==',['get','class'],'transit'],['match',['get','subclass'],['subway','light_rail','monorail','tram'],true,false]],
      ]],
    layout:{'line-cap':'butt','line-join':'round'},
    paint:{'line-color':'#70777b','line-width':['interpolate',['linear'],['zoom'],8,1,11,1.3,16,2],
      'line-opacity':0.8,'line-dasharray':[3,2]},
    metadata:{'atlas:group':'railway','atlas:category':'reference','atlas:base-map':false,'atlas:views':neutralViews,'atlas:initial-hidden':true},
  });
  const infrastructureReference = structuredClone(groups.referenceDetail[0]);
  infrastructureReference.id = 'infrastructure-basemap-reference';
  infrastructureReference.metadata['atlas:views'] = ['infrastructure'];
  infrastructureReference.metadata['atlas:initial-hidden'] = false;
  infrastructureReference.paint['line-color'] = ['case',
    ['match',['get','subclass'],['subway','light_rail','monorail'],true,false], INFRASTRUCTURE[3][0],
    ['==',['get','subclass'],'tram'], INFRASTRUCTURE[4][0],
    ['==',['get','subclass'],'funicular'], INFRASTRUCTURE[6][0],
    ['match',['get','service'],['yard','siding','spur','crossover'],true,false], INFRASTRUCTURE[5][0],
    INFRASTRUCTURE[1][0]];
  delete infrastructureReference.paint['line-dasharray'];
  groups.referenceDetail.push(infrastructureReference);
  for (const [mode, source, sourceLayer, color] of [
    ['infrastructure', 'network', 'standard_railway_line_low', infrastructurePaint],
    ['speed', 'speed', 'speed_railway_line_low', speedPaint],
    ['electrification', 'electric', 'electrification_railway_line_low', electricPaint],
    ['control', 'control', 'signals_railway_line_low', controlPaint()],
    ['gauge', 'gaugeLow', 'track_railway_line_low', gaugePaint()],
    ['loading', 'loadingLow', 'track_railway_line_low', loadingPaint()],
    ['axle','axleLow','track_railway_line_low',axlePaint()],
    ['owner', 'ownerLow', 'operator_railway_line_low', ownerPaint()],
    // Service view: the infrastructure in grey, under the services.
    ['service', 'network', 'standard_railway_line_low', SERVICE_TRACK],
  ]) {
    // Branch lines from zoom 4, under the main lines, in the same colours
    // (their tiles carry the fields of the detailed railway tiles).
    const modeLayers = [];
    modeLayers.push(line(`${mode}-branch-overview`, mode === 'axle' ? 'axleBranch' : 'branchLines', 'branch_lines', 4, 7, color,
      mode === 'gauge' ? {'line-width': branchHalfWidth, 'line-offset': branchDualOffset(-1)} : mode === 'control' ? controlBandPaint(width, 0) : {}));
    // The second gauge of a branch line, also under the main lines.
    if (mode === 'gauge') modeLayers.push({id:'gauge-branch-dual', type:'line', source:'branchLines', 'source-layer':'branch_lines', minzoom:4, maxzoom:7,
      filter:['all', present, notFerry, isDual],
      layout:{'line-cap':'butt','line-join':'round'},
      paint:{'line-color':gaugePaint(1), 'line-width':branchHalfWidth, 'line-offset':branchDualOffset(1)}});
    modeLayers.push(line(`${mode}-overview`, source, sourceLayer, 0, 7, color, mode === 'control' ? controlBandPaint(width, 0) : {}));
    // Separate from the neutral outage underlay. Atlas only merges ways
    // whose explicit owners and other retained attributes agree. Branch
    // ownership stays with the existing individual-way source.
    if (mode === 'owner') modeLayers.push({
      id:'owner-mainline', type:'line', source:'railReference',
      'source-layer':'atlas_mainline_overview', maxzoom:7,
      metadata:{'atlas:views':['owner'],'atlas:initial-hidden':true},
      filter:['all', ['in',['get','classification'],['literal',['main','unknown']]],
        ['has','owner_color'], ['!=',['coalesce',['get','owner'],''],'']],
      layout:{'line-cap':'round','line-join':'round','line-sort-key':['-',3,['get','rank']]},
      paint:{'line-color':ownerPaint(),'line-width':width},
    });
    const trackPaint = {
      'line-opacity': mode === 'infrastructure' ? 1 : ['case', ['==', ['get', 'tunnel'], true], 0.65, 1],
      'line-width': mode === 'gauge' ? halfWidth : trackWidth(),
      ...(mode === 'gauge' ? {'line-offset': dualOffset(-1)} : {}),
      ...(mode === 'control' ? controlBandPaint(trackWidth(), 0, 0.8) : {}),
    };
    modeLayers.push(line(`${mode}-tracks`, mode === 'owner' ? 'ownerRail' : mode === 'axle' ? 'axleRail' : 'railway', 'railway_line_high', 7, undefined, color, trackPaint));
    // Metro lines at zooms 7–9 from the same snapshot (the detailed railway
    // tiles hold them only from zoom 10).
    modeLayers.push(line(`${mode}-metro-overview`, mode === 'axle' ? 'axleBranch' : 'branchLines', 'branch_lines', 7, 10, color, trackPaint));
    if (mode === 'control') {
      const bases = [...modeLayers]; modeLayers.length = 0;
      for (const base of bases) {
        base.layout['line-cap'] = 'butt'; modeLayers.push(base);
        for (const index of [1, 2]) modeLayers.push({
        ...structuredClone(base), id: `${base.id}-system-${index + 1}`,
        filter: ['all', ...base.filter.slice(1), ['!=', controlSystemExpression(index), '']],
        // Butt caps keep adjacent bands from covering one another at ends.
        layout: {'line-cap': 'butt', 'line-join': 'round'},
        paint: {...base.paint, 'line-color': controlPaint(index), ...controlBandPaint(
          base.id.endsWith('-tracks') || base.id.endsWith('-metro-overview') ? trackWidth() : width, index,
          base.id.endsWith('-tracks') || base.id.endsWith('-metro-overview') ? 0.8 : 0.65)},
        });
      }
    }
    if (mode === 'infrastructure') {
      groups.overviewPrefix.push(modeLayers[0]);
      groups.overview.push(modeLayers[1]);
      groups.infrastructureTracks.push(modeLayers[2], modeLayers[3]);
      // Rack railways (rack=*) as ladder ticks over the track, as in the Power view.
      const rack = POWER_METHOD_STROKES.find(({id}) => id === 'rack-traction');
      groups.infrastructureTracks.push({id:'infrastructure-rack', type:'line', source:'railway', 'source-layer':'railway_line_high', minzoom:10,
        filter:['all', present, notFerry, byKindZoom, hasRack], layout:{'line-cap':rack.cap || 'butt', 'line-join':'round'},
        paint:{'line-color':rack.color, 'line-width':rack.width, 'line-offset':rack.offset, 'line-dasharray':rack.dash}});
    } else groups.thematic.push(...modeLayers);
  }
  const gaugeDual = {id:'gauge-dual', type:'line', source:'railway', 'source-layer':'railway_line_high', minzoom:7,
    filter:['all', present, notFerry, byKindZoom, isDual],
    layout:{'line-cap':'butt','line-join':'round'},
    paint:{'line-color':gaugePaint(1), 'line-width':trackWidth(0.5), 'line-offset':dualOffset(1),
      'line-opacity':['case', ['==', ['get', 'tunnel'], true], 0.65, 1]}};
  groups.details.push(gaugeDual);
  // Each service along the tracks it runs on, in its own colour, side by side
  // where several share a track (i of n, drawn with an offset), and its name.
  const servicePaint = serviceFrequencyPaint();
  groups.details.push({id:'service-routes', type:'line', source:'serviceRoutes', 'source-layer':'service_routes', minzoom:7,
    layout:{'line-cap':'butt','line-join':'round'},
    paint:{'line-color':['to-color', ['get', 'colour'], '#5d6b73'], 'line-width':servicePaint.width, 'line-offset':servicePaint.offset, 'line-opacity':servicePaint.opacity}});
  groups.names.push({id:'service-names', type:'symbol', source:'serviceRoutes', 'source-layer':'service_routes', minzoom:9,
    // Names of services sharing a track stand side by side across it, in the
    // order of their lines, so one does not hide another.
    layout:{'symbol-placement':'line', 'symbol-spacing':400, 'text-field':labelExpression('local'), 'text-font':['Noto Sans Bold'], 'text-size':['interpolate', ['linear'], ['zoom'], 9, 10.5, 14, 12.5], 'text-padding':6, 'text-max-angle':35,
      // Every slot a way can have in practice (styles cannot build the offset
      // from a number, so each has its entry); beyond 64 services on one way,
      // the outermost names share the last offset.
      'text-offset':servicePaint.labelOffset},
    paint:{'text-color':'#1c2b33', 'text-halo-color':'#ffffff', 'text-halo-width':2}});
  // Structural cues use shape as well as colour, in every view. A bridge has
  // dark parapets outside the track; tunnels use a pale dashed core. They start
  // with the detailed railway tiles: the z0–6 overview tiles carry no structure.
  const structure = {type:'line',source:'railway','source-layer':'railway_line_high',minzoom:7,layout:{'line-cap':'butt','line-join':'round'}};
  const bridge = {...structure,filter:['all',present,notFerry,byKindZoom,['==',['get','bridge'],true]]};
  const bridgeWidth = ['interpolate',['linear'],['zoom'],7,3.4,10,5.4,14,8,18,12];
  const bridgeEdgePaint = {'line-color':'#263b48','line-width':bridgeWidth};
  const bridgeDeckPaint = {'line-color':'#fffef8','line-width':['interpolate',['linear'],['zoom'],7,2.2,10,3.8,14,6,18,10]};
  groups.structures.push(
    {...bridge,id:'structure-bridge-edge',paint:bridgeEdgePaint},
    {...bridge,id:'structure-bridge-deck',paint:bridgeDeckPaint},
  );
  const tunnelPaint = {'line-color':'#fffef8','line-width':['interpolate',['linear'],['zoom'],7,0.7,10,1.1,14,2,18,3], 'line-dasharray':[3,2]};
  groups.details.push({...structure,id:'structure-tunnel',filter:['all',present,notFerry,byKindZoom,['==',['get','tunnel'],true]],paint:tunnelPaint});
  // The same cues on the metro snapshot at zooms 7–9, and its second gauge.
  const metroStructure = {...structure, source:'branchLines', 'source-layer':'branch_lines', maxzoom:10};
  const metroBridge = {...metroStructure, filter:['all',present,['==',['get','bridge'],true]]};
  groups.structures.push(
    {...metroBridge,id:'structure-metro-bridge-edge',paint:structuredClone(bridgeEdgePaint)},
    {...metroBridge,id:'structure-metro-bridge-deck',paint:structuredClone(bridgeDeckPaint)},
  );
  // The second gauge under the tunnel core, as gauge-dual is under structure-tunnel.
  groups.details.push({...structuredClone(gaugeDual), id:'gauge-metro-dual', source:'branchLines', 'source-layer':'branch_lines', minzoom:7, maxzoom:10,
    filter:['all', present, isDual]});
  groups.details.push({...metroStructure,id:'structure-metro-tunnel',filter:['all',present,['==',['get','tunnel'],true]],paint:structuredClone(tunnelPaint)});
  for (const [id,source,sourceLayer,minzoom,maxzoom,filter] of [
    ['railway-names','railway','railway_line_high',9,undefined,['all',present,notFerry,byKindZoom]],
    // Aerialways are named like railways, in every view (their snapshot
    // carries the name tags; the road labels leave them out).
    ['aerialway-names','aerialways','aerialways',12,undefined,['has','kind']],
  ]) groups.names.push({
    id, type:'symbol', source, 'source-layer':sourceLayer, minzoom, ...(maxzoom ? {maxzoom} : {}), filter,
    layout:{'symbol-placement':'line','symbol-spacing':450,'text-field':labelExpression('local'), 'text-font':['Noto Sans Bold'], 'text-size':['interpolate',['linear'],['zoom'],9,11,14,13], 'text-offset':[0,-0.85], 'text-padding':8, 'text-max-angle':35},
    paint:{'text-color':'#4a453f','text-halo-color':'#fffef8','text-halo-width':2},
  });
  // Running tracks side by side (counted from the mapped geometry by the
  // atlastracks protocol; see track-count.mjs): a small numbered badge on the
  // middle track of each bundle, kept apart from each other, in the
  // Infrastructure view. Where badges would collide, surface tracks win over
  // tunnels, then larger counts. Each kind has its own badge (app.mjs);
  // stations (every track at the station) have a layer of their own.
  const badge = (id, filter, layout, paint) => groups.badges.push({
    id, type: 'symbol', source: 'trackCounts', 'source-layer': 'atlas_track_counts', minzoom: 14,
    filter: ['all', ['>=', ['to-number', ['get', 'tracks'], 0], 1], filter],
    layout: {
      'text-field': ['concat', ['to-string', ['get', 'tracks']], ['case', ['==', ['get', 'partial'], true], '?', '']],
      'text-font': ['Noto Sans Bold'], 'text-size': 11,
      'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 5, 1, 5], ...layout }, paint });
  badge('infrastructure-track-count', ['!=', ['get', 'station'], true],
    { 'icon-image': ['case', ['==', ['get', 'tunnel'], true], 'track-badge-tunnel', 'track-badge'],
      'symbol-sort-key': ['+', ['case', ['==', ['get', 'tunnel'], true], 100, 0], ['-', ['to-number', ['get', 'tracks'], 0]]], 'text-padding': 24, 'icon-padding': 24 },
    { 'text-color': ['case', ['==', ['get', 'tunnel'], true], '#4b626a', '#173e47'] });
  // A station's count sits among its tracks, where the station's name often
  // is: always drawn, and never pushing a name or another label away.
  badge('infrastructure-station-tracks', ['==', ['get', 'station'], true],
    { 'icon-image': 'track-badge-station', 'icon-allow-overlap': true, 'text-allow-overlap': true, 'icon-ignore-placement': true, 'text-ignore-placement': true },
    { 'text-color': '#7a4a08' });
  // Values written along the tracks, like speed limits, in each view.
  const valueLabel = (id, filter, text, source = 'railway') => groups.values.push({
    id, type: 'symbol', source, 'source-layer': 'railway_line_high', minzoom: 10,
    filter: ['all', present, notFerry, byKindZoom, filter],
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 300, 'text-field': text, 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-padding': 5 },
    paint: { 'text-color': '#26363d', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
  });
  valueLabel('speed-labels', ['has', 'speed_label'], speedLabel('metric'));
  const volts = ['to-number', ['coalesce', ['get', 'voltage'], 0], 0], hz = ['to-number', ['coalesce', ['get', 'frequency'], -1], -1];
  const kv = ['case', ['>=', volts, 1000], ['concat', ['to-string', ['/', ['round', ['/', volts, 10]], 100]], ' kV'], ['concat', ['to-string', volts], ' V']];
  valueLabel('electrification-labels', ['>', volts, 0],
    ['case', ['==', hz, 0], ['concat', kv, ' DC'], ['>', hz, 0], ['concat', kv, ' ', ['to-string', ['/', ['round', ['*', hz, 10]], 10]], ' Hz'], kv]);
  valueLabel('control-labels', ['>', controlCountExpression(), 0], controlLabelExpression());
  // Only measured widths share a unit. A paired description such as
  // "narrow" is kept on its own side of the slash, without "mm".
  const first = ['var','firstWidth'], second = ['var','secondWidth'];
  const known = width => ['>',width,0];
  const gaugeText = i => ['to-string',['coalesce',['get','gauge'+i],'']];
  valueLabel('gauge-labels', ['any',known(gaugeWidthExpression(0)),known(gaugeWidthExpression(1))],
    ['let','firstWidth',gaugeWidthExpression(0),'secondWidth',gaugeWidthExpression(1),
      ['case',
        ['all',known(first),known(second)], ['concat',first,' / ',second,' mm'],
        known(first), ['concat',first,' mm',['case',['!=',gaugeText(1),''],['concat',' / ',gaugeText(1)],'']],
        known(second), ['concat',['case',['!=',gaugeText(0),''],['concat',gaugeText(0),' / '],''],second,' mm'],
        '']]);
  valueLabel('loading-labels', ['has', 'loading_gauge'], loadingLabel());
  valueLabel('axle-labels',['>', ['to-number',['get','axle_tonnes'],0],0],axleLabel(), 'axleRail');
  valueLabel('owner-labels', ['has', 'owner'], ['get', 'owner']);
  return groups;
}
