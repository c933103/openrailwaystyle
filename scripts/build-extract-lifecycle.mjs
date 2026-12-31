// Planned, construction and former railways built from the assembled
// Geofabrik extract (#330, step 9):
//   node scripts/build-extract-lifecycle.mjs <assembled.osm.pbf> <assembled.osm.pbf.json> <output directory>
// The selection of build-snapshot.mjs's regionQuery, way by way, over the
// whole world (its region boxes together cover it): ways with railway= one
// of the lifecycle STATES, <state>:railway= a track type, an explicit
// state flag on a railway track, an alternative alignment observation or
// a status in the type field. The last needs independent track evidence.
// They are kept
// as `out tags geom` gives them, converted by toGeoJSON and written by the
// Overpass build's writer (lifecycle-files.mjs) into <output>/snapshot, for
// scripts/pack-snapshot.py. The same read gives the loading-gauge list
// (build-loading-gauge-list.mjs's query, way by way) as
// <output>/snapshot/loading-gauge.json. The lifecycle dataset's branch also
// carries the polar caps (beyond 85°: ETOPO relief and Overpass features,
// none in the extract filter). They are taken unchanged from the Overpass
// build's published branch (rail-data, build-polar.mjs) when given:
//   ... <output directory> [<polar directory> <its rail-data commit>]
// With them, source.json is complete when the assembly covers the world;
// without them it stays not complete (`missing` in source.json), for the
// site's source switch (scripts/data-source.mjs).
import {cp, readFile, rm, mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {checkAssembly, coversWorld} from './build-extract-branch-lines.mjs';
import {readElements} from './extract-elements.mjs';
import {STATES, TRACKS, UNTYPED_VALUES, MODE_PLACEHOLDER, flaggedTrackState, hasAlignmentTag, toGeoJSON} from './lifecycle.mjs';
import {lifecycleDetail} from './lifecycle-tile.mjs';
import {lifecycleRegression, stateCounts, writeLifecycleSnapshot} from './lifecycle-files.mjs';
import {checkPolarFiles} from './polar-publication.mjs';
import {capacityTrack} from './axle-load-lookup.mjs';
import {LOADING_KEYS} from '../styles/loading-gauge-list.mjs';
import {addLoadingTags, encodeEvidence} from './loading-gauge-evidence.mjs';
import {speedRecords} from './speed-tags.mjs';
import {stageGaugeRecords} from './stage-gauges.mjs';
import {controlRecords} from './control-tags.mjs';
import {ownerRecords, isOwnerRelation} from './owner-tags.mjs';

// build-snapshot.mjs's `tracks`, the values a <state>:railway tag may take.
export const LIFECYCLE_TRACKS = TRACKS;
export const isLifecycleWay = ({type, tags = {}}) => type === 'way'
  && (STATES.includes(tags.railway) || STATES.some(state => {
    const value = tags[state + ':railway'];
    return value && (TRACKS.includes(value) || UNTYPED_VALUES.includes(value) || value === MODE_PLACEHOLDER);
  }) ||
    flaggedTrackState(tags) !== undefined || hasAlignmentTag(tags));

// Same union and railway values as the Overpass loading-gauge list.
export const isGaugeWay = ({type, tags = {}}) => type === 'way' && capacityTrack(tags) &&
  (tags.loading_gauge !== undefined || LOADING_KEYS.some(key => tags[key] !== undefined));

// Each way is converted as it is read (toGeoJSON, one way at a time, as
// `out tags geom` gives it), so only the features are held, never every
// way's tags and geometry as well: the world did not fit a 6 GB heap with
// both. Features in way id order.
// One read gives both: the loading-gauge rows are [way id, value trimmed],
// plus a separate set of supplementary records keyed by the same way IDs.
export async function lifecycleFeatures(pbf, {read = readElements, onWayTags, onStage, onRelation} = {}) {
  const features = [], gauges = [], qualifiers = [];
  let flaggedTracks = 0, ambiguousFlags = 0;
  const counts = await read(pbf, {onWayTags, keep: e => isLifecycleWay(e) || isGaugeWay(e) || Boolean(onRelation && isOwnerRelation(e)), onElement: element => {
    if (element.type === 'relation') return onRelation(element);
    const {type, id, version, tags, geometry} = element;
    // A loading-gauge way with no lifecycle tag would give no feature; not
    // converting it saves the work for some 200,000 ways.
    if (isLifecycleWay({type, tags})) {
      const state = flaggedTrackState(tags);
      if (state !== undefined) flaggedTracks++;
      if (state === null) ambiguousFlags++;
      for (const feature of toGeoJSON({elements: [{type, id, tags, geometry}]}).features) {
        onStage?.(id, version, feature.properties.state, tags);
        features.push(feature);
      }
    }
    if (isGaugeWay({type, tags})) addLoadingTags(gauges, qualifiers, id, tags);
  }});
  return {features: features.sort((a, b) => a.id - b.id), gauges, qualifiers,
    counts: {read: counts.read, kept: counts.kept, waysWithoutGeometry: counts.withoutGeometry,
      ...(flaggedTracks && {flaggedTracks, ambiguousFlags})}};
}

// The parts of the lifecycle dataset's branch (rail-data) besides the
// lifecycle snapshot and the loading-gauge list, which this build does not
// make.
export const MISSING_PARTS = ['polar'];

export {POLAR_CAPS, polarFiles} from './polar-publication.mjs';
export async function checkPolar(dir, commit) {
  if (!/^[0-9a-f]{40}$/.test(String(commit))) throw new Error(`The polar caps need their rail-data commit, not ${JSON.stringify(commit)}`);
  return checkPolarFiles(dir);
}

export async function buildExtractLifecycle(pbf, report, out, {read = readElements, now = () => new Date(), polar} = {}) {
  checkAssembly(report);
  const polarCount = polar ? await checkPolar(polar.dir, polar.commit) : 0;
  const complete = coversWorld(report);
  const speeds = speedRecords(), stages = stageGaugeRecords(), controls = controlRecords(), owners = ownerRecords();
  const {features, gauges, qualifiers, counts} = await lifecycleFeatures(pbf, {
    read,
    onWayTags(id, version, tags) {
      speeds.add(id, version, tags);
      controls.onWayTags(id, version, tags);
      owners.onWayTags(id, version, tags);
    },
    onStage(id, version, stage, tags) {
      stages.add(id, version, stage, tags);
      controls.onStage(id, version, stage, tags);
      owners.onStage(id, version, stage, tags);
    },
    onRelation:owners.onRelation,
  });
  const data = {type: 'FeatureCollection', features};
  // The Overpass build's check: the Korean regression line present and
  // whole (south-korea has a file in every assembly that has run).
  const regression = lifecycleRegression(data.features);
  const manifest = {coverage: 'world', built: now().toISOString(), source: 'OpenStreetMap via the Geofabrik extracts', licence: 'ODbL-1.0',
    parts: [{bbox: [-90, -180, 90, 180], timestamp: report.oldestTimestamp, features: data.features.length}],
    features: data.features.length, states: stateCounts(data.features), regression, loadingGauges: gauges.length,
    loadingGaugeQualifications: qualifiers.length, speedTags: speeds.totals,
    stageGauges: stages.totals,
    controlTags: controls.totals, ownerTags: owners.totals,
    complete, oldestSource: report.oldestTimestamp, newestSource: report.newestTimestamp,
    extract: {index: report.index, regions: report.regions, missingRegions: report.missingRegions, ...counts},
    ...(polar ? {polar: {from: 'rail-data', commit: polar.commit, files: polarCount, copied: now().toISOString()}} : {})};
  await rm(out, {recursive: true, force: true});
  await mkdir(out, {recursive: true});
  const detail = lifecycleDetail(data);
  const tiles = await writeLifecycleSnapshot(join(out, 'snapshot'), data, manifest, detail);
  await writeFile(join(out, 'snapshot', 'loading-gauge.json'), JSON.stringify(encodeEvidence(gauges, qualifiers)));
  await speeds.write(join(out, 'snapshot', 'speed-tags'), manifest);
  await stages.write(join(out, 'snapshot', 'stage-gauges'), manifest);
  await controls.write(join(out, 'snapshot', 'control-tags'), manifest);
  await owners.write(join(out, 'snapshot', 'owner-tags'), manifest);
  if (polar) await cp(polar.dir, join(out, 'snapshot', 'polar'), {recursive: true});
  const marker = polar ? {complete} : {complete: false, missing: MISSING_PARTS};
  await writeFile(join(out, 'source.json'), `${JSON.stringify({schema: 1, dataset: 'lifecycle', source: 'extract', ...marker, osmTimestamp: report.oldestTimestamp})}\n`);
  return {...manifest, ...detail.metadata, tiles};
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [pbf, reportFile, out, polarDir, polarCommit] = process.argv.slice(2);
  if (!pbf || !reportFile || !out || (polarDir && !polarCommit)) throw new Error('Usage: build-extract-lifecycle.mjs <assembled.osm.pbf> <assembled.osm.pbf.json> <output directory> [<polar directory> <rail-data commit>]');
  const polar = polarDir ? {dir: polarDir, commit: polarCommit} : undefined;
  const {parts, regression, ...manifest} = await buildExtractLifecycle(pbf, JSON.parse(await readFile(reportFile, 'utf8')), out, {polar});
  console.log(JSON.stringify({...manifest, regression: {ways: regression.ways, bbox: regression.bbox}}));
}
