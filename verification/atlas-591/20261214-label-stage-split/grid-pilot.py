from pathlib import Path
p=Path("styles/flat-labels.mjs")
s=p.read_text()
for a,b in [
 ("const cell=64,buckets=new Map(), counts=new Map(),drawn=[];", "const cell=64,buckets=new Map(), counts=new Map(),drawn=[],columns=Math.floor(camera.width/cell)+1;"),
 ("if(fn(x+':'+y))return true;", "if(fn(y*columns+x))return true;"),
 ("const collides=rect=>visit(rect,key=>(buckets.get(key)??[]).some(o=>\n    rect.left<o.right&&rect.right>o.left&&rect.top<o.bottom&&rect.bottom>o.top));", """const collides=rect=>visit(rect,key=>{
    const bucket=buckets.get(key);
    if(!bucket)return false;
    for(const o of bucket)if(rect.left<o.right&&rect.right>o.left&&rect.top<o.bottom&&rect.bottom>o.top)return true;
    return false;
  });"""),
 ("if(!buckets.has(key))buckets.set(key,[]);\n    buckets.get(key).push(rect);","const bucket=buckets.get(key);\n    if(bucket)bucket.push(rect);else buckets.set(key,[rect]);")]:
 assert s.count(a)==1,a
 s=s.replace(a,b)
p.write_text(s)
