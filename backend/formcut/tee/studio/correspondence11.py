"""Cross-check image-predicted stitches against edge layouts. Never modify an import."""
from functools import lru_cache
from collections import Counter
import json
import numpy as np
from model11 import shape,link
from score10 import edges,dataset

@lru_cache(maxsize=1)
def support():
 # The same numbered edge changes meaning when the panel outline changes.
 counts=Counter();totals=Counter()
 for gid in json.loads((dataset/'splits.json').read_text())['train']:
  pat=json.loads((dataset/'train'/gid/'pattern.json').read_text())['pattern']
  layouts={k:shape(k,p) for k,p in pat['panels'].items()}
  for row in pat['stitches']:
   a,b,flip=link(row)
   u,v=(layouts[a[0]],a[1]),(layouts[b[0]],b[1])
   counts[u,v,flip]+=1;totals[u]+=1;totals[v]+=1
 return counts,totals

def choose(panels,layouts,candidates):
 counts,totals=support()
 paths={k:edges(p,10) for k,p in panels.items()}
 lengths={(k,i):np.linalg.norm(np.diff(e,axis=0),axis=1).sum() for k,outline in paths.items() for i,e in enumerate(outline)}
 # Keep every previously compatible prediction. Reassign a failed pair
 # only when the model also proposed a compatible edge at the same cutoff.
 def valid(a,b):
  la,lb=lengths[a],lengths[b]
  return a[0]==b[0] or max(la,lb)<=2.25*max(min(la,lb),1) or abs(la-lb)<=45
 def available(e):
  if e not in lengths:return False
  k,i=e
  edge=panels[k]['edges'][i]
  return not (edge.get('open') or edge.get('opening'))
 original=[];used=set();options=[]
 for score,(a,b,flip) in candidates:
  if not available(a) or not available(b):continue
  if a not in used and b not in used:
   original.append((score,(a,b,flip)));used.update((a,b))
  if not valid(a,b):continue
  u,v=(layouts[a[0]],a[1]),(layouts[b[0]],b[1])
  joint=counts[u,v,flip]
  if not joint:continue
  agreement=joint/np.sqrt(totals[u]*totals[v])
  balance=min(lengths[a],lengths[b])/max(lengths[a],lengths[b],1e-6)
  options.append((score*agreement*balance,score,a,b,flip))
 result=[];changes=[]
 for score,(a,b,flip) in original:
  if not valid(a,b):
   choices=[x for x in options if {x[2][0],x[3][0]}=={a[0],b[0]} and {a,b}.intersection(x[2:4]) and not (set(x[2:4]) & (used-{a,b}))]
   if choices:
    _,p,u,v,f=max(choices)
    changes.append(dict(previous=[a,b],replacement=[u,v]))
    used.difference_update((a,b));used.update((u,v))
    result.append((p,(u,v,f)));continue
  result.append((score,(a,b,flip)))
 return result,changes
