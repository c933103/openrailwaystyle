"""Build the isolated importer tools from the pinned, separately licensed source."""
from pathlib import Path
import subprocess
import sys
import tempfile
from export import IMPORT_REV

source = Path(sys.argv[1]).resolve()
if subprocess.check_output(['git','-C',source,'rev-parse','HEAD'],text=True).strip() != IMPORT_REV:
    raise SystemExit('Wrong importer checkout')
subprocess.run(['git','-C',source,'diff','--exit-code','HEAD'],check=True)
with tempfile.TemporaryDirectory() as stage:
    stage = Path(stage)
    db = (source/'db/Dockerfile').read_text().replace(
        'postgis:19rc1-3.7-alpine','postgis@sha256:d1c3e906a3cd913fdcd1936203b6d548b8e57156c1d8a118bed44d41b5f19057')
    # A private umask on the host must not make init scripts unreadable by postgres.
    (stage/'db').write_text(db.replace('COPY ', 'COPY --chmod=755 '))
    imp = (source/'import/Dockerfile').read_text().replace(
        'RUN npm install yaml', 'RUN --mount=type=secret,id=build_ca NODE_EXTRA_CA_CERTS=/run/secrets/build_ca npm install --ignore-scripts yaml@2.8.2')
    (stage/'import').write_text(imp)
    subprocess.run(['docker','build','-t','atlas587-db','-f',stage/'db',source/'db'],check=True)
    subprocess.run(['docker','build','--secret','id=build_ca,src=/etc/ssl/certs/ca-certificates.crt',
                    '-t','atlas587-import','-f',stage/'import',source],check=True)
