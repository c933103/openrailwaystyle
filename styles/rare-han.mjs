import {createFontSlices} from './font-slices.mjs?v=20261224-provider-cluster-identity-reconciled';

// Rare Han characters (CJK Extensions B to J, U+20000-U+3FFFF) that the
// packaged or installed Chinese font lacks come from Jigmo slices of 256 code
// points each (scripts/build-rare-han.py), fetched only for characters in
// labels about to be drawn. MapLibre draws each Han glyph once with the
// layer's font stack and keeps the bitmap, and a canvas does not wait for a
// font it has not loaded, so a tile's slices load before the tile is handed
// to the map. The family follows the Chinese family in every stack, so an
// installed or packaged glyph still wins.
export const RARE_HAN_FAMILY = 'Atlas Rare Han';
export const RARE_HAN_FIRST = 0x20000, RARE_HAN_LAST = 0x3FFFF;

// The 256-code-point blocks of the rare characters in text, added to `into`.
export function rareHanBlocks(text, into = new Set()) {
  if (typeof text !== 'string') return into;
  for (const character of text) {
    const code = character.codePointAt(0);
    if (code >= RARE_HAN_FIRST && code <= RARE_HAN_LAST) into.add(code >> 8);
  }
  return into;
}
const hex = value => value.toString(16).toUpperCase();
export const rareHanRange = block => `U+${hex(block << 8)}-${hex((block << 8) + 255)}`;

// A viewport tile can stop needing the font without cancelling a load
// shared by other tiles. Release that tile's wait at the abort signal.
export async function waitForTileGlyphs(ensure, blocks, signal) {
  signal.throwIfAborted();
  if (!blocks.size || !ensure) return;
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, {once: true});
  });
  // A synchronous loader error must still remove the abort listener.
  const load = Promise.resolve().then(() => {
    signal.throwIfAborted();
    return ensure(blocks);
  });
  try {
    await Promise.race([load, cancelled]);
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

// ensure(blocks) resolves once those slices are loaded, after `wait` ms
// (the index included), or at once for blocks without a slice; it never
// rejects, so a missing font cannot hold back the map. A failed slice or
// index is retried only after `retryDelay` (doubling on each further failure
// up to 16 times), not by every tile that needs it, and then also without a
// new tile when a label released without its slice is still waiting; an
// index request still unanswered after `indexTimeout` counts as failed.
// MapLibre keeps the bitmap of a glyph drawn before its slice arrived, so a
// slice that loads after a tile was released without it calls onLoad(blocks)
// (gathered over `notifyDelay` ms) for the app to redraw its labels.
export function createRareHanFonts(options) {
  const {ensure} = createFontSlices(options, {
    keyFor: block => block,
    readIndex(data) {
      if (!Array.isArray(data?.blocks)) throw new Error('Invalid rare Han font index');
      return new Set(data.blocks);
    },
    createFace(FontFace, root, block) {
      const url = new URL(`${block.toString(16).padStart(3, '0')}.woff2`, root).href;
      return new FontFace(RARE_HAN_FAMILY, `url("${url}")`, {unicodeRange: rareHanRange(block)});
    },
  });
  return {ensure};
}
