"""A/B evaluation. Private results and V9 drafts stay outside the project."""
import json,sys
from pathlib import Path
import numpy as np
import torch
from PIL import Image
from product11 import analyze,predict
from predict11 import flat,metrics,forward,pack,params
from retrieval11 import candidates,reference
from model11 import dataset,views,root
from score10 import compare
from quality11 import inspect,generate
from assembly10 import workspace
torch.set_num_threads(1)
np.random.seed(1127);torch.manual_seed(1127)
def paths9(d):
 return [(p['id'],np.array(p['vertices'],float)) for p in d['pieces'] for _ in range(p['quantity'])]
def report(d):
 r=inspect(d)[1]
 return dict(panels=r['panels'],seams=r['seams'],groups=len(r['groups']),issues=r['issues'])
def check(gid,images,v9,group):
 prepared,h=analyze(images)
 d,alt=predict(prepared)
 rank,opts=candidates(prepared,h)
 blind=max(rank,key=lambda x:x['blind'])
 raw=reference(blind['id'])
 ref=opts[0]['draft'] if opts else None
 active=bool(ref and inspect(d)[1]['issues'] and not (h['multiple'] or h['unclear']))
 picked=ref if active else d
 record=dict(id=gid,cnn=h,v9kind=v9.get('kind'),v9panels=len(paths9(v9)) if v9.get('pieces') else 0,
             v11=report(d),blind=blind['id'],reference=opts[0]['id'] if opts else None,
             similarity=opts[0]['similarity'] if opts else None,used=active,hybrid=report(picked))
 if group:
  target=json.loads((dataset/group/gid/'pattern.json').read_text())
  def score(paths):return compare(flat(target),paths)[0]
  record.update(truth=len(flat(target)),score9=score(paths9(v9)) if v9.get('pieces') else None,
    score11=score(flat(d)),scoreBlind=score(flat(raw)),scoreHybrid=score(flat(picked)),
    seams11=metrics(target,d),seamsHybrid=metrics(target,picked))
 return record,d,opts
def test(gid):
 v9=legacy.get(gid,{})
 ims=[Image.open(dataset/group/gid/(v+'.png')) for v in views]
 row,d,opts=check(gid,ims[:1]+[None]*3 if single else ims,v9,group)
 return row
if __name__=='__main__':
 from multiprocessing import get_context
 group=sys.argv[1]
 single='--front' in sys.argv
 legacy=json.loads(Path(sys.argv[2]).read_text()) if len(sys.argv)>2 and sys.argv[2]!='--front' else {}
 ids=json.load(open(dataset/'splits.json'))[group]
 if group=='validation':
  valid={p.split('/')[-1] for k,v in json.loads((root/'official-subset.json').read_text()).items() if k!='test' for p in v}
  ids=[gid for gid in ids if gid in valid]
 with get_context('fork').Pool(4) as pool:
  rows=[]
  for i,r in enumerate(pool.imap(test,ids)):
   rows.append(r)
   if i%10==0:print(i,flush=True)
 (root/('pattern-ab-'+group+('-front' if single else '')+'.json')).write_text(json.dumps(rows,indent=1))
 print(len(rows),sum(r['used'] for r in rows))
 for k in ('score9','score11','scoreBlind','scoreHybrid'):
  print(k,np.mean([r[k] or 0 for r in rows]))
