"""Blind geometry matching of physical cut panels, including multiplicity."""
import csv,json,math
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from scipy.optimize import linear_sum_assignment
from svgpathtools import Arc,QuadraticBezier,CubicBezier
root=Path('bench10')
dataset=Path('gcd/split9')
def edges(panel,factor):
 v=[complex(*x) for x in panel['vertices']]
 result=[]
 for edge in panel['edges']:
  a,b=[v[i] for i in edge['endpoints']];c=edge.get('curvature')
  if not c:points=[a,b]
  else:
   if isinstance(c,list):c=dict(type='quadratic',params=[c])
   p=c['params']
   if c['type']=='circle':
    r,large,right=p;curve=Arc(a,r*(1+1j),0,large,right,b)
   else:
    ctrl=[a+complex(*z)*(b-a) for z in p]
    curve={'quadratic':QuadraticBezier,'cubic':CubicBezier}[c['type']](a,*ctrl,b)
   points=[curve.point(t) for t in np.linspace(0,1,49)]
  result.append(np.array([[z.real,z.imag] for z in points])*factor)
 return result

def canonical(v):
 v=np.array(v,float)
 # Polygon area centroid, then principal axis of uniformly sampled perimeter.
 q=np.roll(v,-1,axis=0);cross=v[:,0]*q[:,1]-v[:,1]*q[:,0]
 area=abs(cross.sum())/2
 if area<.001:raise ValueError('Empty cut panel')
 center=((v+q)*cross[:,None]).sum(0)/(3*cross.sum())
 v-=center
 d=np.r_[0,np.cumsum(np.linalg.norm(q-v-center,axis=1))]
 samples=np.array([np.interp(np.linspace(0,d[-1],256,endpoint=False),d,np.r_[col,col[0]]) for col in v.T])
 return v@np.linalg.eigh(np.cov(samples))[1],float(area)

def pair(v,u):
 radius=max(np.linalg.norm(w,axis=1).max() for w in (v,u))
 def raster(w):
  im=Image.new('1',(144,144));ImageDraw.Draw(im).polygon((w*(70/radius)+71.5).round().astype(int).reshape(-1).tolist(),1)
  return np.asarray(im)
 a,b=raster(v),raster(u)
 best=(-1,None)
 for mirror in [1,-1]:
  for i in range(4):
   candidate=np.rot90(b[:,::mirror],i)
   intersection=np.count_nonzero(a&candidate)
   ratio=intersection/np.count_nonzero(a|candidate)
   if ratio>best[0]:best=(ratio,(mirror,i))
 mirror,i=best[1];w=u*[mirror,1]
 for _ in range(i):w=w[:,::-1]*[1,-1]
 return float(best[0]),w

def compare(ref,pred):
 A=[canonical(p) for n,p in ref];B=[canonical(p) for n,p in pred]
 fits={};cost=np.zeros((len(A),len(B)))
 for i,(a,area) in enumerate(A):
  for j,(b,other) in enumerate(B):
   ratio,align=pair(a,b)
   cost[i,j]=min(area,other,(area+other)*ratio/(1+ratio))
   fits[i,j]=align
 ri,ci=linear_sum_assignment(cost,maximize=True);mapping=dict(zip(ri,ci))
 total=sum(x[1] for x in A+B);shared=cost[ri,ci].sum()
 records=[]
 def pts(p):return p.round(2).tolist()
 for i,(a,area) in enumerate(A):
  r=dict(original=ref[i][0],a=pts(a),score=0)
  if i in mapping:
   j=mapping[i];inter=cost[i,j]
   r.update(draft=pred[j][0],b=pts(fits[i,j]),score=round(100*inter/(area+B[j][1]-inter),3))
  records.append(r)
 for j,(b,_) in enumerate(B):
  if j not in ci:records.append(dict(draft=pred[j][0],b=pts(b),score=0))
 return round(100*shared/(total-shared),3),records

def assess(gid,draft):
 source=json.loads((dataset/'test'/gid/'pattern.json').read_text())
 factor=1000/source['properties']['units_in_meter']
 ref=[(name,np.vstack([a[:-1] for a in edges(p,factor)])) for name,p in source['pattern']['panels'].items()]
 pred=[(p['id']+' '+str(i+1),p['vertices']) for block in draft['blocks'] for p in block['pieces'] for i in range(p['quantity'])]
 score,pairs=compare(ref,pred)
 return dict(pattern=score,original=len(ref),recovered=len(pred),pairs=pairs)

def main():
 ids=json.loads((dataset/'splits.json').read_text())['test']
 assert len(ids)==len(set(ids))==92
 categories={r['id']:r['category'] for r in csv.DictReader((dataset/'manifest.csv').open())}
 results=[]
 for gid in ids:
  d=json.loads((root/'drafts'/(gid+'.json')).read_text())
  views=json.loads((root/'visual'/(gid+'.json')).read_text())
  assert len(views)==4
  record=assess(gid,d)
  pairs=record.pop('pairs')
  row=dict(id=gid,category=categories[gid],prediction=' + '.join(b['kind'] for b in d['blocks']),visual=round(np.mean([v['score'] for v in views]),3),**record)
  (root/'records'/(gid+'.json')).write_text(json.dumps(dict(**row,pairs=pairs,views=views)))
  results.append(row)
 with (root/'metrics.csv').open('w') as f:
  writer=csv.DictWriter(f,fieldnames=results[0]);writer.writeheader();writer.writerows(results)
 (root/'index.json').write_text(json.dumps(results))
 for category in ['All']+sorted(set(categories.values())):
  items=[r for r in results if category=='All' or r['category']==category]
  print(category,len(items),*[round(np.mean([r[k] for r in items]),2) for k in ('visual','pattern')])
if __name__=='__main__':main()
