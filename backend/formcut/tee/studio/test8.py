import v8,json,time,numpy as np
def blouse(s):
 return dict(kind='blouse',dims=[630,980,620,142,192,36],options=dict(fit='fitted',sleeve=s,collar='stand',closure='buttons',cuff='buttoned' if s!='none' else 'none',bow=True,neckTrim=False,wristTrim=False,bowTrim=False,fullness=1.8,neckRatio=1.5,wristRatio=2,bowRatio=1.6))
if __name__=='__main__':
 for label,d in [('green',dict(kind='tee',dims=[700,392,614,169])),('short',dict(kind='tee',dims=[700,392,215,169])),('bishop',blouse('bishop')),('pink',blouse('none'))]:
  t=time.time();d['pieces']=v8.draft(d);print(label,[(p['id'],len(p['vertices'])) for p in d['pieces']],flush=True)
  out=v8.sewn(json.dumps(d).encode());p=np.array(out['vertices']);print(out['stats'],p.min(0),p.max(0),time.time()-t,flush=True)
  assert np.isfinite(p).all() and not out['stats']['inside']
  assert max(max(face) for face in out['faces'])<len(p)
  if label=='green':
   assert {'Sleeve','Stand','Cuff'}<=set(out['panels'])
   long_width=np.ptp(p[:,0])
  if label=='short':
   assert 'Cuff' not in out['panels'] and np.ptp(p[:,0])<long_width-100
  json.dump(out,open('/tmp/8'+label+'.json','w'))
