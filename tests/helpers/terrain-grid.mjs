import {encodeTerrarium} from '../../styles/dem-repair.mjs';

// Multi-pixel fixtures allow interior samples and edge samples to exercise
// different dependencies. A 1 × 1 raster has no interior between centres.
export function constantTile(height, size = 64) {
  const data = new Uint8ClampedArray(size * size * 4);
  const pixel = [...encodeTerrarium(height), 255];
  for (let i = 0; i < data.length; i += 4) data.set(pixel, i);
  return {size, data};
}
