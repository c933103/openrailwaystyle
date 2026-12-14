// Verification-only oracle. A committed ID or a retained query feature is
// not a drawable render resource. This does not alter MapLibre or map output.
const draw = (candidate, view) => candidate != null &&
  candidate.drawable === true && candidate.onScreen === true &&
  candidate.identity === view.identity && candidate.copy === view.copy &&
  candidate.viewRevision === view.revision;

export function decide({view, committed, pending}) {
  const old = draw(committed, view);
  // A superseded or incompletely classified generation cannot publish.
  if (pending?.epoch !== view.requestedEpoch || pending?.status === 'pending')
    return old ? 'retain-drawable' : 'needs-staged-handoff';
  if (pending?.status === 'admitted' && draw(pending.label, view))
    return 'publish-atomically';
  // A completed pass may legitimately find no visible label. Never override
  // its native collision or revive a source explicitly absent in that pass.
  if (pending?.status === 'collision' || pending?.status === 'absent')
    return 'publish-no-label';
  return old ? 'retain-drawable' : 'needs-staged-handoff';
}

// Minimal resource-lifetime prototype for a *dedicated* station-symbol tile
// slot. A real integration must provide immutable resource/view keys and
// feed native collision outcomes for the entire renderable generation, not
// use this as a per-station draw override. No time-based release.
export class StagedSymbolSlot {
  #current;
  #pending;
  #epoch=-1;
  #release;
  constructor(tile, release = tile => tile.unloadVectorData()) {
    this.#current=tile;
    this.#release=release;
  }
  get current(){ return this.#current; }
  stage(epoch, tile){
    if(tile===this.#current || tile===this.#pending?.tile)
      throw new TypeError('Staging cannot alias a live tile');
    if(!Number.isSafeInteger(epoch) || epoch<=this.#epoch) {
      this.#release(tile);return false;
    }
    if(this.#pending) this.#release(this.#pending.tile);
    this.#epoch=epoch;
    this.#pending={epoch,tile};
    return true;
  }
  settle(epoch, terminal){
    if(epoch!==this.#pending?.epoch) return false;
    if(!['publish-atomically','publish-no-label'].includes(terminal))return false;
    const previous=this.#current;
    // Publish the full tile; collision/absence is about a label, not all
    // the independent labels or layers in its replacement bucket.
    this.#current=this.#pending.tile;
    this.#pending=undefined;
    if(previous)this.#release(previous);
    return true;
  }
  dispose(){
    if(this.#pending)this.#release(this.#pending.tile);
    if(this.#current)this.#release(this.#current);
    this.#pending=this.#current=undefined;
  }
}
