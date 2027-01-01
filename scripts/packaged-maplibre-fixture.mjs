// Browser fixtures use the exact MapLibre JS/CSS advertised by the packaged page.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export function packagedMapLibreAssets(html){
  // Current conditional preload and the prior inline literal are both
  // test inputs. Still reject two competing declarations, even if equal.
  const scripts=[...html.matchAll(/(?:\bdata-href=|\bhref\s*:\s*)['"](vendor\/maplibre-gl-[\w.-]+\.js)['"]/g)];
  const styles=[...html.matchAll(/\bdata-href=['"](vendor\/maplibre-gl-[\w.-]+\.css)['"]/g)];
  assert.equal(scripts.length,1,'packaged entry must advertise one MapLibre script');
  assert.equal(styles.length,1,'packaged entry must advertise one MapLibre stylesheet');
  return {script:scripts[0][1],css:styles[0][1]};
}

export async function readPackagedMapLibreAssets(){
  return packagedMapLibreAssets(await readFile(new URL('../styles/index.html',import.meta.url),'utf8'));
}
