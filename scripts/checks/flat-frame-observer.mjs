// Install with Playwright addInitScript, in fixtures only. The painter
// brackets a frame with save/restore. Its first surface replacement can
// be a clear, an opaque background, or both (clear then background).
// Observe once, before any markers, without injecting a draw or readback.
export function observeFlatFrames() {
  const proto=CanvasRenderingContext2D.prototype;
  const {save,restore}=proto;
  const states=new WeakMap();
  proto.save=function(...args) {
    const result=save.apply(this,args);
    let state=states.get(this);
    if(!state && this.canvas.matches('canvas.atlas-flat-preview')) {
      state={depth:0,started:false};
      states.set(this,state);
    }
    if(state && state.depth++===0)state.started=false;
    return result;
  };
  proto.restore=function(...args) {
    const result=restore.apply(this,args);
    const state=states.get(this);
    if(state?.depth)state.depth--;
    return result;
  };
  for(const name of ['clearRect','fillRect']) {
    const draw=proto[name];
    proto[name]=function(...args) {
      const result=draw.apply(this,args);
      const state=states.get(this);
      if(state?.depth && !state.started && args[0]===0 && args[1]===0) {
        const t=this.getTransform();
        if(t.b===0 && t.c===0 && t.e===0 && t.f===0 &&
           Math.round(t.a*args[2])===this.canvas.width &&
           Math.round(t.d*args[3])===this.canvas.height) {
          state.started=true;
          window.onAtlasFixtureFrame?.();
        }
      }
      return result;
    };
  }
}
