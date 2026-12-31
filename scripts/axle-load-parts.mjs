import {axleRows} from './axle-load-csv.mjs';
export function createAxlePartCache({parts={},query,save,now=Date.now,age=28*86400000}){
 return async(key,text,fields=3)=>{
  const previous=parts[key];
  // Older three-column parts did not observe highway on shared ways.
  // A changed selector (including Finland's membership query) invalidates
  // an older part even when the CSV columns have exactly the same shape.
  if(previous&&previous.query===text&&now()-Date.parse(previous.updated)<age&&Array.isArray(previous.rows)&&
    previous.rows.every(row=>Array.isArray(row)&&row.length===fields+1))return {...previous,downloaded:0};
  const body=await query(text),rows=axleRows(body,fields);
  // Cache only after the trailing count validates the complete response.
  const value={rows,query:text,updated:new Date(now()).toISOString()};parts[key]=value;
  await save(parts);return {...value,downloaded:Buffer.byteLength(body)};
 };
}
