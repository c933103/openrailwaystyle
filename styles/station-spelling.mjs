// Some sources repeat a UIC number, an operational code or an
// organisation in a station name field. Do not use that field alone
// as an additional station identity. The display name is independent.
export function stationSpelling(name,tags) {
 if(typeof name!=='string'||!name.trim()||/\p{Cc}/u.test(name)||Array.from(name).length>256)
   return false;
 if(!/[\p{L}\p{Nd}]/u.test(name)||/^\p{Nd}{7}$/u.test(name))return false;
 return !['uic_ref','ref:UIC','railway:ref','operator','network'].some(key=>
   typeof tags[key]==='string'&&tags[key].split(';').some(value=>value.trim()===name));
}
