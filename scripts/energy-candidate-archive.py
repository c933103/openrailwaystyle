"""Transfer the already validated optional build as one file (Ubuntu CI)."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path('energy-network-extract')
MEASURE = Path('energy-network-viewport.json')
ARCHIVE = Path('energy-network-candidate.tar')
RECEIPT = Path('energy-transfer.json')


def sha(stream):
    digest = hashlib.sha256()
    while chunk := stream.read(1024 * 1024):
        digest.update(chunk)
    return digest.hexdigest()


def inventory(rows):
    digest = hashlib.sha256()
    files = total = bundles = size = 0
    for name, length, checksum in rows:
        digest.update(f'{name}\0{length}\0{checksum}\n'.encode())
        files += 1
        total += length
        if name.endswith('.bundle.gz'):
            bundles += 1
            size += length
    return dict(files=files, bytes=total, bundles=bundles, bundleBytes=size,
                inventorySha256=digest.hexdigest())


def sources(names):
    # Use only the validated tier indexes. No glob of the entire worktree,
    # and no list of a million file metadata records in the upload action.
    def entry(path):
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Not a regular build output: {path}')
        names.write(os.fsencode(path) + b'\0')
        with path.open('rb') as stream:
            return str(path), os.fstat(stream.fileno()).st_size, sha(stream)

    if ROOT.is_symlink():
        raise ValueError('Unexpected build root')
    manifest = ROOT / 'manifest.json'
    yield entry(manifest)
    yield entry(MEASURE)
    yield entry(ROOT / 'energy-network.geojson.gz')
    build = json.loads(manifest.read_bytes())
    tiers = ['overview', 'context', 'detail']
    if build['schema'] == 4:
        tiers.append('equipment')
    for tier in tiers:
        base = ROOT / tier
        if base.is_symlink():
            raise ValueError('Unexpected tier')
        yield entry(base / 'index.json')
        index = json.loads((base / 'index.json').read_bytes())
        for group, prefix in [('bundles', str(index['zoom']) + '/'), ('children', '')]:
            for key in index.get(group, []):
                coords = (prefix + key).split('/')
                if len(coords) != 3 or not all(s.isascii() and s.isdecimal() for s in coords):
                    raise ValueError('Invalid bundle path')
                z, x, y = coords
                if (base / z).is_symlink() or (base / z / x).is_symlink():
                    raise ValueError('Unexpected bundle directory')
                yield entry(base / z / x / (y + '.bundle.gz'))


def received(path):
    # No extraction; release the list of already consumed headers on Python 3.12.
    with tarfile.open(path, mode='r|', bufsize=1024 * 1024) as tar:
        for item in tar:
            if not item.isreg():
                raise ValueError('Not an independent file')
            with tar.extractfile(item) as stream:
                yield item.name, item.size, sha(stream)
            tar.members.clear()


def pack():
    with tempfile.TemporaryFile() as names:
        expected = inventory(sources(names))
        build = json.loads((ROOT / 'manifest.json').read_bytes())
        if (not build.get('complete') or not expected['bundles']
                or build['bundles'] != expected['bundles'] or build['bytes'] != expected['bundleBytes']):
            raise ValueError('Mismatch with validated build')
        names.seek(0)
        subprocess.run(['tar', '--hard-dereference', '--no-recursion', '--mtime=@0',
                        '--owner=0', '--group=0', '--numeric-owner', '--mode=0644',
                        '-cf', str(ARCHIVE), '--null', '-T', '-'], stdin=names, check=True)
    with ARCHIVE.open('rb') as stream:
        expected.update(archiveSha256=sha(stream), archiveBytes=stream.tell())
    RECEIPT.write_text(json.dumps(expected) + '\n', encoding='utf8')
    print('Transfer input:', expected)


def verify():
    path = Path('energy-readback') / ARCHIVE
    expected = json.loads(RECEIPT.read_bytes())
    with path.open('rb') as stream:
        if os.fstat(stream.fileno()).st_size != expected.pop('archiveBytes') or sha(stream) != expected.pop('archiveSha256'):
            raise ValueError('Downloaded archive differs')
    actual = inventory(received(path))
    if actual != expected:
        raise ValueError('Downloaded contents differ from build inventory')
    print('Readback:', actual)


if __name__ == '__main__':
    {'pack': pack, 'verify': verify}[sys.argv[1]]()
