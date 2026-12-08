import {patchNativeStationAnchorBridge} from './native-anchor-bridge.mjs';

// Keep genuine native shaping and section styles, and decouple just the
// station label's two layout frames. The primary text retains the usual
// shaping path. No change to tile feature identification or text lookup.
function atlasComposeNativeStation(layer, feature, nativeShape, ...args) {
  const regular = () => nativeShape(feature, ...args);
  if (!/^station-.*-names$/.test(layer.id) || !feature?.sections?.length ||
      feature.sections.some(section => section.image) || !Number.isFinite(args[4])) return regular();
  const sections = feature.sections;
  const units = sections.flatMap((section,i) => [...section.text].map(ch => ({i,ch})));
  const isForm = ch => {
    const u=ch.codePointAt(0);
    return (u >= 0xf0000 && u < 0xf02ac) || (u >= 0xf0300 && u < 0xf0db0);
  };
  const isGlue = ch => /^[ \u180a\u180e\u200d\u202f]$/u.test(ch);
  const a = units.findIndex(x => isForm(x.ch));
  const b = units.findLastIndex(x => isForm(x.ch));
  if (a < 0 || units.slice(a,b+1).some(x => !isForm(x.ch) && !isGlue(x.ch))) return regular();
  const trim = seq => {
    const first=seq.findIndex(x=>x.ch.trim()!==''), last=seq.findLastIndex(x=>x.ch.trim()!=='');
    return first<0 ? [] : seq.slice(first,last+1);
  };
  const head = trim(units.slice(0,a)), tail = trim(units.slice(b+1));
  const hasHorizontal = head.length || tail.length;
  // Keep section objects and their style; consolidate adjacent characters
  // from the same original section. Keep a separation when the companion
  // text brackets the Mongolian column.
  function formatted(seq) {
    const runs=[];
    for(const {i,ch} of seq) {
      const last=runs.at(-1);
      if(last?.i===i)last.text+=ch;
      else runs.push({i,text:ch});
    }
    const value=new feature.constructor(runs.map(({i,text})=>
      Object.assign(Object.create(Object.getPrototypeOf(sections[i])), sections[i], {text})));
    const result=nativeShape(value,...args);
    // Native quad paint reads the original feature's Formatted section by
    // index; splitting creates new local indices that must not escape.
    if(result)for(const line of result.positionedLines)for(const glyph of line.positionedGlyphs)
      glyph.sectionIndex=runs[glyph.sectionIndex].i;
    return result;
  }
  const mongolian = formatted(units.slice(a,b+1));
  const horizontal = hasHorizontal
    ? formatted([...head,...(head.length&&tail.length?[{i:tail[0].i,ch:'\n'}]:[]),...tail])
    : null;
  if (!mongolian || (hasHorizontal && !horizontal)) return regular();
  // Native advance widths describe how to lay glyphs out, not the visible
  // center of this rotated font. Derive its independent horizontal reference
  // from the outline bearings, before adding the companion. SDF padding is
  // symmetric and is not part of the visible ink. Preserve the original
  // justification/candidate offset and vertical clearance.
  const glyphs = mongolian.positionedLines.flatMap(line => line.positionedGlyphs);
  const visible = glyphs.filter(g => g.metrics.width > 0 && g.metrics.height > 0);
  if (!visible.length || visible.some(g => g.vertical || g.imageName)) return regular();
  const inkLeft = Math.min(...visible.map(g => g.x+g.metrics.left*g.scale));
  const inkRight = Math.max(...visible.map(g => g.x+(g.metrics.left+g.metrics.width)*g.scale));
  const correction = -(inkLeft+inkRight)*.5;
  if (!Number.isFinite(correction)) return regular();
  for (const g of glyphs) g.x += correction;
  mongolian.left += correction;
  mongolian.right += correction;
  function ink(shape) {
    const box=[shape.left,shape.top,shape.right,shape.bottom];
    for(const line of shape.positionedLines)for(const g of line.positionedGlyphs) {
      const m=g.metrics;
      if(!m.width || !m.height) continue;
      box[0]=Math.min(box[0],g.x+(m.left-1)*g.scale);
      box[1]=Math.min(box[1],g.y-(m.top+1)*g.scale);
      box[2]=Math.max(box[2],g.x+(m.left+m.width-1)*g.scale);
      box[3]=Math.max(box[3],g.y+(m.height-m.top-1)*g.scale);
    }
    return box;
  }
  const base=ink(mongolian);
  const reference=[mongolian.left,mongolian.top,mongolian.right,mongolian.bottom];
  if (!horizontal) return {
    ...mongolian,text:feature.toString(),
    left:base[0],top:base[1],right:base[2],bottom:base[3],
    atlasStationReference:reference,
  };
  const companion=ink(horizontal);
  // Native station candidates share some justifications (including top and
  // bottom). A lateral companion keeps its clearance from the traditional
  // column without depending on the selected candidate's vertical direction.
  const lineHeight=args[5];
  const dx=base[2]-companion[0]+Math.max(3,lineHeight*0.24);
  const dy=base[1]-companion[1];
  for(const line of horizontal.positionedLines)for(const glyph of line.positionedGlyphs) {
    glyph.x+=dx; glyph.y+=dy;
  }
  return {
    ...mongolian,text:feature.toString(),
    positionedLines: [...mongolian.positionedLines,...horizontal.positionedLines],
    left: Math.min(base[0],companion[0]+dx),
    top: Math.min(base[1],companion[1]+dy),
    right: Math.max(base[2],companion[2]+dx),
    bottom: Math.max(base[3],companion[3]+dy),
    // Match native shift for a pure station label. Collision bounds are
    // formed from both shaped boxes and glyph ink and are not replaced.
    atlasStationReference:reference,
  };
}

export function patchStationComposition(source) {
  const use='sp(g,e.glyphMap,e.glyphPositions,e.imagePositions,p,b,l,"center",i,a,v,t.ax.horizontal,!1,d,f)';
  const where='function sp(e,n,r,i,s,o,a,l,u,c,h,p,f,d,y){';
  const edit=(s,from,to)=>{
    if(s.split(from).length!==2)throw new Error('Pinned station shaping hook changed: '+from);
    return s.replace(from,()=>to);
  };
  source=edit(source,where,atlasComposeNativeStation.toString()+'\n'+where);
  // This is the native variable-anchor branch. "i" is the per-anchor
  // justification in this loop; the actual layer is e.bucket.layers[0].
  source=edit(source,use,`atlasComposeNativeStation(e.bucket.layers[0],g,sp,${use.slice(5,-1)})`);
  return patchNativeStationAnchorBridge(source);
}
