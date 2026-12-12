import {sha256} from './package/sha2.js';
globalThis.hashwasm={async createSHA256(){
 const state=sha256.create();
 return {update(v){state.update(v);},digest(){
  return Array.from(state.digest(),v=>v.toString(16).padStart(2,'0')).join('');
 }};
}};
