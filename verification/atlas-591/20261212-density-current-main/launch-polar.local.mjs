import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
import {BROWSER_ARGS} from './scripts/browser.mjs';
const server=await chromium.launchServer({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:BROWSER_ARGS});
try {
 const task=spawn(process.execPath,['scripts/check-polar-depth-browser.mjs'],{stdio:'inherit',env:{...process.env,BROWSER_WS_ENDPOINT:server.wsEndpoint()}});
 process.exitCode=await new Promise((resolve,reject)=>{task.on('exit',resolve);task.on('error',reject)});
} finally {await server.close()}
