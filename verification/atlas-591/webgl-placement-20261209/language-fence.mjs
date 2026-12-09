import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const edits={
 'map-model.mjs': [
  ["export function labelExpression(lang = 'local') {", `// The curated overview stores provider-localized text alongside stable geometry.
// Rebuilding the style can replay the last GeoJSON payload even after a language
// change. Do not let that stale text paint or reserve collisions for this view.
export function curatedStationLabelExpression(lang = 'local') {
  return ['case', ['==', ['get', 'atlas_language'], lang],
    ['coalesce', ['get', 'atlas_name'], ''], ''];
}
export function labelExpression(lang = 'local') {`],
 ],
 'app.mjs': [
  ['LANGUAGES, chooseName, labelExpression, labelFields,','LANGUAGES, chooseName, labelExpression, curatedStationLabelExpression, labelFields,'],
  ["if (shouldLocalizeLayer(layer)) layer.layout['text-field'] = labelExpression(settings.language);", `if (shouldLocalizeLayer(layer)) layer.layout['text-field'] = layer.source==='stationMajor'
      ? curatedStationLabelExpression(settings.language)
      : labelExpression(settings.language);`],
 ],
};
const sourceBlobs={
 'app.mjs':'e477674d304152c33ad121cbe8c656da15c69767',
 'map-model.mjs':'31274ee60e0cb94d0286d344765d6cb3a50aeef8',
};
export function candidateLanguageSource(module,buffer){
 assert.ok(Buffer.isBuffer(buffer));
 assert.equal(createHash('sha1').update('blob '+buffer.byteLength+'\0').update(buffer).digest('hex'),sourceBlobs[module],
   'language comparison requires the exact unmodified app/module bytes');
 let source=buffer.toString('utf8');
 for(const [before,after] of edits[module]){
  assert.equal(source.split(before).length,2,before);
  source=source.replace(before,after);
 }
 return source;
}
