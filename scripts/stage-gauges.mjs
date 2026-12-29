import {SPEED_PARTS} from '../styles/speed-tags.mjs';
import {gaugeField, readStagePart} from '../styles/stage-gauges.mjs';
import {wayPartitions} from './speed-tags.mjs';

// Called only for ways emitted by the lifecycle builder. Include a
// version even for a way with no gauge tags so absence can be verified.
export function stageGaugeRecords() {
  const store = wayPartitions(readStagePart, 'stage-gauges');
  const totals = {schema:1, parts:SPEED_PARTS, ways:0, withGaugeKeys:0};
  function add(id, version, state, tags) {
    const keys = Object.keys(tags).filter(key => key.includes('gauge') && gaugeField(key)).sort();
    store.add(id, version, [['stage', state], ...keys.map(key => [key, tags[key]])]);
    totals.ways++;
    if (keys.length) totals.withGaugeKeys++;
  }
  return {add, totals, write:store.write};
}
