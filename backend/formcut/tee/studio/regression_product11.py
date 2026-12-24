"""Frozen public regression only. No user uploads or weight updates."""
from product11 import analyze,predict
from recognition11 import recognize,views
from predict11 import metrics,flat,pack
from score10 import compare,dataset
from quality11 import generate,inspect,supplement
from pathlib import Path
from PIL import Image
import json,csv,torch
import numpy as np
torch.set_num_threads(2)
root=Path('bench11')
dest=root/'product-checks.json'
def check(row):
 gid=row['id']
 folder=dataset/row['folder']
 images=[Image.open(folder/(v+'.png')) for v in views]
 recognition={}
 for tag,input in [('front',[images[0],None,None,None]),('four',images)]:
  before=recognize(input)
  clean,after=analyze(input)
  recognition[tag]=[before['category'],after['category'],after['review']]
 d,alt=predict(clean)
 old=json.loads((root/'patterns'/f'{gid}.json').read_text())
 ref=json.loads((folder/'pattern.json').read_text())
 same=np.array_equal(pack(images),pack(clean))
 r=inspect(d)[1]
 out=dict(category=row['category'],recognition=recognition,sameInput=same,before=metrics(ref,old),after=metrics(ref,d),alternative=metrics(ref,alt or d),pieces=len(d['pattern']['panels']),blocked=bool(r['issues']),proposed=bool(alt))
 out['overlap']=compare(flat(ref),flat(d))[0]
 try:
  fit=generate(d);out['simulated']='stats' in fit;out['preview']='vertices' in fit
  if not out['preview'] and (alt or len(r['groups'])>1 and not r['length'] and not r['direction']):
   try:out['extra']='vertices' in generate(alt or supplement(d))
   except ValueError:out['extra']=False
 except ValueError as exc:out['error']=str(exc)
 return gid,out

if __name__=='__main__':
 from multiprocessing import get_context
 rows=[r for r in csv.DictReader(open(dataset/'manifest.csv')) if r['split']=='test']
 assert len(rows)==92
 with get_context('fork').Pool(3) as pool:
  checks={}
  for i,(k,r) in enumerate(pool.imap(check,rows)):
   checks[k]=r
   if i%10==0:print(i,flush=True)
 dest.write_text(json.dumps(checks,indent=1))
