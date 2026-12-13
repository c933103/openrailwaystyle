import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const [source,target]=process.argv.slice(2);
const js=readFileSync(source,'utf8');
assert.equal(createHash('sha256').update(js).digest('hex'),'dfa2e65fb387a17bfe9164243d40d01f5f99d58153325ebae982a85b42e68798');
const from=`  move(vertical,vx,vy);
  if(pre)move(preceding,-vw/2-8-pre.right,-(pre.top+pre.bottom)/2);
  if(post)move(following,vw/2+8-post.left,-(post.top+post.bottom)/2);`;
assert.equal(js.split(from).length,2);
// Inert companion layout: anchor a whole already-shaped label as a block.
// This does not regroup or lay out its scripts a second time.
writeFileSync(target,js.replace(from,'  move(gs,vx,vy);'));
