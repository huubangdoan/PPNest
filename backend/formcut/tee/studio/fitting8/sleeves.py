"""Small silhouette CNN. Synthetic flat-lay augmentation, coarse length and outline classes."""
import json
from pathlib import Path
from functools import lru_cache
import torch
import numpy as np
from PIL import Image,ImageDraw
from torch import nn
torch.set_num_threads(4)
root=Path(__file__).parent
names=['Sleeveless','Short straight','Short puff','Short flared','Long straight','Long bishop','Long flared']
def model():
 return nn.Sequential(nn.Conv2d(1,12,5,2,2),nn.ReLU(),nn.MaxPool2d(2),nn.Conv2d(12,24,3,padding=1),nn.ReLU(),nn.MaxPool2d(2),nn.Conv2d(24,32,3,padding=1),nn.ReLU(),nn.Flatten(),nn.Linear(32*8*8,80),nn.ReLU(),nn.Dropout(.18),nn.Linear(80,7))
def resize(m):
 im=Image.fromarray(m.astype('uint8')*255)
 im.thumbnail((60,60),Image.Resampling.BILINEAR)
 dst=Image.new('L',(64,64))
 dst.paste(im,((64-im.width)//2,(64-im.height)//2))
 return np.asarray(dst)
def sample(r,label):
 u=r.uniform
 im=Image.new('L',(360,180));d=ImageDraw.Draw(im)
 w=u(.255,.455);neck=u(.066,.17);waist=w*u(.68,1.07);hem=w*u(.88,1.18)
 shoulder=w*u(.79,1.04);top=u(.04,.17);pit=u(.265,.39)
 def draw(pts,s):
  d.polygon([(180+140*s*x,10+140*y) for x,y in pts],255)
 for s in [-1,1]:
  draw([(0,0),(neck,0),(shoulder,top),(w,pit),(waist,.7),(hem,1),(0,1)],s)
 if label:
  long=label>3;style=(label-1)%3
  length=u(.68,1.08) if long else u(.26,.49)
  tilt=u(.13,.85) if long else u(.22,1.18)
  width=u(.145,.255)
  end=width*(u(.48,.98) if style==0 else u(.37,.64) if style==1 else u(1.32,1.95))
  for s in [-1,1]:
   a=tilt+u(-.045,.045);c=np.cos(a);b=np.sin(a)
   curve=[]
   for t in np.linspace(0,1,26):
    diameter=width+(end-width)*t
    if style==1:diameter+=width*.68*np.sin(np.pi*min(1,t/.94)**2.6)**.52
    x=shoulder-.045+length*t*b;y=top+width*.29+length*t*c
    curve.append([(x+k*c*diameter/2,y-k*b*diameter/2) for k in [-1,1]])
   draw([(shoulder-.09,top+.04)]+[v[1] for v in curve]+[v[0] for v in curve[::-1]]+[(w-.035,pit)],s)
 return resize(np.asarray(im.crop(im.getbbox()))>0)
@lru_cache
def trained():
 m=model();m.load_state_dict(torch.load(root/'sleeves.pt',map_location='cpu',weights_only=True));return m.eval()
@torch.no_grad()
def predict(items):
 views=[r for r in items if r['features']['aspect']>=.79*max(x['features']['aspect'] for x in items)][:4]
 if not views:return None
 x=[]
 for r in views:
  a=np.array([list(row) for row in r['mask']],dtype=np.uint8)
  w=round(120*np.clip(r['features']['aspect'],.1,2.5))
  x.append(resize(np.asarray(Image.fromarray(a).resize((w,120),Image.Resampling.NEAREST))))
 t=torch.tensor(np.stack(x),dtype=torch.float32)[:,None]/255
 logits=trained()(t)
 scores=(logits/2).softmax(1).mean(0)
 return dict(scores=scores.tolist(),classes=names,views=len(views))
if __name__=='__main__':
 torch.manual_seed(87);r=np.random.default_rng(871)
 y=torch.arange(10500)%7
 x=torch.tensor(np.stack([sample(r,int(k)) for k in y]),dtype=torch.float32)[:,None]/255
 m=model();opt=torch.optim.AdamW(m.parameters(),lr=.002)
 for epoch in range(14):
  m.train()
  for i in torch.randperm(9450).split(96):
   opt.zero_grad();loss=nn.functional.cross_entropy(m(x[i]),y[i]);loss.backward();opt.step()
  print(epoch,float(loss.detach()),flush=True)
 m.eval()
 with torch.no_grad():
  a=m(x[9450:]).argmax(1)
  report={'train':9450,'synthetic_test':1050,'names':names,'confusion':torch.bincount(7*y[9450:]+a,minlength=49).reshape(7,7).tolist(),'accuracy':float((a==y[9450:]).float().mean())}
 print(report);(root/'metrics.json').write_text(json.dumps(report,indent=2));torch.save(m.state_dict(),root/'sleeves.pt')

def estimate(items):
 """Reconcile silhouette classifier with sleeve separation, taper and cuff evidence."""
 prediction=predict(items)
 if not prediction:return None
 rows=sorted(items,key=lambda r:r['features']['aspect'],reverse=True)[:prediction['views']]
 scores=np.array(prediction['scores'])
 f={k:np.mean([r['features'][k] for r in rows]) for k in rows[0]['features']}
 a=f['aspect'];reach=f['reach']
 if a<.49:return None
 windows=[r['mask'][42:] for r in rows]
 import re
 gaps=np.mean([sum(len(re.findall('1{3,}',line))>=2 for line in mask) for mask in windows])
 short=reach<.67 and f['mid']<.86*a
 long=reach>.72 and (gaps>=6 or f['split']>.42 or f['low']<.72*a and a>.78)
 style='plain'
 if long or (not short and scores[4:].sum()>.72):
  label='Long';ratio=np.clip(reach-.115,.71,1.08)
  # A broad lower sleeve that narrows abruptly to a separate cuff.
  if (gaps>=6 and f['low']<.75*a and f['top']<.32*a) or (scores[5]>.62 and f['split']<.75):style='bishop'
  elif scores[6]>.58:style='flare'
 elif short or scores[1:4].sum()>.7:
  label='Short';ratio=np.clip(np.hypot(reach-.13,(a-f['mid'])*.5),.24,.5)
  if scores[2]>.72:style='puff'
  elif scores[3]>.72:style='flare'
 elif scores[0]>.44 or any(r.get('sleeveless') for r in rows):
  label='Sleeveless';style='none';ratio=0.
 else:return None
 kind='tee' if style=='plain' and (short or f['top']>.29*a) else 'blouse'
 lengths=[scores[0],scores[1:4].sum(),scores[4:].sum()]
 return dict(label=label,shape=style,ratio=float(ratio),kind=kind,views=len(rows),lengthScore=float(lengths[['Sleeveless','Short','Long'].index(label)]),cnn=names[int(scores.argmax())])
