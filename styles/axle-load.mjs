// EN 15528 reference categories, not the US/Canadian speed classes.
// Finnish superstructure codes require an explicit geographic/system marker.
export const AXLE_CATEGORIES = {
  A:[16,5],B1:[18,5],B2:[18,6.4],C2:[20,6.4],C3:[20,7.2],C4:[20,8],
  D2:[22.5,6.4],D3:[22.5,7.2],D4:[22.5,8],D5:[22.5,8.8],D4xL:[22.5,8],
  E4:[25,8],E5:[25,8.8],E6:[25,10],F:[27.5,null],G:[30,null],
  CE:[20,8],CM2:[21,6.4],CM3:[21,7.2],CM:[21,8],
};
export const AXLE_STOPS = [[10,'#526da8'],[16,'#218aab'],[18,'#278454'],[20,'#9a8500'],[22.5,'#d98213'],[25,'#d24c35'],[30,'#742da0'],[40,'#ad2463']];
export const SHORT_TON = 0.90718474;
const rounded = value => Number(value.toFixed(2));
export function axleColour(tonnes) {
  let i=AXLE_STOPS.findIndex(([value])=>value>=tonnes);
  if(i===0) return AXLE_STOPS[0][1];
  if(i<0) return AXLE_STOPS.at(-1)[1];
  const [a,ca]=AXLE_STOPS[i-1],[b,cb]=AXLE_STOPS[i],t=(tonnes-a)/(b-a);
  return '#'+[1,3,5].map(k=>Math.round(parseInt(ca.slice(k,k+2),16)*(1-t)+parseInt(cb.slice(k,k+2),16)*t).toString(16).padStart(2,'0')).join('');
}
function parsedAxleLoad(value) {
  if(typeof value!=='string'&&typeof value!=='number')return null;
  // A three-digit group such as 22,500 could mean 22.5 or 22500.
  // Accept one decimal separator within a single scalar measurement.
  const match=/^([0-9]+(?:\.[0-9]+|,[0-9]{1,2})?)\s*(t|tonnes?|st|short tons?|lbs?|pounds?|kg)?$/i.exec(String(value).trim());
  if(!match) return null;
  const taggedUnit=(match[2]||'t').toLowerCase(),unit=/^(st|short)/.test(taggedUnit)?'short tons':/^(lb|pound)/.test(taggedUnit)?'lb':taggedUnit==='kg'?'kg':'t';
  const multiplier=unit==='short tons'?SHORT_TON:unit==='lb'?0.00045359237:unit==='kg'?0.001:1,amount=Number(match[1].replace(',','.')),tonnes=amount*multiplier;
  return tonnes>0&&Number.isFinite(tonnes)?{tonnes,units:['lb','short tons'].includes(unit)?'imperial':'metric',label:`${amount.toLocaleString('en-US',{maximumFractionDigits:20})} ${unit}`}:null;
}
export function explicitAxleLoad(value) {
  return parsedAxleLoad(value)?.tonnes??null;
}
// A way can carry road and rail traffic. The unqualified maxaxleload
// may be a road restriction. axle_load is a separate railway capacity.
export function sharedAxleHighway(props) {
  if (!String(props.maxaxleload ?? '').trim()) return '';
  return String(props.axle_highway ?? '').trim() || String(props.highway ?? '').trim();
}
// Both provider zoom ranges include numbers from a class table in the
// capacity column. Without an independent way record there is no provenance
// or country to resolve the Finnish superstructure codes, including C1 and D.
export function providerAxleProperties({track_class, axle_load}) {
  const code=String(track_class??'').trim();
  if (['A','B1','B2','C1','C2','D'].includes(code)) return {track_class:code, axle_system:'unknown'};
  return {...(code && {track_class:code}), ...(axle_load!=null && {axle_load})};
}
// Some ways also carry other class systems, conditions, suffixes, dates
// or alternative spellings. Keep their original key and value together.
// Never pass an alternative field to the measurement or class parser.
const axleField = /(?:^|:)(?:axle_load|axle:load|axle_weight|maxaxleload|track_class|track:class|route_availability)(?=:|$)/;
export const additionalAxleKey = key => key !== 'axle_load' && key !== 'maxaxleload' &&
  key !== 'railway:track_class' && axleField.test(key);

