"""Export the two Atlas composites from a private, disposable importer database."""
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from pmtiles.reader import MemorySource, Reader, all_tiles
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write

# Two complete z11 cells covering central Tokyo. The DB contains the surrounding
# region so clipped tracks, station clusters and route ranks keep their context.
GRID = (11, 1818, 806, 1820, 807)  # east and south exclusive
TRACK = {'railway_line_high': (7, 16), 'railway_text_km': (10, 16)}
STATION = {'standard_railway_text_stations_low': (4, 6),
           'standard_railway_text_stations_med': (7, 7),
           'standard_railway_text_stations': (8, 16),
           'standard_railway_grouped_station_areas': (14, 14)}
GROUPS = {'tracks': TRACK, 'stations': STATION}
IMPORT_REV = '8f4ef2057c175ad6d74e876d5b642036e31a19f3'


def lon(x):
    return x * 360 / 2**GRID[0] - 180


def lat(y):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2*y/2**GRID[0]))))


def tile_range(z):
    scale = 2**(z - GRID[0])
    halo = 1 if z == 14 else 0
    return (range(math.floor(GRID[1]*scale)-halo, math.ceil(GRID[3]*scale)+halo),
            range(math.floor(GRID[2]*scale)-halo, math.ceil(GRID[4]*scale)+halo))


def checksum(data):
    return hashlib.sha256(data).hexdigest()


def pilot_functions(source):
    # Keep the pinned importer's actual ranking, selection, thematic fields
    # and zoom rules. Adapt only geometry clipping, stored languages and order.
    # These SQL functions are installed in the local build database only.
    coverage = ('ST_Envelope(ST_Collect(ST_TileEnvelope(11,1818,806),'
                'ST_TileEnvelope(11,1819,806)))')
    # Build the z14 worker's complete 3x3 neighborhood at every coverage edge.
    coverage = f'(CASE WHEN z=14 THEN ST_Expand({coverage},40075016.68557849/16384) ELSE {coverage} END)'
    statements = []
    for name in {**TRACK, **STATION}:
        body = re.search(r'CREATE OR REPLACE FUNCTION ' + name + r'\(.*?\n\);', source, re.S)[0]
        body = body.replace('FUNCTION '+name+'(', 'FUNCTION atlas_'+name+'(', 1)
        body, n = re.subn(r'ST_AsMVTGeom\((way|center),',
                          rf'ST_AsMVTGeom(ST_Intersection(\1, {coverage}),', body)
        if n != 1:
            raise ValueError('Changed geometry contract for ' + name)
        body = body.replace('&& ST_TileEnvelope(z, x, y)', '&& ST_Intersection(' + coverage + ', ST_TileEnvelope(z,x,y))')
        if 'query json' in body:
            body = body.replace('map_reference as label,',
                                'map_reference as label, hstore_to_jsonb(name_tags) as names,')
        # Preserve the cartographic sort order and break ties by stable identity.
        end = '\n  ) as tile'
        body = body.replace(end, (', id' if 'order by' in body.lower() else '\n    ORDER BY id') + end)
        statements.append(body)
    return '\n'.join(statements)


def tile_query(layers):
    queries = []
    for z in range(min(a for a, b in layers.values()), max(b for a, b in layers.values())+1):
        xs, ys = tile_range(z)
        functions = []
        for layer, (first, last) in layers.items():
            if first <= z <= last:
                query = ", '{}'::json" if layer.startswith('standard_railway_text_stations') else ''
                functions.append(f"atlas_{layer}({z}, x, y{query})")
        queries.append(f"select {z} as z,x,y,{' || '.join(functions)} as tile "
                       f"from generate_series({xs.start},{xs.stop-1}) x, "
                       f"generate_series({ys.start},{ys.stop-1}) y")
    # psql text COPY with hex has no newlines or escaping in the payload.
    return ("SET max_parallel_workers_per_gather=0; SET jit=off; COPY (SELECT z,x,y,"
            "encode(tile,'hex') FROM (" + " UNION ALL ".join(queries) +
            ") q WHERE octet_length(tile)>0) TO STDOUT;")


