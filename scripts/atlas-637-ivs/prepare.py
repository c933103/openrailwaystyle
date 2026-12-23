"""Offline extraction. Pass exact CJKFont1 Unicode Sans Regular TTC and Jigmo 313."""
from fontTools.ttLib import TTCollection, TTFont
from fontTools import subset
from hashlib import sha256
from pathlib import Path
import sys, json, struct, gzip

out=Path('generated')
out.mkdir(exist_ok=True)
def digest(p):
    return sha256(Path(p).read_bytes()).hexdigest()
def varint(n):
    while n>127:
        yield (n&127)|128
        n >>= 7
    yield n
def index(path):
    # Explicit defaults use the nominal glyph in THIS face, not a missing record.
    rows={}
    with TTFont(path,lazy=True) as f:
        nominal=f.getBestCmap()
        for table in f['cmap'].tables:
            if table.format!=14: continue
            for vs,items in table.uvsDict.items():
                assert 0xfe00<=vs<=0xfe0f or 0xe0100<=vs<=0xe01ef
                ordinal=vs-0xfe00 if vs<=0xfe0f else 16+vs-0xe0100
                for base,glyph in items:
                    assert 0<=base<0x110000 and not 0xd800<=base<=0xdfff
                    effective=nominal.get(base) if glyph is None else glyph
                    assert effective and f.getGlyphID(effective)>0
                    k=ordinal*0x110000+base
                    assert k not in rows
                    rows[k]=int(glyph is None)
    data=bytearray(b'IVS1'+bytes.fromhex(digest(path))+struct.pack('>I',len(rows)))
    prev=-1
    for key,default in sorted(rows.items()):
        data.extend(varint((key-prev)*2+default))
        prev=key
    idx=path.with_suffix('.ivs')
    idx.write_bytes(data)
    return dict(file=path.name,sha256=digest(path),index=idx.name,indexSHA=digest(idx),count=len(rows),
                defaults=sum(rows.values()),bytes=path.stat().st_size,indexBytes=len(data),gzip=len(gzip.compress(data,mtime=0)))
def main(ttc,rare):
    assert digest(ttc)=='9b8e0767ece4d3cb586ec76e4c3117b97a99c95e38e2a93e4c97aa0ce99d7e5d'
    assert digest(rare)=='04793ac7ac5986acddfeb5050b5a4c312af46f75991ef7eb5a088300531076fc'
    (out/'313.woff2').write_bytes(Path(rare).read_bytes())
    c=TTCollection(ttc,lazy=True,recalcTimestamp=False,recalcBBoxes=False)
    manifest={}
    for i,region in enumerate(['JP','KR','SC','TC','HK','KX','MO']):
        f=c.fonts[i]
        assert f['name'].getDebugName(1)==f'CJKFont1 Unicode Sans {region} Part 1'
        path=out/(region+'.otf')
        f.save(path,reorderTables=False)
        if i==2: assert digest(path)=='49199b8eed627e0ce46efed10c9b44b9e1da8b9bb54106971d433d2b4ef57f48'
        if i==3: assert digest(path)=='5f0c508d7f1763859a63cd89e46a71ef51f51f1da32af390b3da30ee5c3d190e'
        manifest[region]=index(path)
    # Derive tiny test-only fonts. Default face's own nominal is the positive
    # outline, distinct from the first (Atlas) face. Reference has no selector.
    for mode in ('explicit','reference','shard'):
        f=TTFont(out/'SC.otf',recalcTimestamp=False)
        fmt=next(t for t in f['cmap'].tables if t.format==14)
        alt=dict(fmt.uvsDict[0xe0102])[0x6ce8]
        if mode!='shard':
            for t in f['cmap'].tables:
                if t.isUnicode() and t.format!=14 and 0x6ce8 in t.cmap:
                    t.cmap[0x6ce8]=alt
        fmt.uvsDict={0xe0102:[(0x6ce8,None if mode=='explicit' else alt)]}
        if mode=='reference': f['cmap'].tables.remove(fmt)
        s=subset.Subsetter()
        s.populate(unicodes=[0x6ce8,0xe0102])
        s.subset(f)
        path=out/(mode+'.otf')
        f.save(path)
        manifest[mode]=index(path)
    # Independent scalar-only WebGL oracle. Expose the two original registered
    # CFF outlines through ordinary cmaps, with no format 14 in the oracle.
    f=TTFont(out/'SC.otf',recalcTimestamp=False)
    t14=next(t for t in f['cmap'].tables if t.format==14)
    for base,vs in [(0x6ce8,0xe0102),(0x31350,0xe0100)]:
        alt=dict(t14.uvsDict[vs])[base]
        for table in f['cmap'].tables:
            if table.isUnicode() and table.format!=14 and base in table.cmap:
                table.cmap[base]=alt
    f['cmap'].tables.remove(t14)
    sub=subset.Subsetter()
    sub.populate(unicodes=[0x6ce8,0x31350])
    sub.subset(f)
    f.save(out/'oracle.otf')
    manifest['oracle']=index(out/'oracle.otf')
    assert manifest['explicit']['defaults']==1 and manifest['shard']['count']==1
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    print(json.dumps(manifest,indent=2))
if __name__=='__main__': main(*sys.argv[1:])
