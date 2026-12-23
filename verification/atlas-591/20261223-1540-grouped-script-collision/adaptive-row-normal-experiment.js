// Test-only one-column adaptive station-pair layout. Native column remains
// at point-relative x=0, y=16. Left/right candidates mirror horizontal
// placement, while the collision rectangle has the same centered width.
function atlasMongolianVerticalize(shaping,writingMode,maxWidth,lineHeight,justify){
  atlasOriginalMongolianVerticalize(shaping,writingMode,maxWidth,lineHeight);
  if(writingMode===2||!isFinite(maxWidth)||shaping.iconsInText||shaping.verticalizable)return;
  const isForm=c=>(c>=0xF0000&&c<0xF02AC)||(c>=0xF0300&&c<0xF0DB0);
  const glyphs=shaping.positionedLines.flatMap(l=>l.positionedGlyphs).filter(g=>g.rect&&g.metrics);
  const native=glyphs.filter(g=>isForm(g.glyph));if(!native.length)return;
  const horizontal=glyphs.filter(g=>!isForm(g.glyph));
  const box=gs=>({l:Math.min(...gs.map(g=>g.x+g.metrics.left*g.scale)),
                  r:Math.max(...gs.map(g=>g.x+(g.metrics.left+g.metrics.width)*g.scale)),
                  t:Math.min(...gs.map(g=>g.y-g.metrics.top*g.scale)),
                  b:Math.max(...gs.map(g=>g.y+(g.metrics.height-g.metrics.top)*g.scale))});
  const move=(gs,x,y)=>{for(const g of gs){g.x+=x;g.y+=y;}};
  // One-column proof only. Production needs actual native width margin
  // propagated into symbol's variable-anchor offsets, not this 24-unit bound.
  const G=24,gap=16,space=8;
  const first=box(native),half=(first.r-first.l)/2;
  if(half+3>G||!['left','right'].includes(justify))return;
  move(native,-(first.l+first.r)/2,gap-first.t);
  const v=box(native);
  let far=G;
  if(horizontal.length){
    // Each original positioned line includes a composite-script alignment.
    // Normalize only the horizontal ink within that line before grouping;
    // otherwise the two justifications can report different layout widths.
    const set=new Set(horizontal);
    const rows=shaping.positionedLines.map(l=>l.positionedGlyphs.filter(g=>set.has(g))).filter(r=>r.length);
    const widths=rows.map(r=>{const b=box(r);return b.r-b.l;});
    const wide=Math.max(...widths);
    rows.forEach((row,i)=>{const b=box(row);move(row,(justify==='right'?wide-widths[i]:0)-b.l,0);});
    const h=box(horizontal),hw=h.r-h.l;
    far=Math.max(G,half+space+hw+3);
    move(horizontal,justify==='left'?v.r+space-h.l:v.l-space-h.r,gap-h.t);
  }
  const W=far+G;
  move(glyphs,justify==='left'?G-W/2:W/2-G,0);
  const b=box(glyphs);
  shaping.left=-W/2;shaping.right=W/2;shaping.top=b.t-3;shaping.bottom=b.b+3;
  // A single-line pair must not reuse the opposite justification's layout.
  shaping.atlasPaired=true;
  console.log('ATLAS_PAIR_LAYOUT '+JSON.stringify({justify,half,far,W,native:box(native),union:{l:shaping.left,r:shaping.right,t:shaping.top,b:shaping.bottom}}));
}