def export(source, db, pin, out):
    if subprocess.check_output(['git', '-C', source, 'rev-parse', 'HEAD'], text=True).strip() != IMPORT_REV:
        raise ValueError('Unexpected importer revision')
    args = ['docker', 'exec', '-i', db, 'psql', '-Xq', '-U', 'postgres', '-d', 'gis', '-v', 'ON_ERROR_STOP=1']
    subprocess.run(args, input=pilot_functions((source/'import/sql/tile_views.sql').read_text()), text=True, check=True)
    bounds = [lon(GRID[1]), lat(GRID[4]), lon(GRID[3]), lat(GRID[2])]
    manifest = {'schema': 1, 'region': 'tokyo', 'grid': GRID, 'bounds': bounds,
                'source': pin, 'importer': IMPORT_REV, 'license': 'ODbL-1.0',
                'attribution': '© OpenStreetMap contributors', 'archives': {}}
    out.mkdir(parents=True, exist_ok=True)
    # Unique staging on the same filesystem. Interruption leaves the pointer and
    # every immutable artifact of an earlier build intact.
    with tempfile.TemporaryDirectory(dir=out) as stage:
        stage = Path(stage)
        for group, layers in GROUPS.items():
            result = subprocess.check_output(args, input=tile_query(layers), text=True)
            tiles = {}
            for row in result.splitlines():
                z, x, y, payload = row.split('\t')
                tiles[zxy_to_tileid(int(z), int(x), int(y))] = bytes.fromhex(payload)
            if not tiles:
                raise ValueError('Empty pilot composite: ' + group)
            target = stage / (group + '.pmtiles')
            with write(target) as archive:
                for tile_id, payload in sorted(tiles.items()):
                    archive.write_tile(tile_id, gzip.compress(payload, compresslevel=9, mtime=0))
                archive.finalize({'tile_type': TileType.MVT, 'tile_compression': Compression.GZIP,
                                  **dict(zip(['min_lon_e7','min_lat_e7','max_lon_e7','max_lat_e7'],
                                             [round(v*1e7) for v in bounds])),
                                  'center_lon_e7':1397671000, 'center_lat_e7':356812000, 'center_zoom':11},
                                 {'name':'Atlas Tokyo '+group, 'attribution':manifest['attribution'],
                                  'license':manifest['license'], 'source':pin,
                                  'vector_layers':[{'id':k, 'fields':{}, 'minzoom':v[0], 'maxzoom':v[1]}
                                                   for k,v in layers.items()]})
            data = target.read_bytes()
            source_bytes = MemorySource(data)
            check = Reader(source_bytes)
            if check.header()['addressed_tiles_count'] != len(tiles):
                raise ValueError('Archive directory count mismatch')
            for xyz, compressed in all_tiles(source_bytes):
                if gzip.decompress(compressed) != tiles.pop(zxy_to_tileid(*xyz)):
                    raise ValueError(f'Archive round-trip failed at {xyz}')
            if tiles:
                raise ValueError('Missing tiles')
            sha = checksum(data)
            filename = f'{group}-{sha}.pmtiles'
            target.replace(out/filename)
            header = check.header()
            manifest['archives'][group] = {'file':filename, 'bytes':len(data), 'sha256':sha,
                                           'tiles':header['addressed_tiles_count'],
                                           'minzoom':header['min_zoom'], 'maxzoom':header['max_zoom']}
        manifest['generation'] = checksum(json.dumps(manifest, sort_keys=True).encode())
        file = 'manifest-' + manifest['generation'] + '.json'
        (stage/file).write_text(json.dumps(manifest, indent=2, ensure_ascii=False)+'\n')
        (stage/file).replace(out/file)
        print(out/file)


if __name__ == '__main__':
    source, db, pin, out = sys.argv[1:]
    export(Path(source), db, json.loads(Path(pin).read_text()), Path(out))
