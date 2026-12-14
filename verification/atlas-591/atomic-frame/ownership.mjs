// Evidence-only reference boundary: inputs are renderer-certified candidates,
// not MapLibre queries or source-load events. A renderer must enforce this
// decision in the same placement/draw commit for it to affect live behavior.
const typed = x => typeof x === 'string' && /^(node|way|relation)-[1-9]\d*$/.test(x);
const validBox = b => Array.isArray(b) && b.length === 4 &&
  b.every(Number.isFinite) && b[2] > b[0] && b[3] > b[1];
const overlaps = (a,b) => a[0]<b[2] && b[0]<a[2] && a[1]<b[3] && b[1]<a[3];

export function createOwnership({locale, aliases = new Map(), priority = ['provider','curated']}) {
  if (typeof locale !== 'string' || !locale || !priority.length ||
      new Set(priority).size !== priority.length) throw Error('invalid context');
  const ranks = new Map(priority.map((x,i)=>[x,i]));
  const roots = new Map(aliases);
  for (const [from,to] of roots) if (!typed(from)||!typed(to)||from===to||roots.has(to)) throw Error('unverified alias');
  const slots = new Map(), proofs = new WeakSet();
  let sequence = 0, mutation = 0, latest, confirmedId = -1;
  function get(identity, wrap) {
    if(!typed(identity)||!Number.isSafeInteger(wrap)) throw Error('invalid station/world identity');
    const root=roots.get(identity)??identity;
    const key=root+'@'+wrap;
    let slot=slots.get(key);
    if(!slot) slots.set(key,slot={key, requests:new Map(), valid:new Map(), incumbent:null});
    return slot;
  }
  function begin({identity,wrap,source}) {
    if(!ranks.has(source)) throw Error('unknown source');
    const slot=get(identity,wrap);
    const token=Object.freeze({key:slot.key,source,generation:++sequence});
    slot.requests.set(source,token); // supersedes a pending request, not its last usable record
    return token;
  }
  function settle(token,result) {
    const slot=slots.get(token?.key);
    if(!slot || slot.requests.get(token.source)!==token) return false;
    if(!['ready','empty','failed'].includes(result?.status)) throw Error('invalid response');
    if(result.status==='ready') {
      const {text,anchor,language}=result;
      if(typeof text!=='string'||!text.trim()||language!==locale||
        !Array.isArray(anchor)||anchor.length!==2||!anchor.every(Number.isFinite)) throw Error('invalid station payload');
      const record=Object.freeze({...token,text,anchor:Object.freeze([...anchor]),language});
      slot.valid.set(token.source,record); proofs.add(record);
    } else if(result.status==='empty') {
      slot.valid.delete(token.source);
      if(slot.incumbent?.source===token.source)slot.incumbent=null;
    }
    // Transport failures retain last valid evidence; "empty" means an
    // authoritative complete absence for this source/station, not a tile 503.
    slot.requests.delete(token.source);
    mutation++;
    return true;
  }
  function withdraw(identity,wrap) {
    const slot=get(identity,wrap);
    slot.valid.clear();slot.incumbent=null;mutation++;
    slot.requests.clear(); // invalidate all in-flight responses for that slot
  }
  function candidates(identity,wrap) {
    const slot=get(identity,wrap);
    const rows=[...slot.valid.values()], held=slot.incumbent;
    if(held&&slot.valid.has(held.source)&&slot.valid.get(held.source)!==held)rows.push(held);
    return rows.sort((a,b)=>(ranks.get(a.source)-ranks.get(b.source))||b.generation-a.generation);
  }
  function frame({id, visible, occupied=[], witnesses}) {
    if(!Number.isSafeInteger(id)||occupied.some(x=>!validBox(x))||!(witnesses instanceof Map)) throw Error('invalid frame evidence');
    const taken=occupied.map(x=>[...x]), labels=[], seen=new Set();
    for(const {identity,wrap} of visible) {
      const slot=get(identity,wrap);
      if(seen.has(slot.key)) continue;
      seen.add(slot.key);
      for(const record of candidates(identity,wrap)) {
        const w=witnesses.get(record);
        if(!proofs.has(record)||w?.frame!==id || w.drawable!==true ||
           !Array.isArray(w.boxes)||!w.boxes.length||!w.boxes.every(validBox)) continue;
        if(w.boxes.some(box=>taken.some(x=>overlaps(x,box)))) continue;
        labels.push(record); // exactly one accepted payload, including text and anchor
        taken.push(...w.boxes.map(x=>[...x])); // do not reserve rejected layout
        break;
      }
    }
    const plan=Object.freeze(labels);
    latest={id,plan,mutation};
    return plan;
  }
  function presented(id,plan) {
    // Stale, forged or changed-between-layout-and-draw plans cannot replace
    // the known incumbent. Frame IDs are renderer-local and monotonic.
    if(!latest||latest.plan!==plan||latest.id!==id||id<=confirmedId||latest.mutation!==mutation)return false;
    confirmedId=id;
    for(const rec of plan)slots.get(rec.key).incumbent=rec;
    return true;
  }
  return {begin,settle,withdraw,candidates,frame,presented};
}
