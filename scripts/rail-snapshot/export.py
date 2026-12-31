"""Export Atlas railway MVTs from an offline, imported OSM extract.

Uses only psql. The database is disposable. No public tile endpoint is read.
Keep low and middle zoom selection in the importer. At high zoom store a
single high-precision z10 parent and recover XYZ children in the client.
"""
import argparse
import contextlib
import gzip
import hashlib
import json
import sqlite3
import subprocess
import time
from pathlib import Path

OVERVIEWS = ('standard', 'speed', 'electrification', 'signals', 'track', 'operator')
STATIONS = """id, name, map_reference AS label, station_size, operator_color,
    operator_bright,owner_color,owner_bright,hstore_to_jsonb(name_tags) AS names"""
DETAIL = """id, way_length, feature, state, usage, service, highspeed, preserved,
    tunnel, bridge, name, ref, track_ref, track_class, axle_load, metre_load,
    preferred_direction, rank, maxspeed, speed_label, train_protection_rank,
    train_protection[1] AS train_protection0,train_protection[2] AS train_protection1,
    train_protection[3] AS train_protection2, train_protection_construction_rank,
    train_protection_construction, electrification_state, voltage, frequency,
    maximum_current, future_voltage, future_frequency, future_maximum_current,
    array_to_string(gauges, ', ') AS gauges,gaugeint0,gauge0,gaugeint1,gauge1,
    gaugeint2,gauge2,loading_gauge,operator,operator_color,operator_bright,
    primary_operator,owner,owner_color,owner_bright,route_count,passenger_lines,rack,radio"""
COLORS = 'operator_color,operator_bright,owner_color,owner_bright'
# Only layers consumed by Atlas. A full edge length and platform numbers
# are attributes of the unclipped object, even across tile boundaries.
LAYERS = {
    'railway_line_high': ('railway_line_view', 'way', DETAIL, 'coalesce(layer,0),rank NULLS LAST,maxspeed NULLS FIRST,id'),
    'standard_railway_text_stations': ('railway_text_stations', 'center', STATIONS+', state,feature,station,count', 'importance DESC NULLS LAST,id'),
    'standard_railway_grouped_station_areas': ('standard_railway_grouped_station_areas_view', 'way', 'id', 'id'),
    'standard_station_entrances': ('standard_station_entrances_view', 'way', 'id,label', 'id'),
    'standard_railway_platforms': ('standard_railway_platforms_view','way',
        "id,feature,name,height,array_to_string(ref,';') AS ref", 'id'),
    'standard_railway_platform_edges': ('standard_railway_platform_edges_view','way', 'id,ref,height,length', 'id'),
    'railway_signals': ('railway_signals_view', 'way', "id,railway,ref,array_to_string(caption, E'\\n') AS caption,type,azimuth,direction_both" +
       ''.join(f',{key}{i}' for key in ('category','deactivated','feature','icon_height') for i in range(12)),
       'rank NULLS FIRST,id'),
    'electrification_catenary': ('electrification_catenary_view','way', 'id,feature,ref,transition,'+COLORS,'id'),
    'electrification_substation': ('electrification_substation_view','way','id,name,'+COLORS,'id'),
    # The Atlas style displays individual crossing marks at z15, not clusters.
    'points_of_interest': ('pois','center','id,feature,type,ref','rank DESC,id'),
}


# The child renderer retains 64 units on a 4096-unit tile. Give each
# parent the same margin, including features entirely on the other side.
MARGIN = 64 / 4096


def high(layer, z=10):
    table, geom, fields, order = LAYERS[layer]
    extent = 4096 * (1 << (20 - z))
    predicate = " AND type='level_crossing'" if layer == 'points_of_interest' else ''
    tile = f'ST_TileEnvelope({z}, t.x, t.y)'
    envelope = f'ST_TileEnvelope({z}, t.x, t.y, margin => {MARGIN})'
    box = 'buffered' if table == 'railway_text_stations' else 'way'
    return f"""(SELECT ST_AsMVT(feature_row,'{layer}',{extent},'geom')
    FROM (SELECT ST_AsMVTGeom({geom},{tile},{extent},{int(extent*MARGIN)},true) AS geom, {fields}
          FROM {table}
          WHERE {box} && {envelope} {predicate}
          ORDER BY {order}) AS feature_row
    WHERE geom IS NOT NULL)"""


def station(z):
    if z <= 7:
        suffix = '_med' if z == 7 else '_low'
        fields = STATIONS
        test = f"""feature='station' AND state='present'
            AND (station IS NULL OR station NOT IN ('light_rail','monorail','subway'))
            AND discr_iso > 213000 * exp(-0.33 * {z}) - 18000
            AND station_size IN ('large','normal')"""
    else:
        suffix = ''
        fields = STATIONS + ', state, feature, station, count'
        features = "'station','yard'" + (",'halt'" if z >= 9 else '')
        blocked = "'light_rail','subway','monorail','funicular','miniature'" + (",'tram'" if z >= 9 else '')
        test = f"state='present' AND feature IN ({features}) AND station NOT IN ({blocked})"
    box = f'ST_TileEnvelope({z},t.x,t.y)'
    return f"""(SELECT ST_AsMVT(f,'standard_railway_text_stations{suffix}',4096,'geom')
    FROM (SELECT ST_AsMVTGeom(center,{box},4096,64,true) AS geom, {fields}
          FROM railway_text_stations WHERE buffered && {box} AND {test}
          ORDER BY importance DESC NULLS LAST,id) f WHERE geom IS NOT NULL)"""


