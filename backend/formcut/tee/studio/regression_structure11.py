"""Whole-layout prediction on the reused 92 test designs, including the 3D checks."""
from product11 import analyze,predict
from recognition11 import views
from predict11 import metrics,flat
from score10 import compare,dataset
from quality11 import generate,inspect
from pathlib import Path
from PIL import Image
import json,csv,torch,numpy as np
import sys
FULL='front' not in sys.argv
def check(row):
 torch.set_num_threads(1)
 folder=dataset/row['folder'];ref=json.loads((folder/'pattern.json').read_text())
 prepared,hints=analyze([Image.open(folder/(v+'.png')) if FULL or v=='front' else None for v in views])
 d,_=predict(prepared,hints)
 out=dict(category=row['category'],predicted=hints['category'],seams=metrics(ref,d),overlap=compare(flat(ref),flat(d))[0],issues=inspect(d)[1]['issues'],sewing=d['evidence'].get('sewing'),preview=False)
 try:
  fit=generate(d);out['preview']='vertices' in fit
  out['joins']=fit['review'].get('continuity');out['mesh_groups']=fit['review'].get('mesh_groups')
  out['fit_issues']=fit['review']['issues']+fit['review'].get('warnings',[]);out['outline']=bool(d['evidence'].get('outline'));out['fit_pass']=bool(out['preview'] and fit['fit']['pass'])
 except ValueError as exc:out['error']=str(exc)
 return row['id'],out
if __name__=='__main__':
 from multiprocessing import get_context
 rows=[r for r in csv.DictReader(open(dataset/'manifest.csv')) if r['split']=='test']
 with get_context('fork').Pool(7) as pool:checks=dict(pool.imap_unordered(check,rows))
 Path('bench11/structure-checks'+('' if FULL else '-front')+'.json').write_text(json.dumps(checks,indent=1,sort_keys=True))
 v=list(checks.values());s=np.sum([r['seams'] for r in v],0)
 print('category',sum(r['category']==r['predicted'] for r in v),'overlap',round(np.mean([r['overlap'] for r in v]),2),'seamF1',round(2*s[0]/(s[1]+s[2]),4),'blocked',sum(bool(r['issues']) for r in v),'preview',sum(r['preview'] for r in v),'fit pass',sum(r.get('fit_pass',False) for r in v),'from outline',sum(r.get('outline',False) for r in v),'errors',sum('error' in r for r in v),'sewable',sum(bool(r['sewing']) for r in v),'fully joined in 3D',sum(bool(r.get('joins')) and r['joins']['unresolved']==0 and r['mesh_groups']==1 for r in v),'n',len(v))
 fails={}
 for r in v:
  for x in r.get('fit_issues') or []:fails[x]=fails.get(x,0)+1
 print(fails)
