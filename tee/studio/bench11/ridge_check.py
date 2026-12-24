import json,numpy as np
from scipy.spatial import cKDTree
def audit(r):
 p=np.array(r['vertices']);f=np.array(r['faces']);t=p[f]
 a,b,c=t.transpose(1,0,2)
 norm=np.cross(b-a,c-a);norm/=np.linalg.norm(norm,axis=1)[:,None]
 edges={}
 for i,(u,v,w) in enumerate(f):
  for e in [(u,v),(v,w),(w,u)]:edges.setdefault(tuple(sorted(e)),[]).append(i)
 def right(v):return (v[...,0]>90)&(v[...,1]<780)
 def ang(es):
  q=[norm[i]@norm[j] for e in es if right(p[list(e)].mean(0)) for i,j in [edges[e]] if len(edges[e])==2]
  return round(float(np.degrees(np.arccos(np.clip(min(q),-1,1)))),2)
 line={tuple(sorted(e)) for s in r['seams'] for e in zip(s,s[1:])}
 pairs=cKDTree(t.mean(1)).query_pairs(2*np.linalg.norm(t-t.mean(1)[:,None],axis=2).max(),output_type='ndarray')
 i,j=pairs.T
 i,j=pairs[((t[i].min(1)<=t[j].max(1))&(t[j].min(1)<=t[i].max(1))).all(1)&~(f[i,:,None]==f[j,None,:]).any((1,2))].T
 def cuts(i,j):
  x=t[i];v=np.roll(x,-1,axis=1)-x
  h=((a[j,None]-x)*norm[j,None]).sum(2)/((v*norm[j,None]).sum(2)+1e-25)
  y=x+v*h[:,:,None];q=t[j]
  inside=(np.cross((np.roll(q,-1,axis=1)-q)[:,None],y[:,:,None]-q[:,None])*norm[j,None,None]).sum(3)>0
  return (inside.all(2)&(h>0)&(h<1)).any(1)
 hit=cuts(i,j)|cuts(j,i)
 return dict(crossings=int(hit.sum()),right=int(right(t[i[hit]].mean(1)).sum()),seam_angle=ang(line),mesh_angle=ang([e for e in edges if len(edges[e])==2]))
# Independent check on browser meshes. Coordinates in mm. The right lower
# area is defined by the first triangle centroid of each intersecting pair.
if __name__=='__main__':
 from pathlib import Path
 result={}
 for sex in ('female','male'):
  old,new=[json.loads(Path(f'/tmp/hem-{phase}-{sex}.json').read_text()) for phase in ('before','after')]
  assert old['faces']==new['faces'] and old['seams']==new['seams']
  assert old['fit']['target']==new['fit']['target']
  before,after=audit(old),audit(new)
  assert before['crossings']>0 and after['crossings']==0
  assert new['review']['continuity']['unresolved']==0
  assert not new['fit']['sampleHits'] and not new['stats']['inside']
  result[sex]=dict(before=before,after=after,unchanged_indices=True,fit=new['fit'],stats=new['stats'],review=new['review'])
 Path('bench11/evidence/hem-check.json').write_text(json.dumps(result,indent=2))
