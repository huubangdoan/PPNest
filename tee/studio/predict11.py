from model11 import *
from score10 import compare
from scipy.special import expit
from collections import defaultdict
torch.set_num_threads(2)
@lru_cache
def params():
 ck=torch.load(root/'model.pt',map_location='cpu',weights_only=False)
 names,schemas,pairs=ck['groups']
 net11=net(len(names)*3+len(schemas)+len(pairs));net11.load_state_dict(ck['model']);net11.eval()
 return ck,net11

@torch.no_grad()
def forward(batch):
 ck,model=params()
 z=model[:-2](torch.tensor(batch));out=model[-1](z).numpy()
 z=nn.functional.normalize(z).numpy()
 return list(zip(out,z))

def decode(code,pmin,smin,*,correspondence=False):
 ck,_=params()
 names,schemas,pairs=ck['groups'];n=len(names)
 logits,z=code
 prob=expit(logits[:-2*n]);sizes=np.exp(logits[-2*n:].reshape(n,2).clip(-2.6,2.6)*ck['sd']+ck['mu'])
 choices=defaultdict(list)
 for a,pr in zip(schemas,prob[n:]):choices[a[0]].append((float(pr),a))
 layouts={};panels={};confidence={};stitches=[];scores=[]
 for ix,k in enumerate(names):
  if prob[ix]<pmin and ix!=prob[:n].argmax():continue
  pr,a=max(choices[k])
  layouts[k]=a
  X,mean,W,lo,hi=ck['heads'][a]
  geom=np.clip(mean+np.exp(4*(X@z-1))@W,lo,hi)
  ctrl=geom[6:].reshape(-1,3,2)*sizes[ix]
  v=ctrl[:,0];E=[]
  for i,(_,b,c) in enumerate(ctrl):
   j=(i+1)%len(v);delta=complex(*(v[j]-v[i]));e=dict(endpoints=[i,j])
   if a[1][i]!='line' and abs(delta)>1e-6:
    rel=[complex(*(pt-v[i]))/delta for pt in (b,c)]
    e['curvature']=dict(type='cubic',params=[[u.real,u.imag] for u in rel])
   E.append(e)
  panels[k]=dict(vertices=v.tolist(),edges=E,translation=geom[:3].tolist(),rotation=geom[3:6].tolist())
  confidence[k]=[round(float(prob[ix]),4),round(pr,4)]
 used=set();changes=[]
 candidates=sorted(zip(prob[n+len(schemas):],pairs),reverse=True)
 if correspondence:
  from correspondence11 import choose
  candidates,changes=choose(panels,layouts,[(s,p) for s,p in candidates if s>=smin])
 for score,(a,b,flip) in candidates:
  if score<smin:break
  if any(k not in panels or i>=len(panels[k]['edges']) or (k,i) in used for k,i in [a,b]):continue
  used.update((a,b));stitches.append([dict(panel=k,edge=i) for k,i in [a,b]]+(['right_wrong'] if flip else []))
  scores.append(round(float(score),5))
 return dict(pattern=dict(panels=panels,stitches=stitches),properties=dict(units_in_meter=100,curvature_coords='relative',normalized_edge_loops=True,normalize_panel_translation=False),evidence=dict(panel_and_schema=confidence,seams=scores,**(dict(reassigned_edges=changes) if changes else {})))
def flat(d):
 return [(k,np.vstack([a[:-1] for a in edges(p,1000/d['properties']['units_in_meter'])])) for k,p in d['pattern']['panels'].items()]
def metrics(ref,pred):
 def f(d):return set(link(s) for s in d['pattern']['stitches'])
 A,B=f(ref),f(pred)
 return [len(A&B),len(B),len(A)]
def validate():
 ids=json.loads((dataset/'splits.json').read_text())['validation']
 codes=forward(np.stack([load('validation',i) for i in ids]))
 refs=[json.loads((dataset/'validation'/i/'pattern.json').read_text()) for i in ids]
 train=set(params()[0]['ids'])
 assert not train.intersection(ids)
 candidates=[]
 for p in [.25,.4,.55]:
  for s in [.10,.23,.4,.52]:
   counts=np.zeros(6)
   for r,c in zip(refs,codes):
    d=decode(c,p,s)
    a,b=[set(i['pattern']['panels']) for i in (r,d)]
    counts+=[len(a&b),len(a),len(b),*metrics(r,d)]
   a,b,c,x,y,z=counts
   candidates.append((2*a/(b+c)+2*x/(y+z),p,s))
   print(p,s,round(2*a/(b+c),4),round(2*x/(y+z),4),flush=True)
 _,p,s=max(candidates)
 (root/'thresholds.json').write_text(json.dumps([p,s]))
if __name__=='__main__':validate()
