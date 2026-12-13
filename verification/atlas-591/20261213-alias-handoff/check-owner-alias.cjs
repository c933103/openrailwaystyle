"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const input = process.argv[2] || "scripts/placement-0140f.local.mjs";
const source = fs.readFileSync(input, "utf8");
const m = source.match(/const splice=`(const atlasShow=new Set,atlasHide=new Set;[\s\S]*?)`;/);
assert.ok(m, "Could not extract the exact previous injected placement splice");
const captured = m[1];
const hide = "for(const id of atlasHide)if(!atlasShow.has(id))";
assert.equal(captured.split(hide).length, 2);
const amended = captured.replace(hide,
  "if(atlasHide.size)for(const id of this.__atlasStationOwners?.values()??[]){\n" +
  "  if(this.placements[id]?.text)atlasHide.delete(id);\n" +
  "  if(!atlasHide.size)break;\n}\n" + hide);
class TestOpacity {
  constructor(_previous, _dt, text, icon, skipFade) {
    this.text = text; this.icon = icon; this.skipFade = skipFade;
  }
}
function execute(splice, oldEntries, newEntries, textIds, existingIds) {
  const old = new Map(oldEntries);
  const next = new Map(newEntries);
  const placements = Object.fromEntries(textIds.map(id => [id, {text: true}]));
  const opacities = Object.fromEntries(existingIds.map(id => [id, {retained: id}]));
  new Function("t", "ut", splice).call({__atlasStationOwners:next, placements, opacities},
    {__atlasStationOwners:old}, TestOpacity);
  return Object.fromEntries(Object.entries(opacities).map(([id, state]) =>
    [id, state.retained ? "retain" : state.text ? "show" : "hide"]));
}
const tests = [
  {name:"ordinary many-alias handoff",old:[["0/node-1",10],["0/way-2",10]],next:[["0/node-1",20],["0/way-2",20]],text:[20],initial:[10],want:{10:"hide",20:"show"}},
  {name:"alias reassigned, but old native symbol still owns another placed name",old:[["0/node-1",10],["0/way-2",10],["0/node-3",30]],next:[["0/node-1",20],["0/way-2",10],["0/node-3",30]],text:[10,20,30],initial:[10,30],want:{10:"retain",20:"show",30:"retain"}},
  {name:"alias reassigned with retained owner appearing first in the next map",old:[["0/node-1",10],["0/way-2",10]],next:[["0/way-2",10],["0/node-1",20]],text:[10,20],initial:[10],want:{10:"retain",20:"show"}},
  {name:"stale owner entry is not enough to preserve undrawable text",old:[["0/node-1",10],["0/way-2",10]],next:[["0/node-1",20],["0/way-2",10]],text:[20],initial:[10],want:{10:"hide",20:"show"}},
  {name:"world copies stay independent",old:[["0/node-1",10],["1/node-1",11]],next:[["0/node-1",20],["1/node-1",11]],text:[11,20],initial:[10,11],want:{10:"hide",11:"retain",20:"show"}},
  {name:"old owner changes away and becomes new owner of a different key",old:[["0/node-1",10],["0/way-2",11]],next:[["0/node-1",20],["0/way-2",10]],text:[10,20],initial:[10,11],want:{10:"show",11:"hide",20:"show"}},
  {name:"no matching old key leaves placement fade unchanged",old:[["0/node-1",10]],next:[["0/node-2",20]],text:[20],initial:[10,20],want:{10:"retain",20:"retain"}},
  {name:"unaffected typed node and way with same number",old:[["0/node-1",10],["0/way-1",11]],next:[["0/node-1",20],["0/way-1",11]],text:[11,20],initial:[10,11],want:{10:"hide",11:"retain",20:"show"}}
];
const results = tests.map(c => ({name:c.name, want:c.want,
  baseline:execute(captured,c.old,c.next,c.text,c.initial),
  guarded:execute(amended,c.old,c.next,c.text,c.initial)}));
function passes(actual,want) {return JSON.stringify(actual)===JSON.stringify(want);}
assert.deepEqual(results.filter(r=>!passes(r.baseline,r.want)).map(r=>r.name),
  [tests[1].name, tests[2].name]);
for (const r of results) assert.deepEqual(r.guarded,r.want,r.name);
// Exhaustively vary old and next assignments over three independent typed
// alias keys: absent or attached to native owner 10, 20 or 30.
const keys=["0/node-1","0/way-2","0/node-3"];
const ids=[10,20,30], choices=[null,...ids];
const maps=choices.flatMap(a=>choices.flatMap(b=>choices.map(c=>
  [a,b,c].flatMap((id,i)=>id===null?[]:[[keys[i],id]]))));
let pairings=0, priorViolatedSurvivor=0, guardedViolatedSurvivor=0;
for(const old of maps)for(const next of maps){
  pairings++;
  const placed=[...new Set(next.map(entry=>entry[1]))];
  const oldOut=execute(captured,old,next,placed,ids);
  const guardedOut=execute(amended,old,next,placed,ids);
  if(placed.some(id=>oldOut[id]==="hide"))priorViolatedSurvivor++;
  if(placed.some(id=>guardedOut[id]==="hide"))guardedViolatedSurvivor++;
}
assert.ok(priorViolatedSurvivor>0);
assert.equal(guardedViolatedSurvivor,0);
console.log(JSON.stringify({scope:"owner opacity splice only; fixtures provide synthetic native cross-tile IDs and placed flags",
  exhaustive:{pairings,priorViolatedSurvivor,guardedViolatedSurvivor},
  sourceSHA256: crypto.createHash("sha256").update(source).digest("hex"),
  originalPass: results.filter(r=>passes(r.baseline,r.want)).length,guardedPass:results.length,results},null,2));
