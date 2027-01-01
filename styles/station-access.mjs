import {createAssetCache, readAssetBytes, withAssetDeadline} from './asset-request.mjs?v=20270101-canvas-range-snapshots';

// The detailed provider sends a node ID and an optional label. Access
// observations come from a separate extract, never a nearby station.
export const ACCESS_PARTS = 64, ACCESS_BYTES = 384 * 1024;
export const accessPart = id => id % ACCESS_PARTS;
export const accessFile = part => 'entrances/' + part.toString(16).padStart(2, '0') + '.json';
export const ACCESS_TAGS = {
  entrance:'Entrance tag', exit:'Exit tag', access:'General access', 'access:conditional':'Conditional access',
  foot:'Foot access', 'foot:conditional':'Conditional foot access', wheelchair:'Wheelchair',
  'wheelchair:description':'Wheelchair notes', 'check_date:wheelchair':'Wheelchair check date',
  level:'Level', door:'Door', tactile_paving:'Tactile paving', opening_hours:'Opening hours',
  locked:'Locked', 'locked:conditional':'Conditional lock',
};

export function accessIndex(data, part) {
  if (data?.schema !== 1 || data.complete !== true || data.part !== part ||
      !Number.isInteger(part) || part < 0 || part >= ACCESS_PARTS ||
      typeof data.extract !== 'string' || !data.extract ||
      typeof data.oldestSource !== 'string' || typeof data.newestSource !== 'string' ||
      !Number.isFinite(Date.parse(data.oldestSource)) || !Number.isFinite(Date.parse(data.newestSource)) ||
      Date.parse(data.oldestSource) > Date.parse(data.newestSource) || !Array.isArray(data.rows))
    throw new Error('Invalid station entrance snapshot');
  const nodes = new Map();
  for (const row of data.rows) {
    if (!Array.isArray(row) || row.length !== 4) throw new Error('Invalid station entrance record');
    const [id,version,kind,tags] = row;
    if (!Number.isSafeInteger(id) || id < 1 || accessPart(id) !== part || nodes.has(id) ||
        !Number.isSafeInteger(version) || version < 1 || !['train','subway'].includes(kind) ||
        !tags || typeof tags !== 'object' || Array.isArray(tags) ||
        Object.entries(tags).some(([k,v]) => !Object.hasOwn(ACCESS_TAGS,k) ||
          typeof v !== 'string' || !v.trim() || [...v].length > 255))
      throw new Error('Invalid station entrance observation');
    nodes.set(id, {version,kind,tags});
  }
  // An old partition has no membership index. An empty one recorded
  // no direct links in this extract, which can omit whole stop areas.
  if (Object.hasOwn(data,'areas')) {
    if (!Array.isArray(data.areas)) throw new Error('Invalid entrance membership index');
    for (const node of nodes.values()) node.areas = [];
    const relations = new Map(), seen = new Set();
    for (const entry of data.areas) {
      if (!Array.isArray(entry) || entry.length !== 5) throw new Error('Invalid entrance membership');
      const [ref,id,version,name,role] = entry;
      const node = nodes.get(ref), previous = relations.get(id);
      if (!node || !Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(version) || version < 1 ||
          !(name === null || (typeof name === 'string' && name.trim() && [...name].length <= 255)) ||
          typeof role !== 'string' || [...role].length > 255 ||
          (previous && (previous.version !== version || previous.name !== name)))
        throw new Error('Invalid entrance membership');
      const key = ref + ':' + id + ':' + role;
      if (seen.has(key)) throw new Error('Duplicate entrance membership');
      seen.add(key);
      relations.set(id,{version,name});
      node.areas.push({id,version,name,role});
    }
  }
  return {nodes,oldest:data.oldestSource,newest:data.newestSource};
}

export function createAccessReader(fetcher = (...args)=>fetch(...args), timeout = 8000) {
  const read = createAssetCache(4);
  return async id => {
    if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid entrance node');
    const part = accessPart(id);
    const {nodes,oldest,newest} = await read(part, () => withAssetDeadline(timeout, async signal=>{
      const res = await fetcher('./data/traction/signals/' + accessFile(part), {signal,redirect:'error'});
      if (res.status !== 200) {
        res.body?.cancel().catch(()=>{});
        throw new Error('Station entrance part unavailable');
      }
      const raw = await readAssetBytes(res.body, ACCESS_BYTES);
      return accessIndex(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),part);
    }));
    return {node:nodes.get(id),oldest,newest};
  };
}

export function accessDescription(tags) {
  // Keep contradictory and conditional values visible in separate rows.
  // Neither a positive access field nor a station role proves a route.
  if (tags.entrance === 'emergency' || tags.exit === 'emergency' || tags.access === 'emergency')
    return 'Emergency access or exit recorded. Check local signs.';
  if (tags.entrance === 'exit' || tags.exit === 'only') return 'Marked as an exit. Do not assume entry.';
  if (tags.entrance === 'entrance') return 'Marked for entry. Do not assume exit.';
  if (tags.entrance === 'no') return 'This node is also marked as not an entrance.';
  return Object.keys(tags).length ? 'Recorded details for this point.' : 'No access details recorded for this point in the snapshot.';
}
