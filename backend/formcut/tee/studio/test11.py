"""Audit saved predictions and test the same image-only API the UI uses."""
import base64,json,sys,statistics,io
from pathlib import Path
from urllib.request import urlopen
from PIL import Image
from collections import Counter
from vision8 import masks
import numpy as np
base=sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:8775'
ds=Path('gcd/split9')
root=Path('bench11')
rows=json.loads((root/'index.json').read_text())
ids=json.loads((ds/'splits.json').read_text())
assert len(rows)==len(set(r['id'] for r in rows))==92 and {r['id'] for r in rows}==set(ids['test'])
def structure(group,gid):
 d=json.loads((ds/group/gid/'pattern.json').read_text())['pattern']
 return tuple(sorted(len(p['edges']) for p in d['panels'].values()))
def report(tag,items):
 print(tag,len(items),{k:round(statistics.mean(r[k] or 0 for r in items),3) for k in ('pattern10','pattern11','visual10','visual11')},flush=True)
train={structure('train',g) for g in ids['train']}
report('All',rows)
report('Paired', [r for r in rows if r['visual11'] is not None])
report('Unseen edge count multiset',[r for r in rows if structure('test',r['id']) not in train])
def predict(images):
 payload={v:'data:;base64,'+base64.b64encode(blob).decode() for v,blob in zip(['front','back','left','right'],images)}
 return json.load(urlopen(base+'/predict',json.dumps(payload).encode()))['draft']
def check(d):
 p=d['pattern'];used=set()
 for row in p['stitches']:
  for e in row[:2]:
   x=e['panel'],e['edge'];assert x not in used and 0<=x[1]<len(p['panels'][x[0]]['edges']);used.add(x)
 for panel in p['panels'].values():
  assert np.isfinite(panel['vertices']).all()
  for i,e in enumerate(panel['edges']):assert e['endpoints']==[i,(i+1)%len(panel['edges'])]
def same(a,b):
 for k,p in a['pattern']['panels'].items():
  assert np.allclose(p['vertices'],b['pattern']['panels'][k]['vertices'],atol=.001)
 assert a['pattern']['stitches']==b['pattern']['stitches']
 assert a['pattern']['panels'].keys()==b['pattern']['panels'].keys()
for row in rows:check(json.loads((root/'patterns'/(row['id']+'.json')).read_text()))
for r in rows[:3]:
 gid=r['id']
 d=predict([(ds/'test'/gid/(v+'.png')).read_bytes() for v in ['front','back','left','right']])
 check(d)
 print(gid,'sewable',flush=True)
d=predict([urlopen(base+'/example.jpg').read()])
check(d)
d=json.loads((root/'patterns/photo.json').read_text())
for route in ['preview11','stitch']:
 out=json.load(urlopen(base+'/'+route,json.dumps(d).encode()))
 assert 'vertices' not in out and len(out['review']['detached'])==4
 print('Slate dress',route,'blocked',out['review']['issues'],flush=True)
for f in ['pink.png','fitting8/green.jpg']:
 parts=list(masks(Path(f).read_bytes()))
 buf=io.BytesIO()
 Image.fromarray(np.pad(max(parts,key=lambda x:x[0].size)[0],10)).convert('L').save(buf,format='PNG')
 d=predict([buf.getvalue()])
 check(d)
 ready=json.load(urlopen(base+'/fit11',json.dumps(d).encode()))
 print(ready['review']['issues'],flush=True)
 print(f,'single isolated silhouette',len(d['pattern']['panels']),'pieces',len(d['pattern']['stitches']),'seam hypotheses',flush=True)
for url in ['/continuous.json','/joined.json','/case/rand_2C2MCFXST8/pattern.json','/case/rand_300PM233IZ/pattern.json']:
 d=json.load(urlopen(base+url))
 out=json.load(urlopen(base+'/fit11',json.dumps(d).encode()))
 print(url,out['review']['issues'],out.get('stats'),flush=True)
 assert out.get('vertices')
d=json.load(urlopen(base+'/case/rand_0VZLWSZ52V/pattern.json'))
r=json.load(urlopen(base+'/fit11',json.dumps(d).encode()))
print('Slippage check',r['review'].get('drop_mm'),r['review']['issues'],flush=True)
assert r['review']['preview_only'] and not r['fit']['pass'] and any('slipped' in w for w in r['review']['warnings'])
