import numpy as np
import torch
from torch import nn
from PIL import Image
from pathlib import Path
import json
torch.set_num_threads(4)
root=Path(__file__).resolve().parent

def pack(gray,mask):
    y,x=np.where(mask)
    sl=np.s_[y.min():y.max()+1,x.min():x.max()+1]
    gray=gray[sl].astype(float);mask=mask[sl]
    pix=gray[mask]
    center=pix.mean()
    intensity=(gray-center)/max(12,pix.std())
    # Keep both occupancy and internal lighting/fold contrast.
    raw=np.stack([mask*255,np.where(mask,np.clip(intensity*46+128,0,255),128)],-1).astype('uint8')
    im=Image.fromarray(raw)
    h,w=gray.shape
    factor=60/max(h,w)
    a=np.array(im.resize((max(1,round(w*factor)),max(1,round(h*factor))),Image.Resampling.BILINEAR))
    out=np.zeros((64,64,2),np.uint8);out[:,:,1]=128
    y,x=(64-a.shape[0])//2,(64-a.shape[1])//2
    out[y:y+a.shape[0],x:x+a.shape[1]]=a
    return out.transpose(2,0,1)

def normalize(arr):
    x=torch.tensor(np.asarray(arr),dtype=torch.float32)
    x[...,0,:,:]/=255
    x[...,1,:,:]=(x[...,1,:,:]-128)/100
    return x

class Net(nn.Module):
    def __init__(self):
        super().__init__()
        layers=[]
        for a,b in [(2,12),(12,24),(24,40),(40,48)]:
            layers.extend([nn.Conv2d(a,b,3,padding=1,bias=False),nn.BatchNorm2d(b),nn.ReLU(),nn.MaxPool2d(2)])
        self.enc=nn.Sequential(*layers,nn.Flatten())
        self.head=nn.Sequential(nn.Linear(1536,96),nn.ReLU(),nn.Dropout(.3),nn.Linear(96,8))
    def forward(self,x):
        z=self.enc(x.flatten(0,1)).reshape(len(x),x.shape[1],-1)
        return self.head(torch.cat((z.mean(1),z.amax(1)),1))

from functools import lru_cache
@lru_cache
def get():
    net=Net()
    net.load_state_dict(torch.load(root/'v6.pt',map_location='cpu',weights_only=True))
    net.eval()
    return net,json.loads((root/'report6.json').read_text())

@torch.no_grad()
def recognize(items):
    if not items:return []
    import base64
    net,r=get()
    x=normalize([np.frombuffer(base64.b64decode(m['pixels']),dtype=np.uint8).reshape(2,64,64) for m in items[:4]])
    p=net(x[None]).sigmoid()[0].tolist()
    return [dict(name=n,score=round(s,4),threshold=t,present=s>=t) for n,s,t in zip(r['names'],p,r['threshold'])]
