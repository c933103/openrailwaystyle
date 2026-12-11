const fs=require('node:fs'),{SourceMapConsumer}=require('source-map');
(async()=>{
 const [mapPath,profile]=process.argv.slice(2);
 const m=await new SourceMapConsumer(JSON.parse(fs.readFileSync(mapPath)));
 const cpu=JSON.parse(fs.readFileSync(profile));
 const symbols=new Set(['o','a','U1','A3','P5','P3','R','_','k']), found=new Map();
 for(const {callFrame:f} of cpu.nodes){
  if(!f.url.includes('/tile-labels.js') || !symbols.has(f.functionName)) continue;
  const v=m.originalPositionFor({line:f.lineNumber+1,column:f.columnNumber});
  if(!v.source||!v.source.endsWith('.mjs')) continue;
  found.set([f.functionName,f.lineNumber+1,f.columnNumber].join(':'),{name:f.functionName,generatedLine:f.lineNumber+1,generatedColumn:f.columnNumber,source:v.source,sourceLine:v.line,originalName:v.name});
 }
 console.log(JSON.stringify([...found.values()].sort((a,b)=>a.generatedColumn-b.generatedColumn),null,2));m.destroy?.();
})();
