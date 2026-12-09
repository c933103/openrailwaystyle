import re,subprocess,pathlib
g=lambda *x: subprocess.check_output(['git',*x])
s=pathlib.Path('scale.txt').read_text()
tree=s.splitlines()[0]
files=re.findall(r'^CONFLICT \(content\): Merge conflict in (.+)$',s,re.M)
a='20261209-curated-station-caption-1'
b='20261209-viewport-station-growth-1'
c='20261209-viewport-station-reconcile-1'
pat=r'^<<<<<<< main\n(.*?)^=======\n(.*?)^>>>>>>> scale\n'
n=v=0
for f in files:
  def pick(m):
    global n,v
    n+=1
    left,right=m.groups()
    if left.replace(a,c)==right.replace(b,c): v+=1; return left
    if f=='styles/app.mjs' and 'measureWebglStationGrowth' in right and left.replace(a,c).replace('createStationViewPaint, WORLD','createStationViewPaint, measureWebglStationGrowth, nextStationGrowth, WORLD')==right.replace(b,c).replace('labelExpression, labelFields','labelExpression, curatedStationLabelExpression, labelFields'): return right.replace('labelExpression, labelFields','labelExpression, curatedStationLabelExpression, labelFields')
    if f=='styles/station-world.mjs' and 'stationMarkerDiameter' in left and 'stationMarkerDiameter' in right: return right
    if f=='styles/flat-frame.mjs':
      if 'const frame=Symbol()' in left and 'const decodedLayer=' in right: return left+right.replace('vector.layer(name)','vector.layer(name,frame)')
      if 'vector.layer(name,frame)' in left and 'decodedLayer(vector,name)' in right: return right
    raise RuntimeError(f)
  raw=g('show',f'{tree}:{f}').decode()
  pathlib.Path('resolved',f).parent.mkdir(parents=True,exist_ok=True)
  pathlib.Path('resolved',f).write_text(re.sub(pat,pick,raw,flags=re.M|re.S).replace(a,c).replace(b,c))
print(f'{len(files)} files, {n} resolved hunks ({v} version-only)')
