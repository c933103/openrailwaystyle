// One private, read-only snapshot per lazy Power source. The main thread
// localizes and renders only features in the requested padded map view.
import {decodePowerBytes,powerIndex} from './power-window.mjs?v=20270101-canvas-range-snapshots';
let select;
self.onmessage=async({data:{id,buffer,area}})=>{
  try {
    if(buffer) {
      select=powerIndex(await decodePowerBytes(buffer));
      self.postMessage({id,ready:true});
    } else self.postMessage({id,data:select(area)});
  } catch(error) {
    self.postMessage({id,error:error.message});
  }
};
