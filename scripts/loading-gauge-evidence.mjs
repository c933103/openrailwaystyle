import {AXLE_RAIL_FILTER} from './axle-load-lookup.mjs';
import {encodeLoadingGauges, LOADING_KEYS, parseCsv} from '../styles/loading-gauge-list.mjs';

const keys = ['loading_gauge', ...LOADING_KEYS];
const columns = keys.map(key => JSON.stringify(key)).join(',');
const ways = keys.map(key => `way${AXLE_RAIL_FILTER}[${JSON.stringify(key)}];`).join('');
// Overpass quotes commas and LFs but not tabs. Request literal comma
// separation and check the union's count before replacing a cached list.
export const loadingQuery = `[out:csv(::id,${columns},::type,::count;false;",")][timeout:240];(${ways});out;out count;`;

export function addLoadingTags(gauges, qualifiers, id, tags) {
  if (tags.loading_gauge !== undefined) gauges.push([id, tags.loading_gauge.trim()]);
  const fields = {};
  for (const key of LOADING_KEYS) if (tags[key]?.trim()) fields[key] = tags[key];
  if (Object.keys(fields).length) qualifiers.push([id, JSON.stringify(fields)]);
}

export function encodeEvidence(gauges, qualifiers) {
  const list = encodeLoadingGauges(gauges);
  if (qualifiers.length) list.qualifiers = encodeLoadingGauges(qualifiers);
  return list;
}

function* csvRecords(text) {
  // Quoted fields can contain commas, doubled quotes and embedded newlines.
  const field = /(?:"((?:""|[^"])*)"|([^",\n]*?))(,|\r?\n|$)/y;
  let row = [];
  while (field.lastIndex < text.length) {
    const match = field.exec(text);
    if (!match) throw new Error('Malformed loading-gauge CSV');
    row.push(match[2] ?? match[1].replaceAll('""', '"'));
    if (match[3] !== ',') {
      yield row;
      row = [];
    }
  }
  if (row.length) throw new Error('Incomplete loading-gauge row');
}

export function loadingRows(text) {
  // Retain compatibility with two-column snapshot caches.
  if (/^\d+\t/.test(text)) return {gauges: parseCsv(text), qualifiers: []};
  const gauges = [], qualifiers = [], ids = new Set();
  let complete = false;
  for (const row of csvRecords(text)) {
    if (complete || row.length !== keys.length + 3) throw new Error('Unexpected loading-gauge columns');
    if (row.at(-2) === 'count') {
      if (!ids.size || row.at(-1) !== String(ids.size)) throw new Error('Loading-gauge count mismatch');
      complete = true;
      continue;
    }
    const id = Number(row[0]);
    if (row.at(-2) !== 'way' || row.at(-1) || !/^\d+$/.test(row[0]) || !Number.isSafeInteger(id) || id < 1 || ids.has(id))
      throw new Error('Invalid or duplicate loading-gauge way');
    ids.add(id);
    const tags = {};
    for (let i = 0; i < keys.length; i++) if (row[i+1]) tags[keys[i]] = row[i+1];
    addLoadingTags(gauges, qualifiers, id, tags);
  }
  if (!complete) throw new Error('Missing loading-gauge count');
  return {gauges, qualifiers};
}
