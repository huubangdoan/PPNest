from assembly10 import *
from size10 import profiles
from fixtures10 import make
rows=[]
for split in [False,True]:
 for name,target in profiles.items():
  d=make(split);d['profile']=target
  r=assemble(d);stats=r['stats'];info=r['fit']
  print(split,name,stats,info,flush=True)
  rows.append(dict(split=split,profile=name,stats=stats,fit=info))
  Path('/tmp/fit'+str(split)+name+'.json').write_text(json.dumps(r))
Path('bench10/profiles.json').write_text(json.dumps(rows,indent=2))
