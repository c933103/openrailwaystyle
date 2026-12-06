"""Exercise publisher failure, atomic rotation and rollback using the CI fixture."""
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile

fixture = Path(__file__).resolve().parent
sys.path.insert(0, str(fixture.parents[2] / 'scripts/rail-pilot'))
from activate import activate

with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp)
    first = json.loads((fixture / 'current.json').read_text())['current']
    original = json.loads((fixture / first).read_text())
    for file in fixture.glob('*.pmtiles'):
        shutil.copyfile(file, out / file.name)
    shutil.copyfile(fixture / first, out / first)
    activate(out, first)
    pointer = out / 'current.json'
    previous = pointer.read_bytes()
    original.pop('generation')
    station = original['archives']['stations']
    new_bytes = (out / station['file']).read_bytes() + b'next synthetic generation'
    station['bytes'] = len(new_bytes)
    station['sha256'] = hashlib.sha256(new_bytes).hexdigest()
    station['file'] = 'stations-' + station['sha256'] + '.pmtiles'
    digest = hashlib.sha256(json.dumps(original, sort_keys=True).encode()).hexdigest()
    second = 'manifest-' + digest + '.json'
    (out / second).write_text(json.dumps(dict(original, generation=digest)))
    (out / station['file']).write_bytes(new_bytes[:100])
    try:
        activate(out, second)
    except ValueError as error:
        assert 'Invalid rail archive' in str(error)
    else:
        raise AssertionError('Truncated candidate was activated')
    assert pointer.read_bytes() == previous
    (out / station['file']).write_bytes(new_bytes)
    activate(out, second)
    assert json.loads(pointer.read_bytes()) == {'current': second, 'previous': first}
    activate(out, first)
    assert json.loads(pointer.read_bytes()) == {'current': first, 'previous': second}
