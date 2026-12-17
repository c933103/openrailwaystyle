import fs from 'node:fs';
import {createHash} from 'node:crypto';
const names=['keep-railway-stations','keep-stations-railway','release-railway-stations','release-stations-railway'];
const result = {};
for (const stem of names) {
  const raw=fs.readFileSync(stem+'.json');
  const run=JSON.parse(raw);
  const scenarios={};
  for (const [scene,arms] of Object.entries(run.arms)) {
    scenarios[scene]={};
    for (const [arm,frames] of Object.entries(arms)) {
      scenarios[scene][arm]=frames.map(frame=>Object.entries(frame).reduce((s,[tile,t])=>{
        s[Number(tile.startsWith('/tile/stations/'))]+=t.decoded;
        s[2]=Math.max(s[2],t.peakUnits);
        return s;
      },[0,0,0]));
    }
  }
  result[stem]={sha256:createHash('sha256').update(raw).digest('hex'),verified:run.orderedOutputsVerified,scenarios};
}
console.log(JSON.stringify(result));
