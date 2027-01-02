import {flatFailure,flatRetryDue} from './flat-recovery.mjs';

const PARTIAL_RECHECK_DELAY=5000;
export const DEFAULT_FLAT_TILE_CONCURRENCY=8;

// Only derived counts use the viewport-settlement gate. A mixed or unknown
// template remains primary so the extra bound cannot slow an ordinary layer.
export const isDeferredFlatTileSource=(_source, revision)=>revision?.tiles?.length>0&&
  revision.tiles.every(url=>url.startsWith('atlastracks://'));

// Keep requests tied to the current Canvas viewport and source generation.
// The caller owns source policy and decoding; an inactive/revoked source must
// be omitted, and any change of URL, scope, or permissions gets a new revision.
export function createFlatTileRequests({load, retain, dispose = () => {}, changed = () => {}, concurrency = DEFAULT_FLAT_TILE_CONCURRENCY, now = Date.now, isAuxiliary = () => false, retainOnRevision = () => false}) {
  if (!Number.isInteger(concurrency) || concurrency < 1 || typeof load !== 'function')
    throw new TypeError('Invalid flat tile request options');

  // A still-needed auxiliary promise can remain pending across a view update
  // (e.g. vector keys don't change on a fractional zoom where raster does).
  // Keep the same total capacity and don't cancel useful retained work, but
  // never let such promises hold every lane at typical renderer concurrency.
  const auxiliaryLimit=Math.max(1,Math.min(2,Math.floor(concurrency/2)));
  let sources = new Map(), running = 0, auxiliaryRunning = 0, closed = false;
  function release(entry) {
    entry.release?.();
    entry.release = undefined;
  }
  const putAway = entry => {
    release(entry);
    entry.active = false;
    entry.controller?.abort();
    if (entry.value !== undefined) {dispose(entry.value);delete entry.value;}
  };
  const retire = (before, after) => {
    for (const [id, source] of before) {
      const keep = after.get(id)?.entries;
      for (const [key, entry] of source.entries) {
        if (keep?.get(key) !== entry) putAway(entry);
      }
    }
  };

  async function run(entry) {
    entry.status = 'loading';
    entry.controller = new AbortController();
    ++running;
    if(entry.auxiliary)++auxiliaryRunning;
    try {
      let value;
      try {
        // Start after reconciliation, even if the loader throws synchronously.
        await null;
        entry.controller.signal.throwIfAborted();
        value = await load({
          source: entry.source, revision: entry.revision, canonical: entry.canonical,
          controller: entry.controller,
        });
      } catch (error) {
        if (entry.active) {
          if (entry.value !== undefined&&!entry.variantRefresh) entry.status='ready';
          else {
            entry.failure = flatFailure(error,entry.retries??0,now());
            entry.status = 'failed';
          }
          changed();
        }
        return;
      }
      if (!entry.active) dispose(value);
      else {
        // Keep drawing the prior bytes while rechecking. Swap only to a
        // complete result; a different or permanent gap must not
        // trade the first partial snapshot for another incomplete snapshot.
        if(entry.value!==undefined&&!entry.variantRefresh&&value?.atlasCoverage!=='complete'){dispose(value);}
        else {
          if(entry.value!==undefined)dispose(entry.value);
          entry.value = value;
          entry.valueRevision=entry.revision;
          delete entry.variantRefresh;
        }
        delete entry.failure;
        if(!entry.partialRechecked){
          if(value?.atlasCoverage==='retryable-partial')entry.partialDue=now()+PARTIAL_RECHECK_DELAY;
          else if(value?.speedRecheck)entry.partialDue=now()+value.speedRecheck.delay;
        }
        entry.status = 'ready';
        changed();
      }
    } finally {
      --running;
      release(entry);
      if(entry.auxiliary)--auxiliaryRunning;
      pump();
    }
  }

  function pump() {
    if (closed) return;
    // Prefer primary work, then auxiliary; within each class first-visible
    // tiles outrank rechecks for tiles that the renderer can already draw.
    for(const auxiliary of [false,true])for(const recheck of [false,true]){
      for (const {entries} of sources.values()) for (const entry of entries.values()) {
        if (running >= concurrency) return;
        if(auxiliary&&auxiliaryRunning>=auxiliaryLimit)return;
        if (entry.auxiliary===auxiliary && entry.status === 'queued' &&
            (entry.value!==undefined)===recheck) void run(entry);
      }
    }
  }

  // Each plan contains one item per canonical tile, with any wrapped copies.
  // Reconcile by source, explicit revision and canonical key, not world copy.
  function update(plans) {
    if (closed) throw new Error('Flat tile requests are closed');
    const next = new Map();
    for (const [source, {revision, tiles}] of plans) {
      if (revision == null) throw new TypeError('Flat tile sources require a revision');
      const auxiliary=Boolean(isAuxiliary(source,revision));
      const previous = sources.get(source);
      const existing = previous?.revision === revision ? previous.entries : undefined;
      const equivalent=previous&&previous.revision!==revision&&retainOnRevision(source,previous.revision,revision);
      const entries = new Map(), positions = new Map();
      for (const {key, canonical, copies} of tiles) {
        if (entries.has(key)) throw new Error('Duplicate flat canonical tile');
        const entry = existing?.get(key) ?? {
          source, revision, canonical, auxiliary, status: 'queued', active: true,
        };
        // Explicit same-source image variants may display the still-valid
        // older bitmap until their replacement is available. Never retain
        // across a provider/revision/permission change. Move ownership so an
        // obsolete loader cannot dispose the transferred bitmap.
        const older=equivalent?previous.entries.get(key):null;
        if(older?.value!==undefined){
          entry.value=older.value;entry.valueRevision=older.valueRevision;
          delete older.value;
          if(entry.valueRevision===revision)entry.status='ready';
          else entry.variantRefresh=true;
        }
        entries.set(key, entry);
        positions.set(key, copies);
      }
      next.set(source, {revision, entries, positions});
    }
    // Reserve matching running reads only after validating the whole plan,
    // but before retiring any old reader. New entries can be queued behind
    // the very loads they replace. A second pan must release those too.
    if(retain&&running)for(const [source,{entries}] of next){
      const prior=sources.get(source)?.entries;
      for(const [key,entry] of entries){
        if(entry.status!=='queued'||prior?.get(key)===entry)continue;
        try { entry.release=retain(entry); }
        catch { /* Invalid templates are reported by the actual loader. */ }
      }
    }
    const before = sources;
    sources = next;
    retire(before, next);
    pump();
  }

  // The viewport owner schedules its own draw after update. Only an async
  // change to data still in that snapshot triggers the changed callback.
  function snapshot() {
    const frame = new Map(), errors = new Map();
    for (const [source, {entries, positions}] of sources) {
      const ready = [], failed = [];
      for (const [key, entry] of entries) {
        if (entry.value !== undefined) {
          for (const tile of positions.get(key)) ready.push({...entry.value, tile});
        }
        if (entry.failure) failed.push({tile:entry.canonical, error:entry.failure.error});
      }
      frame.set(source, ready);
      if (failed.length) errors.set(source, failed);
    }
    return {frame, errors};
  }

  function close() {
    closed = true;
    const before = sources;
    sources = new Map();
    retire(before, sources);
  }

  const hasFailure=id=>{
    for(const entry of sources.get(id)?.entries.values()??[])
      if(entry.failure)return true;
    return false;
  };
  async function recheckSpeed(entry){
    // Let new viewport demand keep every lane while the single shared
    // observation is pending. A retired tile must never rejoin the queue.
    try{
      if(!await entry.value.speedRecheck.ready()||closed||!entry.active)return;
    }catch{return;}
    entry.status='queued';
    pump();changed();
  }
  function retryFailed(reconnect=false) {
    if(closed)return;
    const time=now();
    let queued=false;
    for(const {entries} of sources.values())for(const entry of entries.values()){
      if(entry.status==='failed'&&flatRetryDue(entry.failure,time,reconnect)){
        entry.status='queued';entry.retries=(entry.retries??0)+1;queued=true;
      }else if(entry.status==='ready'&&entry.partialDue<=time){
        // One recheck per canonical tile residency. The real provider
        // cooldown still applies in the shared request pool.
        delete entry.partialDue;entry.partialRechecked=true;
        if(entry.value?.speedRecheck){void recheckSpeed(entry);continue;}
        entry.status='queued';queued=true;
      }
    }
    if(queued){pump();changed();}
  }
  function nextRetry() {
    let due=Infinity;
    for(const {entries} of sources.values())for(const entry of entries.values())
      if(entry.status==='failed')due=Math.min(due,entry.failure.due);
      else if(entry.status==='ready'&&entry.partialDue!==undefined)due=Math.min(due,entry.partialDue);
    return due;
  }
  return {update,snapshot,hasFailure,retryFailed,nextRetry,close};
}
