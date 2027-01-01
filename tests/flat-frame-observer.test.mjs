import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {compileFlatFrame} from '../styles/flat-frame.mjs';
import {observeFlatFrames} from '../scripts/checks/flat-frame-observer.mjs';

test('browser witnesses follow one real painter transaction, not one clearRect',()=>{
  const events=[];
  class Context {
    canvas={width:625,height:375,matches:s=>s==='canvas.atlas-flat-preview'};
    globalAlpha=1;
    globalCompositeOperation='source-over';
    getTransform(){return {a:1.25,b:0,c:0,d:1.25,e:0,f:0};}
    stack=[];
    save(){this.stack.push(this.globalAlpha);}
    restore(){this.globalAlpha=this.stack.pop();}
    clearRect(){events.push('clear');}
    fillRect(){events.push('fill');}
  }
  // As in Playwright, the injected function cannot capture module scope.
  runInNewContext('('+observeFlatFrames.toString()+')()',{
    CanvasRenderingContext2D:Context,window:{onAtlasFixtureFrame:()=>events.push('frame')}
  });
  const ctx=new Context(),camera={width:500,height:300,zoom:9};
  const background={id:'base',type:'background',paint:{'background-color':'#aabbcc'}};
  const paint=layers=>compileFlatFrame(layers)(ctx,camera,new Map());
  paint([background]);paint([]);
  paint([{...background,paint:{'background-opacity':.5}}]);
  paint([background,{...background,id:'second'}]);
  assert.deepEqual(events,['fill','frame','clear','frame','clear','frame','fill','fill','frame','fill']);
  events.length=0;
  const unrelated=new Context();
  unrelated.canvas.matches=()=>false;
  unrelated.save();unrelated.clearRect(0,0,500,300);unrelated.restore();
  ctx.save();ctx.fillRect(0,0,15,10);ctx.restore();
  ctx.save();ctx.clearRect(1,0,500,300);ctx.restore();
  assert.deepEqual(events,['clear','fill','clear']);
});
