import {readFile, access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createRequire} from 'node:module';
import {relative,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';

export const BROWSER_IMAGE_VERSION='1.64.1';
export const BROWSER_IMAGE='mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
export const BROWSER_ROOT='/ms-playwright';

export async function verifyBrowserEnvironment({lockedVersion,installedVersion,browserRoot,executables,canExecute}) {
  if(lockedVersion!==BROWSER_IMAGE_VERSION||installedVersion!==lockedVersion)
    throw new Error('Playwright image, lock and installed version must match; update the reviewed image pin with dependencies');
  if(browserRoot!==BROWSER_ROOT)throw new Error('Prebuilt Playwright browser root must match official image');
  const result={lockedVersion,installedVersion,browserRoot,browsers:{}};
  for(const engine of ['chromium','webkit']){
    const file=executables[engine];
    if(typeof file!=='string'||!isAbsolute(file))throw new Error('Missing '+engine+' executable');
    const rel=relative(BROWSER_ROOT,file);
    if(!rel||rel==='..'||rel.startsWith('../')||isAbsolute(rel))throw new Error(engine+' executable is not in the prebuilt browser root');
    await canExecute(file);
    result.browsers[engine]=file;
  }
  return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const lock=JSON.parse(await readFile('package-lock.json','utf8')),require=createRequire(import.meta.url);
  const installedVersion=require('playwright/package.json').version;
  const {chromium,webkit}=await import('playwright');
  const receipt=await verifyBrowserEnvironment({lockedVersion:lock.packages['node_modules/playwright']?.version,
    installedVersion,browserRoot:process.env.PLAYWRIGHT_BROWSERS_PATH,
    executables:{chromium:chromium.executablePath(),webkit:webkit.executablePath()},
    canExecute:file=>access(file,constants.X_OK)});
  console.log('MAINLINE_PREBUILT_BROWSER_ENVIRONMENT',JSON.stringify({image:BROWSER_IMAGE,node:process.version,...receipt}));
}
