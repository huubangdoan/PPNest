import v9,json
from fit9.compare import *
for kind,dims in [('trousers',[1040,800,1020,300,400,40]),('shorts',[470,800,1020,290,560,40]),('skirt',[660,740,990,210,1450,35])]:
 d=dict(kind=kind,dims=dims,options={})
 d['pieces']=v9.draft(d)
 out=v9.sewn(json.dumps(d).encode())
 print(kind,out['stats'],flush=True)
 assert np.isfinite(out['vertices']).all()
for key,path in FILES.items():
 report=json.loads((ROOT/(key+'.json')).read_text())
 refs=targets([(Path(path).read_bytes(),'Multiple views')])
 for k in ['before','after']:
  r=report[k]
  d=r['config'];d['pieces']=v9.draft(d)
  sim=v9.sewn(json.dumps(d).encode())
  val,_=score(sim,refs)
  print(key,k,val,flush=True)
  assert val==r['score']
  (ROOT/(key+'-'+k+'.json')).write_text(json.dumps(d,indent=1))
