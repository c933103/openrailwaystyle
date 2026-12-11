import sys
from pathlib import Path
p=Path(sys.argv[1]); s=p.read_text()
def change(needle, replacement):
 global s
 assert s.count(needle)==1,needle
 s=s.replace(needle,replacement)
change('  async function send(entry) {','''  const profiled = entry => entry.origin === 'https://openrailwaymap.app' && !entry.json;
  const stamp = (entry, stage, from, extra={}) => {
    if (profiled(entry)) performance.measure('atlas-stage:pool-'+stage,
      {start:from,detail:{key:entry.url,attempt:entry.attempt,...extra}});
  };
  async function send(entry) {
    stamp(entry,'admission',entry._clock,{readers:entry.readers.size,priority:entry.priority});''')
change("return entry.json ? response.json() : response.arrayBuffer();","""if (!profiled(entry)) return entry.json ? response.json() : response.arrayBuffer();
        const start=performance.now();
        const value=await response.arrayBuffer();
        stamp(entry,'body',start,{bytes:value.byteLength});
        entry._body=performance.now();
        return value;""")
change("      if (entry.validate && !entry.validate(value, entry.url)) {","""      const validateStart=performance.now();
      if (profiled(entry) && entry._body!==undefined) stamp(entry,'body-to-validation',entry._body);
      if (entry.validate && !entry.validate(value, entry.url)) {""")
change("      cache.set(entry.key, value);\n      finish(entry, null, value);","""      stamp(entry,'validation',validateStart,{validated:!!entry.validate});
      const resolveStart=performance.now(), readers=entry.readers.size;
      cache.set(entry.key, value);
      finish(entry, null, value);
      stamp(entry,'cache-and-resolve',resolveStart,{readers,bytes:value.byteLength});""")
change('        attempt: 0, running: false,','        _clock: performance.now(), attempt: 0, running: false,')
p.write_text(s)
