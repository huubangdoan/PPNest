"""Independent image hints. No pattern geometry or labels are inputs."""
from pathlib import Path
from functools import lru_cache
from PIL import Image,ImageOps
import torch,numpy as np
from torch import nn
root=Path(__file__).parent/'bench11'
views=('front','back','left','right')

def rgb(im):
 im=ImageOps.exif_transpose(im).convert('RGBA')
 im.thumbnail((480,480))
 canvas=Image.new('RGB',im.size,'white');canvas.paste(im,mask=im.getchannel('A'))
 # The training renders are monochrome lighting, never colour-coded panel maps.
 a=np.asarray(canvas.convert('L'),dtype='f')
 bg=np.median(np.r_[a[0],a[-1],a[:,0],a[:,-1]])
 diff=np.abs(a-bg)
 y,x=np.where(diff>30)
 if len(x)<max(40,.008*a.size):raise ValueError('Không thấy rõ trang phục. Hãy dùng nền trơn tương phản.')
 crop=diff[y.min():y.max()+1,x.min():x.max()+1]
 crop=np.clip(crop/max(35,np.percentile(crop,95)),0,1)
 h,w=crop.shape;scale=38/max(h,w)
 thumb=Image.fromarray(crop.astype('f')).resize((max(1,round(w*scale)),max(1,round(h*scale))),Image.Resampling.BILINEAR)
 out=Image.new('F',(40,40));out.paste(thumb,((40-thumb.width)//2,(40-thumb.height)//2))
 return np.asarray(out)

def network(n):
 return nn.Sequential(nn.Conv2d(4,16,5,2,2),nn.BatchNorm2d(16),nn.ReLU(),
  nn.Conv2d(16,32,3,1,1),nn.BatchNorm2d(32),nn.ReLU(),nn.MaxPool2d(2),
  nn.Conv2d(32,48,3,1,1),nn.BatchNorm2d(48),nn.ReLU(),nn.MaxPool2d(2),
  nn.Flatten(),nn.Linear(1200,96),nn.ReLU(),nn.Dropout(.25),nn.Linear(96,n))

@lru_cache(maxsize=1)
def load():
 ck=torch.load(root/'recognition.pt',map_location='cpu',weights_only=True)
 net=network(len(ck['classes'])+len(ck['parts']))
 net.load_state_dict(ck['model'])
 return net.eval(),ck

@torch.inference_mode()
def recognize(images,*,product=False):
 net,c=load()
 x=np.stack([rgb(im) if im else np.zeros((40,40),'f') for im in images])
 out=net(torch.tensor(x)[None])[0];k=len(c['classes'])
 logits=out[:k]
 if product:
  from product11 import evidence,association
  parts6=evidence(images)
  if parts6 is not None:
   logits=logits+torch.as_tensor(.25*(association()@parts6),dtype=logits.dtype)
 p=logits.softmax(0);score=float(p.max())
 full=all(images)
 cut=c['thresholds']['four' if full else 'front']
 parts=out[k:].sigmoid().tolist()
 return dict(alternatives=[dict(category=c['classes'][i],score=float(p[i])) for i in p.argsort(descending=True).tolist()[1:3]],category=c['classes'][int(p.argmax())],score=score,threshold=cut['confidence'],
  review=score<cut['confidence'] or not full,views=sum(map(bool,images)),
  parts={name:s for name,s,t in zip(c['parts'],parts,cut['parts']) if s>=t})
