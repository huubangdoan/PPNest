import json,numpy as np,copy,time
from assembly10 import assemble,audit,avatar
from fixtures10 import make
for k in [False,True]:
 d=make(k);a=audit(d);print('audit',a,flush=True)
 for mode in ['explicit','blind']:
  dd=copy.deepcopy(d)
  if mode=='blind':
   del dd['pattern']['stitches']
   for p in dd['pattern']['panels'].values():
    del p['translation'],p['rotation']
  t=time.time();r=assemble(dd)
  print(k,mode,r['stats'],np.round(np.min(r['vertices'],0)),np.round(np.max(r['vertices'],0)),time.time()-t,flush=True)
  json.dump(r,open('/tmp/dress'+str(k)+mode+'.json','w'))
