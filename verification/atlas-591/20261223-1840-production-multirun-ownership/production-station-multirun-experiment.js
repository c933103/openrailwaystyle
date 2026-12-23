// Fixture experiment: actual station source/style semantics and a plain localized section.
// Do not enable until all anchor/collision and runtime equivalence cases are tested.
function atlasProductionScope(layer,feature){
 const p=feature.properties??{},m=layer.metadata??{};
 if(feature.type!=="Point"||m['atlas:semantics-version']!==1||m['atlas:group']!=='stations'||m['atlas:localize']!==true
 ||!['station','halt','tram_stop'].includes(p.feature))return false;
 const source=layer.source,sourceLayer=layer.sourceLayer;
 if(source==='stationMajor')return /^station-major-[3-6]-names$/.test(layer.id)&&p.curated===true&&
   /^(?:node|way|relation)-[1-9]\d*$/.test(p.id??'');
 const group={stationLow:'standard_railway_text_stations_low',stationMed:'standard_railway_text_stations_med',stations:'standard_railway_text_stations'}[source];
 if(!group||sourceLayer!==group)return false;
 const family=source==='stations'?['stations','detail']:[source];
 return family.some(n=>new RegExp('^station-'+n+'-(?:mover|light-rail|metro|halt|small|normal|large)-names$').test(layer.id))
    && /^(?:node|way|relation)-[1-9]\d*(?:-[a-z0-9_]+)*$/.test(p.id??'');
}
const atlasPlainForm=c=>(c>=0xF0000&&c<0xF02AC)||(c>=0xF0300&&c<0xF0DB0);
const atlasPlainGlue=c=>[0x20,0x180b,0x180c,0x180d,0x180e,0x180f,0x202f,0x200d,0x200c,0x180a].includes(c);
function atlasPartitionPlain(text){
 const sec=text.sections;
 if(!Array.isArray(sec)||sec.length!==1||sec[0].image||typeof sec[0].text!=='string')return null;
 const chars=[...sec[0].text],form=c=>atlasPlainForm(c.codePointAt(0)),glue=c=>atlasPlainGlue(c.codePointAt(0));
 const groups=[],horizontal=[];let last=0;
 for(let i=0;i<chars.length;){
  if(!form(chars[i])){i++;continue;}
  const start=i;let end=i+1,scan=end;
  while(scan<chars.length&&(form(chars[scan])||glue(chars[scan]))){
   if(form(chars[scan]))end=scan+1;
   scan++;
  }
  // Joining controls attached to the final native glyph remain native; an
  // ordinary trailing space is a separator, not part of the native advance.
  while(end<chars.length&&glue(chars[end])&&chars[end]!==' ')end++;
  const prefix=chars.slice(last,start).join('').trim();
  if(prefix)horizontal.push(prefix);
  groups.push(chars.slice(start,end).join(''));last=end;i=end;
 }
 const lastHorizontal=chars.slice(last).join('').trim();
 if(lastHorizontal)horizontal.push(lastHorizontal);
 if(!groups.length||!horizontal.length)return null;
 return {natives:groups,horizontal:horizontal.join(' ')};
}
function atlasPlainOrientations(text,glyphMap,glyphPositions,imagePositions,font,maxWidth,lineHeight,spacing,offset,wm,layoutSize,sizeThisZoom,layer,feature,anchors){
 if(!atlasProductionScope(layer,feature)||!isFinite(maxWidth)||!anchors?.values)return null;
 const parts=atlasPartitionPlain(text);if(!parts)return null;
 const justify=new Set(anchors.values.filter((_,i)=>i%2===0).map(Ly));
 // Collision box extent includes text-padding on both sides. Worker Oy
 // converts shaping units with layoutSize/24; padding is already CSS px.
 const padding=layer.layout.get('text-padding');
 if(!Number.isFinite(padding)||!Number.isFinite(layoutSize)||layoutSize<=0)return null;
 const paddingUnits=padding*Ih/layoutSize;
 const output={}; const select=value=>({sections:[{...text.sections[0],text:value}]});
 for(const j of justify){
  const nativeShapes=parts.natives.map(part=>sp(select(part),glyphMap,glyphPositions,imagePositions,font,maxWidth,lineHeight,'center','left',spacing,offset,wm,false,layoutSize,sizeThisZoom));
  const ns=nativeShapes[0];
  const hs=sp(select(parts.horizontal),glyphMap,glyphPositions,imagePositions,font,maxWidth,lineHeight,'center','left',spacing,offset,wm,false,layoutSize,sizeThisZoom);
  if(nativeShapes.some(n=>!n||n.iconsInText||n.verticalizable)||!hs||hs.iconsInText||hs.verticalizable)return null;
  const nativeInk=nativeShapes.map(n=>n.positionedLines.flatMap(l=>l.positionedGlyphs).filter(g=>g.rect&&g.metrics&&atlasPlainForm(g.glyph)));
  if(nativeInk.some((ink,index)=>ink.length!==[...parts.natives[index]].filter(c=>atlasPlainForm(c.codePointAt(0))).length))return null;
  const nsG=nativeInk.flat();
  const hsG=hs.positionedLines.flatMap(l=>l.positionedGlyphs).filter(g=>g.rect&&g.metrics&&!atlasPlainGlue(g.glyph));
  if(!nsG.length||!hsG.length)return null;
  const box=gs=>({l:Math.min(...gs.map(g=>g.x+g.metrics.left*g.scale)),r:Math.max(...gs.map(g=>g.x+(g.metrics.left+g.metrics.width)*g.scale)),t:Math.min(...gs.map(g=>g.y-g.metrics.top*g.scale)),b:Math.max(...gs.map(g=>g.y+(g.metrics.height-g.metrics.top)*g.scale))});
  const move=(gs,x,y)=>{for(const g of gs){g.x+=x;g.y+=y;}};
  const first=nativeInk[0].filter(g=>Math.abs(g.x-nativeInk[0][0].x)<.001);
  const f=box(first),gap=16,space=8,pad=3;
  move(nativeInk[0],-(f.l+f.r)/2,gap-f.t);
  // Native runs keep their ordered column groups and are never collapsed
  // into a word or overlaid. Only the first column anchors the station.
  for(let index=1;index<nativeInk.length;index++){const previous=box(nativeInk[index-1]),current=box(nativeInk[index]);move(nativeInk[index],previous.r+space-current.l,gap-current.t);}
  const v=box(nsG),side=Math.max(-v.l,v.r),G=Math.ceil(side+pad);
  const set=new Set(hsG),rows=hs.positionedLines.map(l=>l.positionedGlyphs.filter(g=>set.has(g))).filter(r=>r.length);
  const widths=rows.map(row=>{const b=box(row);return b.r-b.l;}),wide=Math.max(...widths);
  for(let i=0;i<rows.length;i++){const b=box(rows[i]);move(rows[i],(j==='right'?wide-widths[i]:0)-b.l,0);}
  const h=box(hsG),far=Math.max(G,side+space+h.r-h.l+pad),W=G+far;
  move(hsG,j==='right'?v.l-space-h.r:v.r+space-h.l,gap-h.t);
  const glyphs=[...nsG,...hsG],dx=j==='right'?W/2-G:G-W/2;
  move(glyphs,dx,0);
  // Non-inking positions are not used for visual extents; all shaped ink
  // remains, and the authored source text/section index remains unchanged.
  ns.positionedLines=[...nativeShapes.flatMap(n=>n.positionedLines),...hs.positionedLines];ns.text=text.toString();
  const bounds=box(glyphs);
  ns.left=-W/2;ns.right=W/2;ns.top=bounds.t-pad;ns.bottom=bounds.b+pad;
  ns.atlasPlainPaired=true;ns.atlasPlainMargin=G;ns.atlasPlainWidth=W;ns.atlasPlainPadding=paddingUnits;ns.atlasPlainNativeX=(box(first).l+box(first).r)/2;ns.atlasNativeGroups=nativeInk.map(ink=>({count:ink.length,columns:new Set(ink.map(g=>Math.round(g.x*1000)/1000)).size,ink:box(ink)}));
  output[j]=ns;
 }
 const shapes=Object.values(output),ref=shapes[0];
 if(!ref||shapes.some(s=>s.atlasPlainMargin!==ref.atlasPlainMargin||Math.abs(s.atlasPlainWidth-ref.atlasPlainWidth)>.001))return null;
 console.log('ATLAS_PRODUCTION_LAYOUT '+JSON.stringify({id:feature.properties.id,layer:layer.id,parts,shape:Object.fromEntries(Object.entries(output).map(([j,s])=>[j,{G:s.atlasPlainMargin,W:s.atlasPlainWidth,nativeX:s.atlasPlainNativeX,paddingUnits:s.atlasPlainPadding,top:s.top,bottom:s.bottom,groups:s.atlasNativeGroups}]))}));
 return output;
}
function atlasPlainOffsets(anchors,orientations){
 const v=anchors?.values;if(!v)return anchors;
 const wanted=v.filter((_,i)=>i%2===0).map(Ly);
 if(wanted.some(j=>!orientations.horizontal[j]?.atlasPlainPaired))return anchors;
 return {values:v.map((entry,index)=>{if(index%2===0)return entry;const j=Ly(v[index-1]),shape=orientations.horizontal[j];
  return [j==='left'?-shape.atlasPlainMargin-shape.atlasPlainPadding:j==='right'?shape.atlasPlainMargin+shape.atlasPlainPadding:-shape.atlasPlainNativeX,entry[1]];
 })};
}
