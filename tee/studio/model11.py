"""Image to sewing graph. Output vocabulary induced exclusively from training annotations."""
from pathlib import Path
import json, numpy as np, torch
from torch import nn
from PIL import Image,ImageOps
from score10 import edges,dataset
from functools import lru_cache
root=Path('bench11')
views=['front','back','left','right']
def encode(im):
 a=np.array(ImageOps.exif_transpose(im).convert('L'))
 bg=np.median(np.r_[a[0],a[-1],a[:,0],a[:,-1]])
 mask=np.abs(a.astype(float)-bg)>65
 y,x=np.where(mask)
 if len(x)<40:raise ValueError('Use one garment on a plain contrasting background')
 m=Image.fromarray(mask[y.min():y.max()+1,x.min():x.max()+1].astype('uint8')*255)
 w=round(56*m.width/m.height)
 h=max(1,round(56*min(1,80/max(w,1))));w=max(1,min(80,w))
 frame=Image.new('L',(80,56));frame.paste(m.resize((w,h),Image.Resampling.BOX),((80-w)//2,(56-h)//2))
 return np.asarray(frame,dtype='f')/255
def pack(ims):
 return np.stack([encode(im) if im else np.zeros((56,80),'f') for im in ims])
def load(group,gid):
 return pack([Image.open(dataset/group/gid/(v+'.png')) for v in views])
def net(n):
 layers=[];c=4
 for w in [16,32,48]:
  layers.extend([nn.Conv2d(c,w,3,padding=1,bias=False),nn.BatchNorm2d(w),nn.SiLU(),nn.MaxPool2d(2)]);c=w
 return nn.Sequential(*layers,nn.Flatten(),nn.Linear(48*7*10,256),nn.BatchNorm1d(256),nn.SiLU(),nn.Dropout(.18),nn.Linear(256,n))
def link(row):
 return (*sorted((x['panel'],x['edge']) for x in row[:2]),len(row)>2)
def shape(name,p):
 return name,tuple(e.get('curvature',{}).get('type','line') for e in p['edges'])
def features(p):
 # Uniform cubic representation of straight, circular, quadratic and cubic boundaries.
 curves=edges(p,1)
 cloud=np.vstack(curves)
 size=np.ptp(cloud,axis=0)
 coords=[]
 for a in curves:
  t=np.linspace(0,1,len(a))[:,None]
  u=1-t
  if len(a)==2:b,c=(a[0]*2+a[1])/3,(a[0]+2*a[1])/3
  else:
   b,c=np.linalg.lstsq(np.hstack([3*t*u*u,3*t*t*u]),a-a[0]*u**3-a[-1]*t**3,rcond=None)[0]
  coords.extend([a[0],b,c])
 return np.log(size),np.r_[p['translation'],p['rotation'],(np.array(coords)/size).ravel()]
def train():
 torch.set_num_threads(4);torch.manual_seed(811)
 ids=json.loads((dataset/'splits.json').read_text())
 assert not set(ids['train'])&set(ids['test']+ids['validation']) and not set(ids['validation'])&set(ids['test'])
 docs=[json.loads((dataset/'train'/i/'pattern.json').read_text())['pattern'] for i in ids['train']]
 groups=[sorted(set(k for d in docs for k in d['panels'])),sorted(set(shape(k,p) for d in docs for k,p in d['panels'].items())),sorted(set(link(s) for d in docs for s in d['stitches']))]
 print(list(map(len,groups)),flush=True)
 labels=sum(groups,[]);idx={v:i for i,v in enumerate(labels)}
 n=len(labels);m=len(groups[0])
 y=np.zeros((len(docs),n),'f');sizes=np.zeros((len(docs),m,2),'f');geo={}
 for i,d in enumerate(docs):
  for k,p in d['panels'].items():
   a=shape(k,p);y[i,[idx[k],idx[a]]]=1
   sizes[i,idx[k]],g=features(p);geo.setdefault(a,[]).append((i,g))
  for s in d['stitches']:y[i,idx[link(s)]]=1
 mu=sizes.sum(0)/y[:,:m].sum(0)[:,None]
 sd=np.sqrt((((sizes-mu)*y[:,:m,None])**2).sum(0)/y[:,:m].sum(0)[:,None]).clip(.1)
 X=torch.tensor(np.stack([load('train',i) for i in ids['train']]))
 Y=torch.tensor(y);S=torch.tensor((sizes-mu)/sd)
 print('loaded',X.shape,np.isfinite(S.numpy()).all(),flush=True)
 model=net(n+2*m);opt=torch.optim.AdamW(model.parameters(),lr=.002)
 schedule=torch.optim.lr_scheduler.CosineAnnealingLR(opt,48)
 for epoch in range(48):
  model.train()
  for ix in torch.randperm(len(X)).split(48):
   x=X[ix].clone()
   x[torch.rand(len(x))<.14,1:]=0
   x[:,1:]*=(torch.rand(len(x),3,1,1)>.09)
   z=model(x);pred=z[:,n:].reshape(-1,m,2)
   bce=nn.functional.binary_cross_entropy_with_logits(z[:,:n],Y[ix],reduction='none')
   loss=bce[:,:m].sum(1).mean()+bce[:,m:].sum(1).mean()*.36+((pred-S[ix]).abs()*Y[ix,:m,None]).sum((1,2)).mean()*.83
   opt.zero_grad();loss.backward();opt.step()
  schedule.step()
  if epoch%8==7:print(epoch+1,loss.item(),flush=True)
 model.eval()
 with torch.no_grad():
  emb=torch.cat([model[:-2](x) for x in X.split(64)])
  emb=nn.functional.normalize(emb).numpy()
 # Fit local kernel regression heads for each boundary schema in learned image space.
 heads={}
 for a,rows in geo.items():
  indices,g=zip(*rows);z=emb[list(indices)];g=np.stack(g)
  mean=g.mean(0);K=np.exp(4*(z@z.T-1))
  weights=np.linalg.solve(K+.35*np.eye(len(g)),g-mean)
  heads[a]=(z,mean,weights,g.min(0),g.max(0))
 torch.save(dict(model=model.state_dict(),groups=groups,heads=heads,mu=mu,sd=sd,ids=ids['train']),root/'model.pt')
if __name__=='__main__':train()
