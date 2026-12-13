from pathlib import Path
import sys
root=Path(sys.argv[1]); out=Path(sys.argv[2]);out.mkdir(parents=True,exist_ok=True)
path=root/'styles/flat-mongolian-label.mjs'
s=path.read_text()
s=s.replace("import {hasMongolian, mongolianSegments}", "import {hasMongolian, isMongolianCharacter, mongolianSegments}")
s=s.replace('export function flatMongolianRuns(text){\n  const parts=mongolianSegments(text), result=[];',r'''export function flatMongolianRuns(text,{nativeMarks=false}={}){
  let parts=mongolianSegments(text);
  if(nativeMarks&&/[\p{Letter}]/u.test([...text].filter(isMongolianCharacter).join(''))){
    const tagged=[];
    for(const part of parts)for(const c of part.text){
      const mongolian=part.mongolian||/[\u1800-\u180A]/u.test(c);
      if(tagged.at(-1)?.mongolian===mongolian)tagged.at(-1).text+=c;
      else tagged.push({text:c,mongolian});
    }
    parts=tagged;
  }
  const result=[];''')
s=s.replace('mongolianFont,maxWidth){','mongolianFont,maxWidth,options){')
s=s.replace('flatMongolianRuns(line)){','flatMongolianRuns(line,options)){')
assert 'const result=[];' in s
(out/path.name).write_text(s)
path=root/'styles/flat-labels.mjs'
s=path.read_text()
a=s.index('// Station scripts share the stop reference')
b=s.index('export function drawFlatTextLabels',a)
s=s[:a]+s[b:]
a=s.index('        const scriptSplit=stationPoint')
b=s.index('        // Don',a)
s=s[:a]+'''        const layout=mongolian?flatMongolianLayout(context,text,size,context.font,
          mongolianFont,label.maxWidth,{nativeMarks:stationPoint}):null;
        // Fixture candidate: align the first authored native run, then move the
        // entire measured block. Do not collect or reorder either script.
        const nativeReference=stationPoint?layout?.pieces.find(piece=>piece.rotated)?.rect:null;
'''+s[b:]
a=s.index('          const x=px+(ox*cs-oy*sn)*size+(sideX-1)*width/2')
b=s.index('          if(extent.right',a)
s=s[:a]+'''          const ref=nativeReference??{left:0,right:width,top:0,bottom:height};
          const x=px+(ox*cs-oy*sn)*size+(sideX-1)*(ref.right-ref.left)/2+sideX*radial-ref.left;
          const y=py+(ox*sn+oy*cs)*size+(sideY-1)*(ref.bottom-ref.top)/2+sideY*radial-ref.top;
          const actualLayout=layout;
          const extent={left:x,right:x+width,top:y,bottom:y+height};
'''+s[b:]
assert 'scriptSplit' not in s
(out/path.name).write_text(s)
