import test from 'node:test';
import assert from 'node:assert/strict';
import {createExpression} from '@maplibre/maplibre-gl-style-spec';
import * as model from '../styles/map-model.mjs';

const caption=(variant,lang,properties)=>{
  // In the exact previous version the curated source used this generic
  // expression, so the same tests can exercise the old behavior as a control.
  const selected=variant==='curated'
    ?(model.curatedStationLabelExpression??model.labelExpression)
    :model.labelExpression;
  const parsed=createExpression(selected(lang),{type:'string'});
  assert.equal(parsed.result,'success');
  return parsed.value.evaluate({zoom:6.5},{properties});
};

for(const lang of ['local','en','fr','mn-Mong','zh-Hant']){
  test(`curated ${lang} paints only the current accepted caption`,()=>{
    assert.equal(caption('curated',lang,{name:'Raw caption'}),'');
    assert.equal(caption('curated',lang,{atlas_language:lang,atlas_name:'',name:'Pending raw caption'}),'');
    assert.equal(caption('curated',lang,{atlas_language:'prior-view',atlas_name:'Previous caption',name:'Raw caption'}),'');
    assert.equal(caption('curated',lang,{atlas_name:'Caption with no language',name:'Raw caption'}),'');
    assert.equal(caption('curated',lang,{atlas_language:lang,atlas_name:'Олон мөр ᠮᠣᠩᠭᠣᠯ',name:'Ignored'}),'Олон мөр ᠮᠣᠩᠭᠣᠯ');
  });
}
test('provider and basemap still apply their own fallback names',()=>{
  assert.equal(caption('normal','fr',{'name:en':'English fallback',name:'Local name'}),'English fallback');
  assert.equal(caption('normal','local',{name:'Local name'}),'Local name');
  assert.equal(caption('normal','fr',{atlas_name:'Already localized',name:'Local name'}),'Already localized');
});
