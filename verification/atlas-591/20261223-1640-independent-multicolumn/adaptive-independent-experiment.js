// Test-only proof. Leave stock Mongolian shaping intact for all other layers.
// The fixture marks the station-only layer and typed ID explicitly; production
// must carry a validated station role through its actual style/worker boundary.
function atlasStationPairShape(shaping,justify,layer,feature,anchors){
 if(layer.id!=='station-pair-combined-names'||!/^node-[1-9][0-9]*$/.test(feature.properties?.id??'')
    ||feature.properties?.role!=='station'||!['left','right'].includes(justify)||!anchors
    ||shaping.iconsInText||shaping.verticalizable)return;
 const isForm=c=>(c>=0xF0000&&c<0xF02AC)||(c>=0xF0300&&c<0xF0DB0);
 const isGlue=c=>[0x20,0x180e,0x202f,0x200d,0x180a].includes(c);
 const glyphs=shaping.positionedLines.flatMap(l=>l.positionedGlyphs).filter(g=>g.rect&&g.metrics&&!isGlue(g.glyph));
 const native=glyphs.filter(g=>isForm(g.glyph));if(!native.length)return;
 // The prototype only accepts one contiguous native run. A separate run
 // needs an explicit second column group, not silent overlap.
 const horizontal=glyphs.filter(g=>!isForm(g.glyph));
 const firstIndex=glyphs.findIndex(g=>isForm(g.glyph)),lastIndex=glyphs.findLastIndex(g=>isForm(g.glyph));
 if(glyphs.slice(firstIndex,lastIndex+1).some(g=>!isForm(g.glyph)&&!isGlue(g.glyph)))return;
 const box=gs=>({l:Math.min(...gs.map(g=>g.x+g.metrics.left*g.scale)),r:Math.max(...gs.map(g=>g.x+(g.metrics.left+g.metrics.width)*g.scale)),
 t:Math.min(...gs.map(g=>g.y-g.metrics.top*g.scale)),b:Math.max(...gs.map(g=>g.y+(g.metrics.height-g.metrics.top)*g.scale))});
 const move=(gs,x,y)=>{for(const g of gs){g.x+=x;g.y+=y;}};
 const firstColumn=native.filter(g=>Math.abs(g.x-native[0].x)<0.001);
 const first=box(firstColumn),gap=16,space=8,pad=3;
 move(native,-(first.l+first.r)/2,gap-first.t);
 const v=box(native),side=Math.max(-v.l,v.r),G=Math.ceil(side+pad);
 let far=G;
 if(horizontal.length){
   const set=new Set(horizontal),rows=shaping.positionedLines.map(l=>l.positionedGlyphs.filter(g=>set.has(g))).filter(row=>row.length);
   const widths=rows.map(row=>{const b=box(row);return b.r-b.l;}),wide=Math.max(...widths);
   rows.forEach((row,i)=>{const b=box(row);move(row,(justify==='right'?wide-widths[i]:0)-b.l,0);});
   const h=box(horizontal),hw=h.r-h.l;
   far=Math.max(G,side+space+hw+pad);
   move(horizontal,justify==='left'?v.r+space-h.l:v.l-space-h.r,gap-h.t);
 }
 const W=G+far;move(glyphs,justify==='left'?G-W/2:W/2-G,0);
 const b=box(glyphs);
 shaping.left=-W/2;shaping.right=W/2;shaping.top=b.t-pad;shaping.bottom=b.b+pad;
 shaping.atlasPaired=true;shaping.atlasPairMargin=G;shaping.atlasPairWidth=W;
 console.log('ATLAS_PAIR_LAYOUT '+JSON.stringify({justify,G,W,columns:new Set(native.map(g=>Math.round(g.x*1000)/1000)).size,first:box(firstColumn),native:box(native),union:{l:shaping.left,r:shaping.right,t:shaping.top,b:shaping.bottom}}));
}
function atlasPairOffsets(anchors,orientations){
 const left=orientations.horizontal.left,right=orientations.horizontal.right;
 // Only the station-only shapes with equal collision bounds use measured
 // offsets. Both anchor choices must exist and agree; no generic changes.
 if(!left?.atlasPaired||!right?.atlasPaired||left.atlasPairMargin!==right.atlasPairMargin||Math.abs(left.atlasPairWidth-right.atlasPairWidth)>0.001)return anchors;
 const v=anchors?.values;if(!v||v.length!==4||!v.includes('left')||!v.includes('right'))return anchors;
 const G=left.atlasPairMargin;
 return {values:v.map((entry,index)=>index%2?[v[index-1]==='left'?-G:G,entry[1]]:entry)};
}

function atlasIndependentPair(text,glyphMap,glyphPositions,imagePositions,font,maxWidth,lineHeight,justify,spacing,offset,wm,layoutSize,sizeThisZoom,layer,feature,anchors){
 if(layer.id!=='station-pair-combined-names'||!/^node-[1-9][0-9]*$/.test(feature.properties?.id??'')||feature.properties?.role!=='station'
   ||!['left','right'].includes(justify)||!anchors||!isFinite(maxWidth))return null;
 const isForm=c=>(c>=0xF0000&&c<0xF02AC)||(c>=0xF0300&&c<0xF0DB0);
 const isGlue=c=>[0x20,0x180e,0x202f,0x200d,0x180a].includes(c);
 const sections=text.sections;if(!Array.isArray(sections)||sections.some(section=>section.image))return null;
 const natives=sections.map((section,i)=>[...section.text].some(ch=>isForm(ch.codePointAt(0)))?i:-1).filter(i=>i>=0);
 if(natives.length!==1||![...sections[natives[0]].text].every(ch=>isForm(ch.codePointAt(0))||isGlue(ch.codePointAt(0))))return null;
 const nativeIndex=natives[0];
 // Blank, rather than filter, original formatted sections to retain exact sectionIndex for paint evaluation.
 const select=native=>({sections:sections.map((section,index)=>({...section,text:(index===nativeIndex)===native?section.text:''}))});
 const ns=sp(select(true),glyphMap,glyphPositions,imagePositions,font,maxWidth,lineHeight,'center','left',spacing,offset,wm,false,layoutSize,sizeThisZoom);
 if(!ns||ns.verticalizable||ns.iconsInText)return null;
 const hs=sp(select(false),glyphMap,glyphPositions,imagePositions,font,maxWidth,lineHeight,'center','left',spacing,offset,wm,false,layoutSize,sizeThisZoom);
 if(hs&&(hs.verticalizable||hs.iconsInText))return null;
 // Separate native wrapping before grouping; never derive vertical column breaks from mixed horizontal rows.
 ns.positionedLines=[...ns.positionedLines,...(hs?hs.positionedLines:[])];
 ns.text=text.toString();
 atlasStationPairShape(ns,justify,layer,feature,anchors);
 return ns.atlasPaired?ns:null;
}
