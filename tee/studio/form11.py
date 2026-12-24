"""Feed welded, anonymous sewing graphs through the original V9 dress form and solver."""
import numpy as np
from fit9.drape import axis,origin,rings,solve
from assembly10 import assemble
def preview(d):
 def run(p,links,pins,faces,seams):
  p[:,1]=1415-p[:,1]
  np.random.default_rng(7).shuffle(links)
  p=solve(p,links,pins,rings,origin)
  if not np.isfinite(p).all():raise ValueError('Unstable preview')
  edge=np.array(links);edge=edge[edge[:,3]>.9]
  length=np.linalg.norm(p[edge[:,0].astype(int)]-p[edge[:,1].astype(int)],axis=1)
  strain=100*np.percentile(abs(length/edge[:,2]-1),95)
  r=rings[np.clip((p[:,1]+115).astype(int),0,835)]
  inside=(p[:,0]/r[:,0])**2+((p[:,2]-r[:,2])/r[:,1])**2<1
  q=p.copy();q[:,0]=abs(q[:,0]);q-=origin
  t=np.clip(q@axis,0,608)
  inside|=np.linalg.norm(q-t[:,None]*axis,axis=1)<46-.038*t
  return dict(vertices=p.round(3).tolist(),faces=faces.tolist(),seams=seams,center=[],panels=[str(len(d['pattern']['panels']))+' predicted panels'],arm=[origin.tolist(),axis.tolist()],body=rings[::5].tolist(),stats=dict(nodes=len(p),inside=int(inside.sum()),strain=round(float(strain),2)))
 return assemble(d,solver=run)
