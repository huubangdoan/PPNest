import numpy as np,copy,json,hashlib
from pathlib import Path
from assembly10 import graph,assemble
from fixtures10 import make
from score10 import compare,root,dataset
def links(seams):return {frozenset([a,b]) for a,b,_ in seams}
def stripped(d):
 clean=copy.deepcopy(d)
 del clean['pattern']['stitches']
 panels=clean['pattern']['panels'];old=list(panels);names={k:'P'+str(i+40) for i,k in enumerate(old)}
 clean['pattern']['panels']={names[k]:dict(vertices=p['vertices'],edges=[{x:y for x,y in e.items() if x in ('curvature','endpoints','open')} for e in p['edges']]) for k,p in reversed(list(panels.items()))}
 inverse={v:k for k,v in names.items()}
 pred=graph(clean)[3]
 return clean,{frozenset([(inverse[a],i),(inverse[b],j)]) for (a,i),(b,j),_ in pred}
rows=json.loads((root/'index.json').read_text())
assert len(rows)==len(set(r['id'] for r in rows))==92
total=np.zeros(3,int);detail={}
for row in rows:
 gid=row['id'];r=json.loads((root/'records'/(gid+'.json')).read_text())
 assert len(r['views'])==4 and len(r['pairs'])==max(r['original'],r['recovered'])
 assert all(0<=row[k]<=100 for k in ['visual','pattern'])
 original=json.loads((dataset/'test'/gid/'pattern.json').read_text())
 truth=links(graph(original)[2]);_,pred=stripped(original)
 detail[gid]=dict(correct=len(truth&pred),predicted=len(pred),actual=len(truth))
 total+=[len(truth&pred),len(pred),len(truth)]
(root/'blind.json').write_text(json.dumps(detail))
print('blind seam links TP, predicted, actual',total,flush=True)
square=[('q',[[0,0],[1,0],[1,1],[0,1]])]
assert compare(square,square)[0]==100 and compare(square*2,square)[0]==50
for k in [False,True]:
 d=make(k);original=copy.deepcopy(d)
 truth=links(graph(d)[2]);clean,pred=stripped(d)
 assert pred==truth
 for spec in [d,clean]:
  sim=assemble(spec);v=np.array(sim['vertices'])
  assert np.isfinite(v).all() and np.ptp(v[:,1])>900
  assert len(sim['seams'])==len(truth) and sim['stats']['inside']==0
  print(k,sim['stats'],flush=True)
 assert d==original
for key in ['rand_4D67COCM29','rand_2C2MCFXST8']:
 d=json.loads((dataset/'test'/key/'pattern.json').read_text())
 sim=assemble(d);print(key,sim['stats'],np.array(sim['vertices']).min(0),np.array(sim['vertices']).max(0),flush=True)
from assembly10 import workspace
for gid in ['rand_4D67COCM29','rand_2C2MCFXST8']:
 for d in json.load(open('bench10/drafts/'+gid+'.json'))['blocks']:
  r=workspace(d)
  print('Workspace',gid,r['stats'],flush=True)
