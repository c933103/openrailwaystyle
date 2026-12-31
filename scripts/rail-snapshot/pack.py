"""Pack a *complete* export as bounded ATB1 bundles and regional directories."""
import argparse
from collections import defaultdict
import gzip
import hashlib
import itertools
import json
from pathlib import Path
import sqlite3
import struct

from export import queries

MIB = 1024 * 1024


def encoded(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':')).encode()


def bundle(entries):
    table, body = [], bytearray()
    for (z,x,y), data in entries:
        table.append([z,x,y,len(body),len(data)])
        body.extend(data)
    header = encoded({'tiles':table})
    return b'ATB1' + struct.pack('<I',len(header)) + header + body


def object_file(root, raw):
    data = gzip.compress(raw,compresslevel=6,mtime=0)
    if len(data)>4*MIB or len(raw)>16*MIB:
        raise ValueError('Rail pack would exceed the reader limit')
    digest = hashlib.sha256(data).hexdigest()
    path = root / 'objects' / digest[:2] / digest
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_bytes(data)
    return digest


def region(z,x,y):
    return 'overview' if z<5 else f'{x>>(z-5)}-{y>>(z-5)}'


def write_region(root, rows):
    groups = defaultdict(list)
    # All high-zoom layers serving the same location share one pack. Zoom
    # and theme stay separate elsewhere, so a world view needs no detail.
    for z,x,y,layer,data in rows:
        family = 'detail' if z == 10 else layer
        groups[family,z,x>>2,y>>2].append(((z,x,y),data))
    files, tiles = [], {}
    for (family,*_), group in sorted(groups.items()):
        batch, size = [], 0
        def flush():
            if not batch:
                return
            for key,_ in batch:
                address = family+'/'+'/'.join(map(str,key))
                if address in tiles:
                    raise ValueError('Duplicate snapshot address')
                tiles[address] = len(files)
            files.append(object_file(root,bundle(batch)))
        for key, group_rows in itertools.groupby(group,key=lambda row:row[0]):
            data = b''.join(gzip.decompress(row[1]) for row in group_rows)
            if batch and size + len(data) > 256*1024:
                flush()
                batch, size = [], 0
            batch.append((key,data))
            size += len(data)
        flush()
    return object_file(root,encoded({'tiles':tiles,'files':files})), len(tiles), len(files)


def pack(db, source, root):
    if (source['missingNodeRefs'] or source['missingRegions'] or source['regions']<=0
            or source['schema']!=1 or not source['index']):
        raise ValueError('Incomplete source assembly')
    if db.execute('SELECT generation,export_sha256 FROM metadata').fetchone() != (
            source['index'],hashlib.sha256(Path(__file__).with_name('export.py').read_bytes()).hexdigest()):
        raise ValueError('Snapshot source or export revision changed')
    required = {(z,layer) for z,layer,_,_ in queries()}
    completed = set(db.execute('SELECT z,layer FROM completed'))
    counts = {(z,layer):count for z,layer,count in db.execute(
        'SELECT z,layer,count(*) FROM tiles GROUP BY z,layer')}
    if required != completed or set(counts)!=required:
        raise ValueError('Incomplete railway tile export')
    root.mkdir(parents=True,exist_ok=False)
    # Read one region at a time. Keep large tile payloads out of the sort.
    db.create_function('region',3,region,deterministic=True)
    db.execute('CREATE TEMP TABLE addresses AS SELECT region(z,x,y) AS r,z,x,y,layer FROM tiles')
    db.execute('CREATE INDEX by_region ON addresses(r,z,x,y,layer)')
    directories = {}
    tile_count = pack_count = 0
    for (r,) in db.execute('SELECT DISTINCT r FROM addresses ORDER BY r'):
        entries = db.execute("""SELECT a.z,a.x,a.y,a.layer,t.tile FROM addresses a
            JOIN tiles t USING (z,x,y,layer) WHERE r=? ORDER BY a.z,a.x,a.y,a.layer""",(r,))
        digest, tiles, packs = write_region(root,entries)
        tile_count += tiles
        pack_count += packs
        directories[r] = digest
    info = dict(format='atlas-rail-1',world=True,regions=directories,
                regionCount=len(directories),tileCount=tile_count,packCount=pack_count,
                source=source['index'],fromUTC=source['oldestTimestamp'],throughUTC=source['newestTimestamp'])
    (root/'manifest.json').write_bytes(encoded(info)+b'\n')
    (root/'counts.json').write_bytes(encoded({f'{z}/{l}':n for (z,l),n in counts.items()})+b'\n')
    (root/'README.md').write_text(
        '# Railway Atlas rail data\n\n© OpenStreetMap contributors, under the '
        '[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). '
        'See [OpenStreetMap attribution](https://www.openstreetmap.org/copyright).\n\n'
        f"Derived from Geofabrik OpenStreetMap extracts assembled by Railway Atlas, generation {source['index']}. "
        'The manifest identifies the source dates. The data includes mapped and historic objects. '
        'It does not describe current train operation.\n\n'
        'The complete derived database is this tree. Each digest addresses a gzip file under '
        '`objects/<first two hex digits>/<sha256>`. The manifest points to regional JSON directories. '
        'Each directory maps family/z/x/y to an index into files, the digests of ATB1 bundles of Mapbox vector tiles. '
        'See the railway snapshot build and decoder in [Railway Atlas](https://github.com/c933103/openrailwaystyle).\n')
    print('regions',len(directories),'tiles',tile_count,'packs',pack_count,flush=True)


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('database',type=Path)
    cli.add_argument('assembly',type=Path)
    cli.add_argument('output',type=Path)
    args=cli.parse_args()
    with sqlite3.connect(args.database.resolve().as_uri()+'?mode=ro',uri=True) as con:
        pack(con,json.loads(args.assembly.read_text()),args.output)
