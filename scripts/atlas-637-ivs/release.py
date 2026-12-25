"""Build the on-demand faces from the seven verified prepare.py outputs."""
from base64 import b64encode
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
import json
from prepare import TTFont, subset, index, digest, out

dest = Path('../../styles/fonts/ivs-v1')
regions = ['SC', 'TC', 'JP', 'KR', 'MO', 'HK', 'KX']


def mappings(font):
    nominal = font.getBestCmap()
    return {(base, vs): (font.getGlyphID(glyph or nominal[base]), glyph is None)
            for vs, pairs in font['cmap'].getcmap(0, 5).uvsDict.items()
            for base, glyph in pairs}


def build(job):
    name, region, bases = job
    font = TTFont(out / (region + '.otf'), recalcTimestamp=False)
    table = font['cmap'].getcmap(0, 5)
    selected = {vs: [(b, g) for b, g in pairs if b in bases]
                for vs, pairs in table.uvsDict.items()}
    table.uvsDict = {vs: pairs for vs, pairs in selected.items() if pairs}
    expected = mappings(font)
    opts = subset.Options()
    opts.layout_features = []
    opts.name_IDs = ['*']
    sub = subset.Subsetter(options=opts)
    sub.populate(unicodes=bases | set(table.uvsDict))
    sub.subset(font)
    # Verify the actual old-to-new glyph numbering, including nominal defaults.
    assert mappings(font) == {k: (sub.glyph_index_map[g], d) for k, (g, d) in expected.items()}
    file = dest / (name + '.otf')
    font.save(file)
    meta = index(file)
    idx = file.with_suffix('.ivs')
    data = b64encode(idx.read_bytes()).decode()
    idx.unlink()
    assert len(expected) == meta['count']
    print(name, meta['count'], meta['bytes'], flush=True)
    return dict(file=file.name, sha256=meta['sha256'], data=data,
                region=region if name == region else None)


def main():
    dest.mkdir(exist_ok=True)
    tables = {}
    for r in regions:
        with TTFont(out / (r + '.otf')) as font:
            if not tables:
                shared = [font.reader[t] for t in ('CFF ', 'hmtx')]
            assert shared == [font.reader[t] for t in ('CFF ', 'hmtx')]
            tables[r] = mappings(font)
            assert tables[r].keys() == tables['SC'].keys()
    assert digest(out / 'SC.otf') == '49199b8eed627e0ce46efed10c9b44b9e1da8b9bb54106971d433d2b4ef57f48'
    assert tables['HK'] == tables['TC'] == tables['KX']
    different = {k[0] for k in tables['SC'] if len({t[k] for t in tables.values()}) > 1}
    common = sorted({b for b, vs in tables['SC']} - different)
    jobs = [(r, r, different) for r in regions[:5]]
    # Keep all selectors for a base together. Balance by number of pairs.
    chunk, size = set(), 0
    from collections import Counter
    weights = Counter(b for b, vs in tables['SC'])
    for b in common:
        chunk.add(b)
        size += weights[b]
        if size >= 1150 or b == common[-1]:
            jobs.append((format(min(chunk), 'x'), 'SC', chunk))
            chunk, size = set(), 0
    with ProcessPoolExecutor(max_workers=2) as pool:
        faces = list(pool.map(build, jobs))
    Path('faces.json').write_text(json.dumps(faces, indent=2) + '\n')


if __name__ == '__main__':
    main()