def cells(table, geom, z, where='', margin=0):
    # Enumerate every tile touching every feature's bounding box, including
    # both ends of a track that crosses a tile without a vertex in it.
    n = 1 << z
    def index(extreme, offset):
        return f'greatest(0,least({n-1},floor((0.5+({extreme})/40075016.68557849)*{n}+({offset}))::integer))'
    return f"""SELECT DISTINCT x,y FROM {table}
    CROSS JOIN LATERAL generate_series({index(f'ST_XMin({geom})',-margin)},{index(f'ST_XMax({geom})',margin)}) x
    CROSS JOIN LATERAL generate_series({index(f'-ST_YMax({geom})',-margin)},{index(f'-ST_YMin({geom})',margin)}) y
    WHERE {geom} IS NOT NULL {where}"""


def queries():
    for z in range(7):
        for family in OVERVIEWS:
            yield z, family, f"{family}_railway_line_low({z},t.x,t.y)", f'SELECT x,y FROM generate_series(0,{2**z-1}) x,generate_series(0,{2**z-1}) y'
    for z in range(4,10):
        yield z, 'stations', station(z), cells('grouped_stations_with_importance','buffered',z)
    for z in range(7,10):
        yield z, 'tracks', f'railway_line_high({z},t.x,t.y)', cells('railway_line','way',z,"AND service IS NULL AND feature IN ('rail','ferry','light_rail')")
    for layer,(table, geom, _, _) in LAYERS.items():
        if table == 'railway_text_stations':
            table,geom = 'grouped_stations_with_importance','buffered'
        if table == 'railway_line_view':
            table = 'railway_line'
        predicate = "AND type='level_crossing'" if table == 'pois' else ''
        yield 10,layer,high(layer),cells(table,geom,10,predicate,margin=MARGIN)


# A mapped operator can contain a literal backslash. PostgreSQL's text
# cast to bytea interprets escape sequences. Hash the UTF-8 bytes instead,
# shadowing only the disposable session's views, never editing the importer.
SAFE_LABELS = r"""
DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['railway_line_view','railway_text_stations',
                            'electrification_catenary_view','electrification_substation_view']
  LOOP
    EXECUTE format('CREATE TEMP VIEW %I AS %s',v,
      regexp_replace(pg_get_viewdef(v::regclass,true),
        'sha256\(([^()]+)::bytea\)', 'sha256(convert_to(\1,''UTF8''))','g'));
  END LOOP;
END $$;
"""


def stream(container, sql):
    cmd = ['docker','exec','-i',container,'psql','-X','-qAt','-U','postgres','-d','gis','-v','ON_ERROR_STOP=1']
    with subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE) as process:
        process.stdin.write(("SET jit=off; SET max_parallel_workers_per_gather=0; SET work_mem='128MB';\n"+SAFE_LABELS+sql).encode())
        process.stdin.close()
        for row in process.stdout:
            x,y,data=row.rstrip(b'\n').split(b'|')
            if data:
                yield int(x),int(y),bytes.fromhex(data.decode())
        if process.wait():
            raise RuntimeError(f'Export failed with exit status {process.returncode}')


def export(container, path, assembly):
    # A failed world build must never silently reuse layers from an earlier
    # database or a different version of the export queries.
    if path.exists():
        raise FileExistsError(path)
    source = json.loads(assembly.read_text())
    if source['missingRegions'] or source['missingNodeRefs'] or not source['index']:
        raise ValueError('Incomplete source assembly')
    with contextlib.closing(sqlite3.connect(path)) as db:
        db.execute('CREATE TABLE metadata(generation TEXT,export_sha256 TEXT)')
        db.execute('INSERT INTO metadata VALUES(?,?)',
                   (source['index'],hashlib.sha256(Path(__file__).read_bytes()).hexdigest()))
        db.execute('CREATE TABLE tiles(z INT,x INT,y INT,layer TEXT,tile BLOB,PRIMARY KEY(z,x,y,layer)) WITHOUT ROWID')
        db.execute('CREATE TABLE completed(z INT,layer TEXT,PRIMARY KEY(z,layer))')
        for z, layer, expr, coords in queries():
            started = time.monotonic()
            total = count = 0
            sql = f"""CREATE TEMP TABLE coords AS {coords};
                ANALYZE coords;
                SELECT t.x,t.y,encode({expr},'hex') FROM coords t ORDER BY t.x,t.y;"""
            with db:
                for x,y,raw in stream(container,sql):
                    tile = gzip.compress(raw,compresslevel=6,mtime=0)
                    count += 1
                    total += len(tile)
                    db.execute('INSERT INTO tiles VALUES(?,?,?,?,?)',(z,x,y,layer,tile))
                if not count:
                    raise ValueError(f'No tiles at z{z} for {layer}')
                db.execute('INSERT INTO completed VALUES(?,?)',(z,layer))
            print(z,layer,count,total,round(time.monotonic()-started,1),flush=True)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('container')
    cli.add_argument('assembly', type=Path)
    cli.add_argument('path', type=Path)
    args = cli.parse_args()
    export(args.container, args.path, args.assembly)
