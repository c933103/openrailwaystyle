import hashlib, json, sys
from pathlib import Path
from fontTools.ttLib import TTFont
root=Path(sys.argv[1]); manifest={}
bases={0x31350,0x6ce8,0x666e,0x901a}
for name in ['preview-SC.otf','preview-TC.otf']:
    p=root/name
    f=TTFont(p)
    m=f.getBestCmap()
    pairs={}
    for table in f['cmap'].tables:
        if table.format != 14:
            continue
        for sel, rows in table.uvsDict.items():
            for base, glyph in rows:
                if base in bases and base in m:
                    pairs[chr(base)+chr(sel)]='default' if glyph is None else glyph
    manifest['jigmo.woff2' if name.startswith('rare-') else name]={'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'pairs':pairs}
print(json.dumps(manifest, indent=2, sort_keys=True))
