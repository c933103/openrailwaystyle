import {anchorCoverageDigest,regionCoverage} from './coverage.mjs';
import {mergeRegionalAnchors} from './anchor-binding.mjs';

export function assembleAnchorIndex(index,plan,assemblyReport,assets,stationRecords) {
  if(!index?.generation || index.generation!==assemblyReport?.index) throw Error('Anchor index does not belong to the rail assembly');
  const stored=Object.entries(index.regions??{});
  if(stored.some(([id,e])=>id!==e?.region))throw Error('Region ID mismatch in rail assembly');
  const digest=anchorCoverageDigest(plan);
  const coverage=digest&&digest===index.stationAnchorCoverageSha256 ? regionCoverage(index,plan) : null;
  // Old indices without a corresponding plan cannot prove a neighboring
  // region should be excluded. When no plan can be bound, publish no anchors.
  if(!coverage) return {anchors:new Map(),withheld:new Map(),reason:'unverified-coverage-plan'};
  const expected=[...stored.map(([,e])=>e),...index.missing.map(region=>({region}))];
  const canonical=new Map();
  for(const r of stationRecords) {
    if(canonical.has(r.id))throw Error('Duplicate canonical station');
    canonical.set(r.id,{sourceVersion:r.osm_version,sourceCoordinates:[r.lon,r.lat]});
  }
  return mergeRegionalAnchors(expected,assets,canonical,{coverage});
}
