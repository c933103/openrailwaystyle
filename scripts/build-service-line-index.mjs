// Convert a saved Wikidata Query Service response into reviewable input.
// No fetch in CI, the application or a scheduled build.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import previous from './service-line-index.json' with {type: 'json'};

const item = binding => binding?.type === 'uri' && /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/.exec(binding.value)?.[1];
export function buildIndex(bytes, date) {
  if (!date || !Number.isFinite(Date.parse(date))) throw Error('Invalid observation date');
  const rows = JSON.parse(bytes)?.results?.bindings;
  if (!Array.isArray(rows) || !rows.length || rows.length >= 10001) throw Error('Missing or truncated class query');
  const entries = new Map();
  for (const row of rows) {
    const line = item(row?.line), kind = item(row?.kind);
    if (!line || !kind || !previous.query.includes('wd:' + kind + ' ')) throw Error('Unexpected class binding');
    if (!entries.has(line)) entries.set(line, []);
    if (entries.get(line).includes(kind)) throw Error('Duplicate class binding');
    entries.get(line).push(kind);
  }
  const lines = Object.fromEntries([...entries.keys()].sort().map(key => [key, entries.get(key).sort()]));
  return {...previous, date: new Date(date).toUTCString(), responseHash: createHash('sha256').update(bytes).digest('hex'), lines};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [file, date] = process.argv.slice(2);
  if (!file || !date) throw Error('Expected saved SPARQL JSON and observation date');
  const {lines, ...meta} = buildIndex(readFileSync(file), date);
  const rows = Object.entries(lines).map(([k, v]) => '    "' + k + '": ' + JSON.stringify(v).replaceAll(',', ', '));
  console.log(JSON.stringify(meta, null, 2).slice(0, -2) + ',\n  "lines": {\n' + rows.join(',\n') + '\n  }\n}');
}
