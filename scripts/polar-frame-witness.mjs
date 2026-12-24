// Fixture-only observer. No production renderer behavior, retry, or deadline change.
// Keep only a bounded tail of non-render events and counters. The actual idle
// event, not a rendered frame or a source status guess, is the pass condition.
export function createPolarFrameWitness(map, options) {
  const {finish, draws, requests, now = () => performance.now(),
    schedule = setTimeout, cancel = clearTimeout, record = () => {}} = options;
  const counts = Object.create(null), tail = [];
  const read = fn => {try {return fn() ?? null;} catch {return null;}};
  const snapshot = () => {
    const ids = read(() => Object.keys(map.getStyle().sources));
    const sources = (ids ?? []).slice(0, 16).map(id => {
      const manager = read(() => map.style.tileManagers[id]);
      const tiles = read(() => manager._inViewTiles.getAllTiles());
      const states = tiles ? Object.create(null) : null;
      for (const tile of tiles ?? []) {
        const state = ['loading','loaded','errored','reloading','expired','unloaded'].includes(tile.state) ? tile.state : 'other';
        states[state] = (states[state] ?? 0) + 1;
      }
      return {id, loaded:read(() => map.isSourceLoaded(id)),
        managerLoaded:read(() => manager.loaded()),
        used:read(() => manager.used), usedForTerrain:read(() => manager.usedForTerrain),
        sourceLoaded:read(() => manager._sourceLoaded), updated:read(() => manager._updated),
        inView:tiles?.length ?? null, states};
    });
    return {center:read(() => map.getCenter().toArray()), zoom:read(() => map.getZoom()),
      pitch:read(() => map.getPitch()), terrain:read(() => map.getTerrain()),
      moving:read(() => map.isMoving()), loaded:read(() => map.loaded()),
      tilesLoaded:read(() => map.areTilesLoaded()), styleLoaded:read(() => map.isStyleLoaded()),
      dirty:{style:read(() => map._styleDirty), sources:read(() => map._sourcesDirty),
        placement:read(() => map._placementDirty), repaint:read(() => map._repaint)},
      sources, sourceCount:ids?.length ?? null, draws:read(draws), requests:read(requests)};
  };
  for (const type of ['render','idle','moveend','pitch','terrain','sourcedata','sourcedataloading','error']) {
    map.on(type, event => {
      counts[type] = (counts[type] ?? 0) + 1;
      if (type !== 'render') {
        tail.push({type, t:now(), sourceId:event?.sourceId ?? null,
          sourceDataType:event?.sourceDataType ?? null, isSourceLoaded:event?.isSourceLoaded ?? null});
        if (tail.length > 32) tail.shift();
      }
    });
  }
  return label => new Promise((resolve, reject) => {
    const started = now(), start = snapshot(), before = {...counts};
    let timer;
    const cleanup = () => {cancel(timer); map.off('idle', onIdle);};
    const onIdle = () => {
      cleanup();
      try {finish(); resolve();} catch (error) {reject(error);}
    };
    timer = schedule(() => {
      cleanup();
      const end = snapshot();
      const delta = Object.fromEntries(Object.entries(counts).map(([key,value])=>[key,value-(before[key]??0)]));
      const witness = {schema:1, label, elapsedMs:now()-started, start, end, delta,
        tail:tail.map(({t,...entry})=>({...entry, relativeMs:t-started}))};
      try {record(witness);} catch {}
      reject(new Error('Polar terrain frame did not settle within 30 seconds: '+JSON.stringify(witness)));
    },30000);
    map.on('idle', onIdle);
    map.triggerRepaint();
  });
}

// Playwright includes the browser error message followed by stack lines. Read
// the recorded witness from the rejection without making another page call.
export function parsePolarFrameWitness(message) {
  const marker='Polar terrain frame did not settle within 30 seconds: ';
  const line=String(message).split('\n').find(line=>line.includes(marker));
  if(!line)return null;
  try {
    const witness=JSON.parse(line.slice(line.indexOf(marker)+marker.length));
    return witness?.schema===1 && typeof witness.label==='string' ? witness : null;
  } catch {return null;}
}
