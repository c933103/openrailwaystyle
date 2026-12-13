// Experimental fixed-geometry station labels. One feature, one collision envelope.
// The traditional run defines the offset basis; companion ink enlarges only collision.
// No production wiring. A single contiguous traditional run and native horizontal
// point placement are qualified here; other input stays on the exact stock path.
export function atlasStationScriptFrame(shaping, offset) {
  const isForm = code => (code >= 0xf0000 && code < 0xf02ac) || (code >= 0xf0300 && code < 0xf0db0);
  const isGlue = code => [0x20,0x180e,0x202f,0x200c,0x200d,0x180a].includes(code);
  const gs=shaping.positionedLines.flatMap(line=>line.positionedGlyphs);
  const start=gs.findIndex(g=>isForm(g.glyph)), end=gs.findLastIndex(g=>isForm(g.glyph));
  if(start<0||gs.slice(start,end+1).some(g=>!isForm(g.glyph)&&!isGlue(g.glyph))||
      gs.some(g=>g.imageName||g.vertical)) return null;
  // Native getGlyphQuads uses four texel padding for fonts, with the
  // rect dimensions scaled back down for double-resolution bitmaps.
  const extent=glyphs=>{
    const b={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
    for(const g of glyphs){
      if(!g.rect||!g.metrics.width||!g.metrics.height)continue;
      const scale=g.scale, res=g.metrics.isDoubleResolution?2:1;
      const x=g.x+(g.metrics.left-4)*scale, y=g.y+(-g.metrics.top-4)*scale;
      b.left=Math.min(b.left,x); b.top=Math.min(b.top,y);
      b.right=Math.max(b.right,x+g.rect.w/res*scale); b.bottom=Math.max(b.bottom,y+g.rect.h/res*scale);
    }
    return b.right>b.left&&b.bottom>b.top?b:null;
  };
  const vertical=gs.slice(start,end+1), preceding=gs.slice(0,start), following=gs.slice(end+1);
  const v=extent(vertical), pre=extent(preceding), post=extent(following);
  if(!v)return null;
  const vw=v.right-v.left,vh=v.bottom-v.top, vx=-(v.left+v.right)/2,vy=-(v.top+v.bottom)/2;
  const move=(glyphs,x,y)=>{for(const g of glyphs){g.x+=x;g.y+=y;}};
  move(vertical,vx,vy);
  if(pre)move(preceding,-vw/2-8-pre.right,-(pre.top+pre.bottom)/2);
  if(post)move(following,vw/2+8-post.left,-(post.top+post.bottom)/2);
  const full=extent(gs);
  for(const k of ['left','right']) shaping[k]=full[k]+offset[0];
  for(const k of ['top','bottom']) shaping[k]=full[k]+offset[1];
  const glyphBounds=gs.flatMap(g=>{
    if(!g.rect||!g.metrics.width||!g.metrics.height) return [];
    const q=g.scale,res=g.metrics.isDoubleResolution?2:1;
    const x=g.x+offset[0]+(g.metrics.left-1)*q;
    const y=g.y+offset[1]+(-g.metrics.top-1)*q;
    return [[x,y,x+(g.rect.w/res-6)*q,y+(g.rect.h/res-6)*q]];
  });
  return [vw,vh,glyphBounds];
}
