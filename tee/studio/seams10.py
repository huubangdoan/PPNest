"""Pairwise seam classifier using local shape alone. No garment metadata or absolute placement."""
from pathlib import Path
import numpy as np,json
from functools import lru_cache
import torch
from torch import nn
root=Path(__file__).resolve().parent/'bench10'
def candidates(paths,exclude):
 keys=[];rows=[]
 for key,outline in paths.items():
  box=np.vstack(outline);wh=np.maximum(np.ptp(box,axis=0),1);center=box.min(0)+wh/2
  features=[]
  for v in outline:
   a,b=v[0],v[-1];delta=b-a
   L=max(np.linalg.norm(np.diff(v,axis=0),axis=1).sum(),.01)
   s=(v[len(v)//2]-(a+b)/2)/L if len(v)>2 else np.zeros(2)
   features.append([np.log(L),*(delta/L),*((a+b-2*center)/wh),np.linalg.norm(delta)/L,*s])
  for i,f in enumerate(features):
   if (key,i) in exclude:continue
   keys.append((key,i));rows.append([*f,*np.log(wh),len(outline)/10,*features[i-1][:4],*features[(i+1)%len(outline)][:4]])
 if len(rows)<2:return [],np.empty((0,61))
 x=np.array(rows,dtype='f');i,j=np.triu_indices(len(rows),1)
 ratio=abs(x[i,0]-x[j,0]);ok=ratio<.86;i,j=i[ok],j[ok]
 a=x[i];b=x[j]
 same=np.array([keys[u][0]==keys[v][0] for u,v in zip(i,j)])
 diff=np.abs(a-b)
 f=np.c_[a+b,diff,abs(a+b),same,np.log(diff[:,0]+.0001),np.log(diff[:,8]+.0001),np.log(diff[:,9]+.0001)]
 return [(keys[u],keys[v]) for u,v in zip(i,j)],f.astype('f')

def net():return nn.Sequential(nn.Linear(61,96),nn.ReLU(),nn.Linear(96,48),nn.ReLU(),nn.Linear(48,1))
@lru_cache
def params():
 data=torch.load(root/'seams.pt',map_location='cpu',weights_only=True)
 m=net();m.load_state_dict(data['weights']);return m.eval(),data['mean'],data['std'],data['threshold']
def match(keys,p,threshold):
 taken=set();accepted=[];uncertain=[]
 for idx in np.argsort(-p):
  if p[idx]<threshold*.55:break
  a,b=keys[idx]
  if a in taken or b in taken:continue
  if p[idx]<threshold:uncertain.append([a,b]);continue
  accepted.append((a,b,True));taken.update([a,b])
 return accepted,uncertain

@torch.no_grad()
def suggest(paths,exclude):
 keys,x=candidates(paths,exclude);model,mu,std,t=params()
 if not keys:return [],[]
 p=model(((torch.from_numpy(x)-mu)/std).clamp(-6,6)).flatten().sigmoid().numpy()
 return match(keys,p,t)

if __name__=='__main__':
 from assembly10 import read,parse
 torch.set_num_threads(3);torch.manual_seed(492);rng=np.random.default_rng(492)
 source=root.parent/'gcd/split9'
 splits=json.loads((source/'splits.json').read_text())
 def data(group):
  for gid in splits[group]:
   d=json.loads((source/group/gid/'pattern.json').read_text())
   paths,_=read(d);keys,x=candidates(paths,set())
   truth={frozenset((a,b)) for a,b,_ in parse(d,paths)[0]}
   yield keys,x,truth
 samples=[]
 for keys,x,truth in data('train'):
  y=np.array([frozenset(k) in truth for k in keys],dtype='f')
  keep=(y>0)|(rng.random(len(y))<min(1.,(len(truth)*12+20)/max(len(y),1)))
  samples.append(np.c_[x[keep],y[keep]])
 t=torch.from_numpy(np.vstack(samples)).float()
 print(t.shape,flush=True)
 x=t[:,:-1];mu=x.mean(0);std=x.std(0).clamp(min=.01);x=((x-mu)/std).clamp(-6,6)
 model=net();opt=torch.optim.AdamW(model.parameters(),lr=.003)
 for epoch in range(20):
  for ix in torch.randperm(len(x)).split(1024):
   opt.zero_grad();loss=nn.functional.binary_cross_entropy_with_logits(model(x[ix]).flatten(),t[ix,-1],pos_weight=torch.tensor(3.))
   loss.backward();opt.step()
  if epoch%5==4:print(epoch,loss.item(),flush=True)
 validation=[]
 with torch.no_grad():
  for keys,features,truth in data('validation'):
   scores=model(((torch.from_numpy(features).float()-mu)/std).clamp(-6,6)).flatten().sigmoid().numpy()
   validation.append((keys,scores,truth))
 trials=[]
 for threshold in np.arange(.4,1,.05):
  tp=pred=actual=0
  for keys,p,truth in validation:
   guess={frozenset((a,b)) for a,b,_ in match(keys,p,threshold)[0]}
   tp+=len(guess&truth);pred+=len(guess);actual+=len(truth)
  trials.append((2*tp/(actual+pred),float(threshold),tp,pred,actual))
 print(max(trials))
 torch.save(dict(weights=model.state_dict(),mean=mu,std=std,threshold=max(trials)[1]),root/'seams.pt')
