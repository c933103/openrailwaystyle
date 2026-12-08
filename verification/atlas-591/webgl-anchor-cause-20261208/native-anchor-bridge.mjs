// Experimental worker/main bridge; not wired into the Atlas build.
// The shaper supplies independent reference edges in glyph units. The native
// collision geometry retains the full label's footprint, with its own padding.
function atlasRecordStationReference(bucket, collision, shape, scale, padding, alongLine, rotation) {
  const bounds = shape.atlasStationReference;
  if (!bounds || alongLine || rotation || collision.boxEndIndex !== collision.boxStartIndex + 1) return;
  if (bounds.length !== 4 || !bounds.every(Number.isFinite) || !Number.isFinite(scale) || scale <= 0) return;
  const [left, top, right, bottom] = bounds;
  if (right <= left || bottom <= top) return;
  // Match native Int16 truncation of *each edge* before taking dimensions.
  const edges = [left * scale - padding[3], top * scale - padding[0],
    right * scale + padding[1], bottom * scale + padding[2]].map(Math.trunc);
  if (!edges.every(x => x >= -32768 && x <= 32767)) return;
  const width = edges[2] - edges[0], height = edges[3] - edges[1];
  if (width <= 0 || height <= 0) return;
  // SymbolBucket's existing worker transfer serializes new enumerable fields.
  (bucket.atlasStationReferences ??= {})[collision.boxStartIndex] = [width, height];
}

const patches = [
  ['I=new Ey(u,n,c,h,p,s,f,d,y,t);',
   'I=new Ey(u,n,c,h,p,s,f,d,y,t);atlasRecordStationReference(e,I,s,f,d,y,t);'],
  ['u.textFeatureIndex=e.featureIndex;break',
   'u.textFeatureIndex=e.featureIndex;const q=this.atlasStationReferences?.[r];if(q)u.textBox.atlasStationReference=q;break'],
  ['attemptAnchorPlacement(e,i,o,a,r,s,n,l,c,h,u,d,_,p,m,f,g,v,x,b){var y,w,T;',
   'attemptAnchorPlacement(e,i,o,a,r,s,n,l,c,h,u,d,_,p,m,f,g,v,x,b){var y,w,T;if(i.atlasStationReference)[o,a]=i.atlasStationReference;'],
];

function uniqueReplace(source, before, after) {
  if (source.split(before).length !== 2) throw new Error('Pinned MapLibre hook changed: ' + before);
  return source.replace(before, () => after);
}

export function patchNativeStationAnchorBridge(source) {
  source = uniqueReplace(source, 'class Ey{constructor',
    atlasRecordStationReference.toString() + '\nclass Ey{constructor');
  for (const [before, after] of patches) source = uniqueReplace(source, before, after);
  return source;
}
