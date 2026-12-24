"""Garment category and parts from the outline alone. Pixels inside the shape are never read."""
import csv,sys,torch,numpy as np
from copy import deepcopy
from torch import nn
from PIL import Image
from predict11 import encode,dataset,root,views
from recognition11 import network

def small(masks):
 """Outline masks from the pattern encoder, padded to the 40 x 40 classifier input."""
 x=torch.as_tensor(np.asarray(masks),dtype=torch.float32)
 return nn.functional.interpolate(nn.functional.pad(x,(0,0,12,12)),(40,40),mode='area')

def data():
 rows=list(csv.DictReader(open(dataset/'manifest.csv')));parts=list(rows[0])[4:]
 classes=sorted({r['category'] for r in rows if r['split']=='train'})
 x=np.stack([[encode(Image.open(dataset/r['folder']/(v+'.png'))) for v in views] for r in rows])
 return rows,parts,classes,x,torch.tensor([classes.index(r['category']) for r in rows]),torch.tensor([[float(r[p]) for p in parts] for r in rows])

def train(seed,epochs=40):
 torch.set_num_threads(3);torch.manual_seed(seed)
 rows,parts,classes,x,y,z=data();x=small(x);k=len(classes)
 at={s:[i for i,r in enumerate(rows) if r['split']==s] for s in ('train','validation')}
 net=network(k+len(parts));opt=torch.optim.AdamW(net.parameters(),lr=.002,weight_decay=.03)
 sched=torch.optim.lr_scheduler.CosineAnnealingLR(opt,epochs);best=1e9
 def loss(o,i):return nn.functional.cross_entropy(o[:,:k],y[i])+2*nn.functional.binary_cross_entropy_with_logits(o[:,k:],z[i])
 for epoch in range(epochs):
  net.train()
  for ids in torch.tensor(at['train'])[torch.randperm(len(at['train']))].split(48):
   a=x[ids].clone();keep=torch.rand(len(ids),3)>.35;keep[::2]=False
   a[:,1:]*=keep[:,:,None,None]
   # Small stretches and shifts stand in for different ways of laying a garment out.
   s=1+.12*(torch.rand(len(ids),2)-.5);t=.08*(torch.rand(len(ids),2)-.5)
   grid=nn.functional.affine_grid(torch.stack([torch.stack([s[:,0],torch.zeros(len(ids)),t[:,0]],1),torch.stack([torch.zeros(len(ids)),s[:,1],t[:,1]],1)],1),a.shape,align_corners=False)
   a=nn.functional.grid_sample(a,grid,align_corners=False)
   opt.zero_grad();l=loss(net(a),ids);l.backward();opt.step()
  sched.step();net.eval()
  with torch.no_grad():
   f=x[at['validation']].clone();f[:,1:]=0
   score=float(loss(net(f),at['validation'])+loss(net(x[at['validation']]),at['validation']))
  if score<best:best=score;state=deepcopy(net.state_dict());chosen=epoch+1
 return dict(model=state,seed=seed,epoch=chosen,score=best,classes=classes,parts=parts,train=[rows[i]['id'] for i in at['train']])

if __name__=='__main__':
 seed=int(sys.argv[1]);ck=train(seed);torch.save(ck,sys.argv[2]);print(seed,ck['epoch'],round(ck['score'],3),flush=True)
