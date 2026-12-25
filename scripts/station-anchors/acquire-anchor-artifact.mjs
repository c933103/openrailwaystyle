import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {buildRegionalSidecar} from './build-regional-sidecar.mjs';

// Isolated optional worker so the acquisition can enforce a deadline for it
// and all child Osmium calls. The parent verifies and promotes the artifact.
const [raw, reduced, manifestPath, scratch] = process.argv.slice(2);
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const {descriptor, bytes} = await buildRegionalSidecar({raw, reduced, manifest});
await writeFile(join(scratch, descriptor.asset), bytes, {flag: 'wx'});
process.stdout.write(JSON.stringify(descriptor));
