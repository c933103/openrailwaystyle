import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {patchNativeStationAnchorBridge} from './native-anchor-bridge.mjs';

const bytes = await readFile(process.argv[2]);
const hash = createHash('sha256').update(bytes).digest('hex');
assert.equal(hash, '270223788b5bac232fb4c0e26fdfb4f46a40b378e713b9ba5b7ffc2ae5405038');
const original = bytes.toString();
function inject(source, needle, code) {
  assert.equal(source.split(needle).length, 2);
  return source.replace(needle, () => code + needle);
}
function run(source) {
  // Expose native classes only to this isolated executable test. The worker
  // payload roundtrips through the distribution's own transferable codec.
  source = inject(source, 'ds("SymbolBucket",kp,',
    'globalThis.sharedProbe={Bucket:kp,get Collision(){return Ey},serialize:xs,deserialize:vs,get Box(){return Co},' +
    'record:typeof atlasRecordStationReference==="undefined"?()=>{}:atlasRecordStationReference,exports:t};');
  source = inject(source, 'e.setWorkerUrl=function(e){t.c.WORKER_URL=e;};',
    'globalThis.mainProbe={Placement:ft,shift:mt};');
  const realm = vm.createContext({ console, URL, Blob, AbortSignal, AbortController, DOMException, TextDecoder, TextEncoder, ImageData:class ImageData{}, setTimeout, clearTimeout });
  vm.runInContext(source, realm, {filename:'maplibre-atlas.7.probe.js'});
  return vm.runInContext(`(() => {
    const {Bucket,Collision,serialize,deserialize,Box,record,exports:{aM:Anchor}}=sharedProbe;
    const {Placement,shift}=mainProbe;
    const cases=[];
    for (const scale of [0.65,1,2.24]) for (const padding of [[0,0,0,0],[3,9,7,4]])
      for (const anchor of ['center','left','right','top','bottom','top-left','top-right','bottom-left','bottom-right'])
        for(const mode of ['single','station','unmarked','line','rotated']) {
          const bucket=Object.create(Bucket.prototype);
          const boxes=new Box();
          const reference={left:-15.26,top:-20.44,right:19.84,bottom:42.67};
          const mixed={left:-137.25,top:-59.11,right:124.82,bottom:84.31};
          const hasReference=mode==='station'||mode==='line'||mode==='rotated', angle=mode==='rotated'?15:0;
          const template=mode==='single'?reference:mixed;
          const shape={...template};
          if(hasReference)shape.atlasStationReference=[reference.left,reference.top,reference.right,reference.bottom];
          boxes.emplaceBack(22,34,0,0,1,1,17,1,1); // earlier different symbol
          const feature=new Collision(boxes,{x:90,y:36},27,1,1,shape,scale,padding,false,angle);
          record(bucket,feature,shape,scale,padding,mode==='line',angle);
          const controlBox=new Box();
          new Collision(controlBox,{x:90,y:36},27,1,1,template,scale,padding,false,angle);
          const referenceBox=new Box();
          new Collision(referenceBox,{x:90,y:36},27,1,1,reference,scale,padding,false,0);
          const reread=deserialize(serialize(bucket, []));
          const deserializedBoxes=deserialize(serialize(boxes, []));
          const {textBox:box,textFeatureIndex}=reread._deserializeCollisionBoxesForSymbol(
             deserializedBoxes,1,2,0,0,0,0,0,0);
          const native=controlBox.get(0), base=referenceBox.get(0);
          const collisionUnchanged=['x1','y1','x2','y2','anchorPointX','anchorPointY'].every(k=>box[k]===native[k]);
          const shouldUseReference=mode==='station';
          const expectedBox=shouldUseReference?base:native;
          let collision;
          const pl=Object.create(Placement.prototype);
          Object.assign(pl,{variableOffsets:{},placedOrientations:{},markUsedJustification(){},
            collisionIndex:{placeCollisionBox(...a){collision=a;return {placeable:true}}}});
          const result=pl.attemptAnchorPlacement({textAnchor:Anchor[anchor],textOffset0:9,textOffset1:-5},
            box,box.x2-box.x1,box.y2-box.y1,scale,false,false,1,null,null,{},'never',{crossTileID:27},reread,1,[0,0],[0,0]);
          const out=pl.variableOffsets[27];
          const replay=shift(out.anchor,out.width,out.height,out.textOffset,out.textBoxScale);
          const expected=shift(anchor,expectedBox.x2-expectedBox.x1,expectedBox.y2-expectedBox.y1,[9,-5],scale);
          cases.push({mode,anchor,correct:result.shift.x===expected.x&&result.shift.y===expected.y,
            replay:replay.x===result.shift.x&&replay.y===result.shift.y,
            collision:collisionUnchanged&&collision[0]===box&&collision[10]===result.shift,
            identity:textFeatureIndex===27});
        }
    return JSON.stringify(cases);
  })()`, realm);
}
const old = JSON.parse(run(original));
const fixed = JSON.parse(run(patchNativeStationAnchorBridge(original)));
assert.equal(old.length, 270);
assert.equal(old.filter(x => !x.correct && x.mode === 'station').length, 48);
assert.ok(old.every(x => x.collision && x.replay && x.identity));
assert.ok(fixed.every(x => x.correct && x.collision && x.replay && x.identity));
console.log(JSON.stringify({inputSha256:hash,cases:fixed.length,oldStationDrifts:old.filter(x=>!x.correct).length,
  patchedStationDrifts:fixed.filter(x=>!x.correct).length,collisionChanged:0,replayChangedRelativeToPlacement:0,identityChanged:0},null,2));
