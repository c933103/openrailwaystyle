"""Offline after tool/image setup. Create a complete, unpublished generation."""
import argparse
from contextlib import ExitStack
import hashlib
import json
from pathlib import Path
import resource
import subprocess
import tempfile
import time
import uuid

from export import export, IMPORT_REV

HERE = Path(__file__).resolve().parent


def run(*command, **options):
    return subprocess.run(command, check=True, **options)


def build(args):
    start = time.monotonic()
    prefix = 'atlas-rail-pilot-' + uuid.uuid4().hex[:12]
    network, db, job = [prefix + s for s in ('-net','-db','-import')]
    with tempfile.TemporaryDirectory() as tmp, ExitStack() as cleanup:
        copy = Path(tmp)/'working.osm.pbf'
        if run('git','-C',args.importer,'rev-parse','HEAD',capture_output=True,text=True).stdout.strip() != IMPORT_REV:
            raise ValueError('Wrong importer checkout')
        run('node',HERE/'prepare.mjs',args.input,args.pin,args.importer,copy)
        run('docker','network','create','--internal',network)
        cleanup.callback(subprocess.run,['docker','network','rm',network])
        run('docker','create','--name',db,'--network',network,'--shm-size=512m',
            '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','PGDATA=/data/postgresql',
            '-e','POSTGRES_DB=gis','-e','PG_MAINTENANCE_WORK_MEM=256MB','atlas587-db')
        cleanup.callback(subprocess.run,['docker','rm','-fv',db])
        run('docker','start',db)
        for attempt in range(120):
            status = run('docker','inspect','-f','{{.State.Health.Status}}',db,capture_output=True,text=True)
            if status.stdout.strip() == 'healthy':
                break
            if status.stdout.strip() == 'unhealthy':
                raise RuntimeError('Pilot database failed its health check')
            time.sleep(1)
        else:
            raise TimeoutError('Pilot database startup')
        cleanup.callback(subprocess.run,['docker','rm','-fv',job])
        run('sh',HERE/'import.sh',network,db,copy,job)
        pin = json.loads(args.pin.read_bytes())
        export(args.importer,db,pin,args.output)
        print(json.dumps({'wallSeconds':round(time.monotonic()-start,3),
                          'exporterPeakKiB':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                          'workingBytes':copy.stat().st_size,
                          'workingSha256':hashlib.sha256(copy.read_bytes()).hexdigest()}))


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('importer',type=Path)
    p.add_argument('input',type=Path)
    p.add_argument('output',type=Path)
    p.add_argument('--pin',type=Path,default=HERE/'kanto-input.json')
    build(p.parse_args())
