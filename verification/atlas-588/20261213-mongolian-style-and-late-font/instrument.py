from pathlib import Path
p=Path('styles/glyph-fallback.mjs')
s=p.read_text().replace("const generated = [];","const generated = [];\n      const auditBeg=performance.now();")
s=s.replace("const encoded = encodeGlyphPbf(stacks);","const encoded = encodeGlyphPbf(stacks);\n      if(first>=6144)console.debug('atlas-kernel '+JSON.stringify(['generate',first,performance.now()-auditBeg,generated.length,encoded.byteLength]));")
p.write_text(s)
