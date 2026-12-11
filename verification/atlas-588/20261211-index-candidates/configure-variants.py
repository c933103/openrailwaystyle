from pathlib import Path
import sys
d=Path(sys.argv[1])
p=d/'styles/han-region.mjs';s=p.read_text();v=sys.argv[2]
if v=='numeric':
 s=s.replace("const OTHER = 2;","const OTHER = 2;\nconst cellKey = (x,y) => x*2**20+y;")
 s=s.replace('add(cells, '+chr(96)+'${x},${y}'+chr(96)+', s)','add(cells, cellKey(x,y), s)')
 s=s.replace('const key = '+chr(96)+'${Math.floor(lon*CELL)},${Math.floor(lat*CELL)}'+chr(96)+', near', 'const key = cellKey(Math.floor(lon*CELL),Math.floor(lat*CELL)), near')
 assert 'cellKey(x,y)' in s and 'key = cellKey(Math.floor' in s
if v=='prebuilt':
 a=s.index('function index(');b=s.index('function distance(',a);
 s="import PACKED from './han-region-prebuilt.mjs';\n"+s[s.index('\n')+1:a]+'''function words(base) {
  const str=atob(base), out=new Int32Array(str.length/4);
  for(let j=0,i=0;j<str.length;j+=4,i++)out[i]=str.charCodeAt(j)|(str.charCodeAt(j+1)<<8)|(str.charCodeAt(j+2)<<16)|(str.charCodeAt(j+3)<<24);
  return out;
}
function index(name) {
  const [scale,sz,bk,bo,bi,ck,co,ci]=PACKED[name];
  const raw=words(sz), segments=[];
  for(let j=0;j<raw.length;j+=5)segments.push([raw[j]/scale,raw[j+1]/scale,raw[j+2]/scale,raw[j+3]/scale,raw[j+4]]);
  const directory=new Map();
  const directoryFor=(k,o,i)=>{const keys=words(k),ofs=words(o),ids=words(i);return {get(x){let lo=0,hi=keys.length;while(lo<hi){let m=(lo+hi)>>>1;if(keys[m]<x)lo=m+1;else hi=m;}
    if(keys[lo]!==x)return undefined;
    // Public reach/inside only require an iterable; do not build member arrays.
    return {[Symbol.iterator]:function*(){for(let v=ofs[lo];v<ofs[lo+1];v++)yield segments[ids[v]];}};
  }};};
  return {bands:directoryFor(bk,bo,bi),cells:directoryFor(ck,co,ci),uniform:directory};
}
const cellKey=(x,y)=>x*2**20+y;
'''+s[b:]
 key='const key = '+chr(96)+'${Math.floor(lon*CELL)},${Math.floor(lat*CELL)}'+chr(96)+', near'
 assert key in s
 s=s.replace(key,'const key = cellKey(Math.floor(lon*CELL),Math.floor(lat*CELL)), near')
 s=s.replace('index(...INLAND)','index("inland")').replace('index(...CJKV)','index("cjkv")').replace('index(...CHINESE)','index("zh")')
 s=s.replace('Object.entries(AREAS).map(([code, polygons]) => [code, index(polygons, [], 10000)])','["CN","TW","HK","MO"].map(code => [code, index(code)])')
 assert '...INLAND' not in s and 'Object.entries(AREAS)' not in s
 for touch in ('CN','TW','HK','MO'): assert touch in s
p.write_text(s)
