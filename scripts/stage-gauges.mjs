import {SPEED_PARTS} from '../styles/speed-tags.mjs';
import {gaugeField, stageAxleField, readStagePart} from '../styles/stage-gauges.mjs';
import {wayPartitions} from './speed-tags.mjs';

// Called only for ways emitted by the lifecycle builder. Include a
// version even for a way with no gauge tags so absence can be verified.
export function stageGaugeRecords() {
  // Keep the gauge dictionary readable by previous application versions.
  const capacities = Array.from({length:SPEED_PARTS},()=>[]);
  const former = Array.from({length:SPEED_PARTS},()=>[]);
  const store = wayPartitions((data,part)=>readStagePart(data,part,{strict:true}), 'stage-gauges',
    part=>({capacities:{schema:1,rows:capacities[part]}}),
    part=>({capacities:{schema:1,rows:former[part]}}));
  const totals = {schema:1, parts:SPEED_PARTS, ways:0, withGaugeKeys:0, withAxleKeys:0};
  function add(id, version, state, tags) {
    const keys = Object.keys(tags).filter(key => key.includes('gauge') && gaugeField(key)).sort();
    store.add(id, version, [['stage', state], ...keys.map(key => [key, tags[key]])]);
    totals.ways++;
    if (keys.length) totals.withGaugeKeys++;
    const fields = Object.keys(tags).filter(stageAxleField).sort();
    if (fields.length) {
      const table = state === 'former' ? former : capacities;
      table[id % SPEED_PARTS].push([id,version,fields.map(key=>[key,tags[key]])]);
      totals.withAxleKeys++;
    }
  }
  return {add, totals, write:store.write};
}
