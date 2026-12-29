import {waitUntil} from './wait-until.mjs';

// The body attribute marks app startup. MapLibre can still be replacing
// sources after startup, switching style modes or moving to a different
// zoom. A settled viewport is a prerequisite for a separate paint check.
export function waitForMapViewport(page, key) {
  return waitUntil(page, name => {
    const map = window[name];
    return !map.isMoving() && map.loaded() && map.areTilesLoaded();
  }, key);
}

// Keep the normal readiness gate and its original error. On failure, expose
// startup errors/status instead of leaving only a generic selector timeout.
export async function waitForMapReady(page, errors, {log = console.error} = {}) {
  try {
    await page.waitForSelector('body[data-map-ready="true"]', {state: 'attached', timeout: 60000});
  } catch (error) {
    let status = null;
    try { status = await page.locator('#map-status').textContent({timeout: 1000}); } catch {}
    try { log('MAP_STARTUP_DIAGNOSTIC', JSON.stringify({errors: [...errors], status})); } catch {}
    throw error;
  }
}
