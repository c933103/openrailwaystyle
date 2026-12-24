import {decompressReference} from './reference-decode.mjs?v=20261224-provider-cluster-identity-reconciled';
self.onmessage=async ({data})=>{
 try{
  if(!Number.isSafeInteger(data?.id)||!(data.bytes instanceof ArrayBuffer)||data.bytes.byteLength>2*1024**2||
    !Number.isSafeInteger(data.maxBytes)||data.maxBytes<1||data.maxBytes>8*1024**2)throw Error('Invalid reference decoder input');
  const value=await decompressReference(data.bytes,data.maxBytes);
  self.postMessage({id:data.id,ok:true,value},[value]);
 }catch(error){self.postMessage({id:data?.id,ok:false,message:String(error?.message||error)});}
};
