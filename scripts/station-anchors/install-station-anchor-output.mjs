import {readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {buildStationAnchorOutput} from './station-anchor-output.mjs';

export const STATION_TRACK_ANCHOR_FILE='station-track-anchors.json.gz';
// The existing builder supplies its exact compressed buffer and matching
// assembled PBF. Use explicit inputs, never whatever local release is newest.
export async function installStationAnchorOutput(pbf,report,out,stationSnapshot,settings,
 {proveFinalTracks,makeData=buildStationAnchorOutput}={}) {
 const filename=join(out,STATION_TRACK_ANCHOR_FILE);
 if(!settings)return {count:0,enabled:false};
 const {indexPath,planPath,directory}=settings;
 if(!indexPath||!planPath||!directory)throw Error('Anchor output requires an exact release index, plan and asset directory');
 const [index,plan]=await Promise.all([indexPath,planPath].map(async p=>JSON.parse(await readFile(p,'utf8'))));
 const result=await makeData({index,plan,report,directory,stationSnapshot,assembledPbf:pbf,proveFinalTracks});
 if(!result.data){await rm(filename,{force:true});return {enabled:true,count:0,reason:result.reason};}
 const tmp=join(out,'.station-track-anchors.'+randomUUID());
 try{
  await writeFile(tmp,result.data,{flag:'wx'});
  await rename(tmp,filename);
 } finally{await rm(tmp,{force:true});}
 return {enabled:true,count:result.count};
}
