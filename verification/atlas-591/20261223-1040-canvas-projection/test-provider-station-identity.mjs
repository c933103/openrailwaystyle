import assert from 'node:assert/strict';
import {flatProviderStationIdentity as id} from './site/flat-labels.mjs';
const controls=[['node-15','node-15'],['node-15-train-station','node-15'],['relation-15-subway-station','relation-15'],['way-15-tram_stop','way-15'],['node-15-halt','node-15'],['node-15a',undefined],['node-0-station',undefined],['node-015-station',undefined],['node-15-',undefined],['node-15-train?station',undefined],['route-node-15',undefined],[15,undefined],[null,undefined],['node-15--station',undefined]];
for(const [x,y] of controls)assert.equal(id(x),y);
assert.notEqual(id('node-15-train-halt'),id('way-15-train-halt'));
assert.notEqual(id('node-15-train-halt'),id('node-16-train-halt'));
console.log('PASS '+(controls.length+2)+' exact typed station provider identity cases');
