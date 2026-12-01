import {mkdir, rename, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';

const assetPath = /^\/data\/mainline-reference\/(manifest\.json|generations\/[a-f0-9]{24}\/(?:index\.json|coverage-audit\.json|\d+\/\d+\/\d+\.pbf\.gz))$/;

export function observeMainlinePreview(server, {max = 192, now = Date.now} = {}) {
  const recent = [], pending = new Map();
  let sequence = 0, dropped = 0, ignored = 0;

  server.prependListener('request', (req, res) => {
    const asset = assetPath.exec(req.url?.split('?')[0] ?? '')?.[1];
    if (!asset) return;
    if (pending.size >= max) { ignored++; return; }
    const id = ++sequence, beganAt = now();
    const state = () => ({id, asset, beganAt, elapsedMs: Math.max(0, now() - beganAt),
      status: res.headersSent ? res.statusCode : null});
    pending.set(id, state);
    const terminal = outcome => {
      if (!pending.delete(id)) return;
      if (recent.length === max) { recent.shift(); dropped++; }
      recent.push({...state(), outcome});
    };
    res.once('finish', () => terminal('server-finished'));
    res.once('close', () => terminal('connection-closed'));
  });

  return () => ({capturedAt: now(), dropped, ignored, recent: [...recent],
    pending: [...pending.values()].map(state => state())});
}

// The standard preview command is also the staged acceptance entry point.
// Observe only that GitHub Actions workflow without changing its YAML or
// invalidating the independently certified data-acquisition inputs.
export function enableMainlinePreviewWitness(server, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_WORKFLOW !== 'Build worldwide OSM railway reference') return false;
  const snapshot = observeMainlinePreview(server);
  const file = resolve('browser-review/mainline-preview-http.json');
  let writing = false, last;
  const persist = async () => {
    if (writing) return;
    writing = true;
    try {
      const record = snapshot();
      // Skip disk activity when idle and unchanged, but refresh elapsed time
      // while a response is pending. Failure to log cannot fail the preview.
      const key = JSON.stringify([record.dropped, record.ignored, record.recent, record.pending]);
      if (key === last) return;
      await mkdir(dirname(file), {recursive: true});
      await writeFile(file + '.next', JSON.stringify(record, null, 2) + '\n');
      await rename(file + '.next', file);
      last = key;
    } catch (e) {
      console.warn('Mainline preview witness write failed:', e.code ?? e.name);
    } finally {
      writing = false;
    }
  };
  setInterval(persist, 1000).unref();
  server.once('listening', () => { void persist(); });
  return true;
}
