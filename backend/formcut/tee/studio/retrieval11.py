"""Retrieve whole patterns from training designs only. Never re-size a match."""
import json,csv
from functools import lru_cache
import numpy as np
from model11 import dataset,root,load,pack
from predict11 import forward

index_file=root/'retrieval.npz'

def build_index():
 official={p.split('/')[-1] for p in json.loads((root/'official-subset.json').read_text())['training']}
 groups=json.loads((dataset/'splits.json').read_text())
 ids=sorted(set(groups['train'])&official)
 assert not set(ids).intersection(groups['validation']+groups['test'])
 with (dataset/'manifest.csv').open() as f:
  labels={r['id']:r['category'] for r in csv.DictReader(f) if r['split']=='train'}
 masks=np.stack([load('train',gid) for gid in ids])
 features=np.stack([z for i in range(0,len(ids),32) for _,z in forward(masks[i:i+32])])
 np.savez_compressed(index_file,ids=ids,labels=[labels[g] for g in ids],
                     masks=np.packbits(masks>.5,axis=-1),features=features)

@lru_cache(maxsize=1)
def library():
 with np.load(index_file,allow_pickle=False) as z:
  return z['ids'],z['labels'],np.unpackbits(z['masks'],axis=-1).astype(bool),z['features']

def rank(mask,code,hints):
 ids,labels,bank,features=library()
 obs=mask>.5
 visible=np.flatnonzero(obs.any((1,2)))
 if not len(visible):return []
 ious=[];profiles=[]
 for i in visible:
  query=obs[i];pool=bank[:,i]
  common=(pool&query).sum((1,2))
  ious.append(common/(pool.sum((1,2))+query.sum()-common))
  profile=0
  for axis in (1,2):
   delta=np.abs(pool.sum(axis)-query.sum(axis-1)).sum(1)
   profile+=.5*(1-delta/(pool.sum((1,2))+query.sum()))
  profiles.append(profile)
 iou=np.mean(ious,0)
 blind=.7*iou+.3*np.mean(profiles,0)
 prior={q['category']:q['score'] for q in [hints,*hints.get('alternatives',[])]}
 # Class evidence can only break near ties. No label is required or filtered.
 soft=.75*blind+.22*(features@code[1])+.03*np.array([prior.get(k,0) for k in labels])
 return [dict(id=str(ids[i]),similarity=round(float(iou[i]),4),blind=round(float(blind[i]),4),
              score=round(float(soft[i]),4)) for i in np.argsort(-soft,kind='stable')]

def reference(gid):
 if gid not in library()[0]:raise ValueError('Unknown reference')
 return json.loads((dataset/'train'/gid/'pattern.json').read_text())

if __name__=='__main__':build_index()

def candidates(prepared,hints,limit=3):
 from quality11 import inspect
 mask=pack(prepared)
 ranking=rank(mask,forward(mask[None])[0],hints)
 options=[]
 for row in ranking[:12]:
  try:
   d=reference(row['id'])
   d['evidence']=dict(reference_id=row['id'],silhouette=row['similarity'])
   _,review=inspect(d)
  except (ValueError,KeyError):continue
  if review['issues']:continue
  options.append(dict(**row,draft=d))
  if len(options)>=limit:break
 return ranking,options
