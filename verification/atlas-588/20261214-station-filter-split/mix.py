from pathlib import Path
p=Path("scripts/phase-rgba-fixture.mjs");s=p.read_text()
a="const layers=ps=>"
assert s.count(a)==1
s=s.replace(a,"""// Mixed provider categories and statuses; leave both sentinel features fixed.
for(const [i,feature] of dense.entries()){
 const kind=['train','train','train','subway','light_rail','tram','funicular',''][i%8];
 feature.properties.station=kind;
 feature.properties.feature=kind==='tram'&&i%2?'tram_stop':i%13===0?'halt':'station';
 feature.properties.station_size=['large','normal','small'][i%3];
 if(i%19===0)feature.properties.state='disused';
 if(i%17===0)delete feature.properties.station;
}
"""+a)
Path("scripts/phase-rgba-mix-fixture.mjs").write_text(s)
