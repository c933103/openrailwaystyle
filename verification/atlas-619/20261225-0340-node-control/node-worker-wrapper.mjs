import { parentPort } from 'node:worker_threads';
globalThis.self={postMessage:(data,transfer)=>parentPort.postMessage(data,transfer)};
parentPort.on('message',data=>self.onmessage({data}));
await import('./styles/reference-decode-worker.mjs');