export function readAxleFields(value) {
  const data = JSON.parse(value);
  if (!Array.isArray(data) || data.length !== 2 || !Number.isSafeInteger(data[0]) || data[0] <= 0 ||
      !Array.isArray(data[1]) || !data[1].length || data[1].some(pair =>
        !Array.isArray(pair) || pair.length !== 2 || pair.some(v => typeof v !== 'string') || !additionalAxleKey(pair[0])) ||
      new Set(data[1].map(([key]) => key)).size !== data[1].length)
    throw new Error('Invalid supplementary axle fields');
  return data;
}

export function axleClassConflict(props, fields) {
  if (props.axle_lookup !== 'matched' || !props.axle_fields) return false;
  const tagged = String(props['railway:track_class'] ?? props.track_class ?? '').trim();
  return !!tagged && (fields ?? readAxleFields(props.axle_fields)[1]).some(([key,value]) =>
    (key === 'track_class' || key === 'track:class') && value.trim() && value.trim() !== tagged);
}

export function axleFieldRows(props) {
  if (props.axle_lookup !== 'matched' || !props.axle_fields) return [];
  const [version, fields] = readAxleFields(props.axle_fields);
  const rows = [['Other axle tags', 'OSM way version ' + version]];
  for (const [key,value] of fields) {
    const parts = key.split(':');
    const label = parts.includes('source') ? 'Source tag' :
      parts.includes('conditional') ? 'Conditional tag' :
      key === 'route_availability' ? 'Route availability' :
      key === 'track_class' || key === 'track:class' ? 'Other class tag' : 'Axle tag';
    rows.push([label, key + '=' + value]);
  }
  if (axleClassConflict(props, fields))
    rows.push(['Class discrepancy', 'Class tags disagree. No reference load is inferred.']);
  rows.push(['Axle tag scope', 'These tags can describe a different class system, direction, condition or stage. They are not applied as a limit.']);
  return rows;
}

export function axleLoad(props={}) {
  const capacity=parsedAxleLoad(props.axle_load),limit=sharedAxleHighway(props)?null:parsedAxleLoad(props.maxaxleload);
  const physical=capacity?.tonnes??null,legal=limit?.tonnes??null;
  const direct=physical===null?legal:legal===null?physical:Math.min(physical,legal), tagged=String(props['railway:track_class']??props.track_class??'').trim();
  const finnish=props.axle_system==='fi'||String(props.country??props['addr:country']??'').toUpperCase()==='FI';
  const code=tagged.replace(/L$/,'');
  const conflict=axleClassConflict(props);
  const category=!conflict&&!finnish&&props.axle_system!=='unknown'&&(AXLE_CATEGORIES[tagged]||AXLE_CATEGORIES[code]);
  const tonnes=direct??(category?.[0]??null);
  if(tonnes===null) return null;
  const native=capacity&&(!limit||physical<=legal)?capacity:limit;
  return {tonnes,perMetre:category?.[1]??null,label:`${rounded(tonnes)} t`,nativeLabel:native?.label??`${rounded(tonnes)} t`,nativeUnits:native?.units??'metric',colour:axleColour(tonnes),taggedClass:tagged,
    physical,legal,source:direct!==null?(physical!==null&&legal!==null?'axle_load + maxaxleload':physical!==null?'axle_load':'maxaxleload'):'railway:track_class',restricted:/L$/.test(tagged)&&!!category};
}
export function formatAxleLoad(value, units='metric') {
  if(!value) return '';
  const native=value.nativeLabel??`${rounded(value.tonnes)} t`,matching=(value.nativeUnits??'metric')===units;
  const load=matching?native:(units==='imperial'?`${rounded(value.tonnes/SHORT_TON)} short tons`:`${rounded(value.tonnes)} t`)+` (${native})`;
  const per=value.perMetre===null?'':units==='imperial'?` · ${rounded(value.perMetre/SHORT_TON*0.3048)} short tons/ft`:` · ${value.perMetre} t/m`;
  return load+per+(value.restricted?' · additional operating restrictions':'');
}
export function axlePaint() {
  const tonnes=['to-number',['coalesce',['get','axle_tonnes'],0],0];
  return ['case',['>',tonnes,0],['interpolate',['linear'],tonnes,...AXLE_STOPS.flat()],'#899197'];
}
export function axleLabel(units='metric') {
  const value=['get','axle_tonnes'];
  const converted=['concat',['to-string',['/', ['round',['*',value,units==='imperial'?100/SHORT_TON:100]],100]],units==='imperial'?' short tons':' t'];
  return ['case',['>', ['to-number',value,0],0],['case',['==',['get','axle_units'],units],['to-string',['coalesce',['get','axle_native'],converted]],converted],''];
}
