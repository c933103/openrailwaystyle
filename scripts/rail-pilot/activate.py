"""Verify both archives, then atomically activate or roll back a local generation."""
import hashlib
import json
from pathlib import Path
import re
import sys
import tempfile
import fcntl

NAME = re.compile(r'manifest-([0-9a-f]{64})\.json')


def activate(directory, name):
    match = NAME.fullmatch(name)
    if not match:
        raise ValueError('Expected an immutable generation manifest')
    directory = Path(directory)
    # Serialize simultaneous refreshes so the previous pointer matches the
    # generation actually replaced. Immutable files need no reader lock.
    with (directory/'.publish.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        manifest = json.loads((directory/name).read_bytes())
        generation = manifest.pop('generation')
        calculated = hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()
        if generation != match[1] or generation != calculated or set(manifest['archives']) != {'tracks','stations'}:
            raise ValueError('Invalid rail manifest')
        for group, archive in manifest['archives'].items():
            sha = archive['sha256']
            if not re.fullmatch(r'[0-9a-f]{64}', sha) or archive['file'] != f'{group}-{sha}.pmtiles':
                raise ValueError('Invalid rail archive filename')
            path = directory/archive['file']
            with path.open('rb') as file:
                if path.stat().st_size != archive['bytes'] or hashlib.file_digest(file,'sha256').hexdigest() != sha:
                    raise ValueError('Invalid rail archive: ' + group)
        pointer = directory/'current.json'
        previous = json.loads(pointer.read_bytes())['current'] if pointer.exists() else None
        if previous == name:
            return
        with tempfile.NamedTemporaryFile(dir=directory, delete=False, mode='w') as tmp:
            json.dump({'current':name, 'previous':previous}, tmp)
            tmp.write('\n')
        Path(tmp.name).replace(pointer)


if __name__ == '__main__':
    activate(*sys.argv[1:])
