"""Compare station and group coverage in the pilot cells using local PBFs and pyosmium."""
from collections import Counter
import json
import math
import sys

import osmium
from osmium.osm import NODE, RELATION

west, east = [x * 360 / 2048 - 180 for x in (1818, 1820)]
north, south = [math.degrees(math.atan(math.sinh(math.pi * (1 - 2*y/2048)))) for y in (806, 807)]


def audit(path):
    counts = Counter()
    local_nodes = set()
    nodes = osmium.FileProcessor(path).with_filter(osmium.filter.EntityFilter(NODE))
    for node in nodes.with_filter(osmium.filter.KeyFilter('railway', 'public_transport')):
        if west <= node.location.lon < east and south < node.location.lat <= north:
            local_nodes.add(node.id)
            kind = node.tags.get('railway')
            if kind in ('station', 'halt', 'tram_stop', 'milestone', 'subway_entrance'):
                counts[kind] += 1
                if node.tags.get('name:en'):
                    counts[kind + ':name:en'] += 1

    def related(value, member_type, targets):
        relations = osmium.FileProcessor(path).with_filter(osmium.filter.EntityFilter(RELATION))
        return {r.id for r in relations if r.tags.get('public_transport') == value and
                any(m.type == member_type and m.ref in targets for m in r.members)}

    areas = related('stop_area', 'n', local_nodes)
    return dict(counts, localStopAreas=len(areas),
                parentGroups=len(related('stop_area_group', 'r', areas)))


for path in sys.argv[1:]:
    print(json.dumps({'path': path, 'counts': audit(path)}, sort_keys=True))
