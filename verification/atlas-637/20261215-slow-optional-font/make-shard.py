import hashlib,json,sys
from pathlib import Path
from fontTools.ttLib import TTFont
source=Path(sys.argv[1])/'preview-SC.otf'
import subprocess
output=Path('preview-SC-one-pair.otf')
subprocess.run([sys.executable,'-m','fontTools.subset',str(source),'--unicodes=U+6CE8,U+E0102','--output-file='+str(output)],check=True)
font=TTFont(output)
pairs={chr(base)+chr(selector):'default' if glyph is None else glyph
 for t in font['cmap'].tables if t.format==14 for selector,entries in t.uvsDict.items()
 for base,glyph in entries}
manifest=json.loads(Path('pairs.json').read_text())
assert pairs=={'注󠄂':manifest['preview-SC.otf']['pairs']['注󠄂']},pairs
digest=hashlib.sha256(output.read_bytes()).hexdigest()
assert digest=='69e34d610365598aebac1afa93236f6307f99df16935e7e09e305a7f08e2ebdb'
Path('shard.json').write_text(json.dumps({'preview-SC.otf':{'sha256':digest,'pairs':pairs}},indent=2)+'\n')
print(output.stat().st_size,digest)
