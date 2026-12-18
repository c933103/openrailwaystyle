const names=['原宿','代々木八幡','表参道','明治神宮前〈原宿〉'];
const modes=['trace','named','initial-ja','chromium'];
const output={};
for(const mode of modes){
 const r=require('./0040-'+mode+'.json'), c=r.cases[0];
 output[mode]={browser:r.engine,data:r.data,viewport:[c.width,c.height,c.dpr],frames:c.stages.motion.first.map(f=>({
  tag:f.tag, frame:f.frame?.frame, center:f.center,transform:f.transform,fontFaceSet:f.input.font,
  measureCount:f.input.measure.length, layerDrawCounts:f.count,pixelHash:f.h,
  labels:Object.fromEntries(names.map(n=>{const l=f.input.layout.find(x=>x.text===n);return [n,l?{px:l.px,py:l.py,x:l.x,y:l.y,anchor:l.anchor,width:l.width,font:l.font,measured:f.input.measure.find(x=>x.t===n&&x.f===l.font)?.w}:null]}))
 }))};
}
console.log(JSON.stringify(output,null,2));
