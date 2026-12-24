import {decompressReference} from './stock.mjs';
self.onmessage=async ({data})=>{
  // Diagnostic-only injected stall; never a production worker command.
  if(data.hang){for(;;){}}
  try {
    const value = await decompressReference(data.bytes, data.maxBytes);
    self.postMessage({tag:'ok',value},[value]);
  } catch(e){self.postMessage({tag:'error',message:String(e?.message||e)})}
};
