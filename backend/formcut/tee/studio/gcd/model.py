from pathlib import Path
from PIL import Image
import numpy as np,io
from scipy.special import expit

names=['Bodice','Sleeves','Sleeve cuffs','Collar','Hood','Waistband','Skirt','Trouser legs']
root=Path(__file__).resolve().parent

def truth(panels):
    keys=[k.lower() for k in panels]
    return np.array([any(test(k) for k in keys) for test in
        (lambda k:'torso' in k,lambda k:'_sleeve_' in k,lambda k:k.startswith('sl_') and 'cuff' in k,
         lambda k:'collar' in k,lambda k:'hood' in k,lambda k:k.startswith('wb_'),
         lambda k:'skirt' in k and 'cuff' not in k,lambda k:k.startswith('pant_'))],int)

def feature(mask):
    y,x=np.where(mask)
    m=mask[y.min():y.max()+1,x.min():x.max()+1]
    h,w=m.shape
    patch=np.asarray(Image.fromarray(m.astype('uint8')*255).resize((12,20),Image.Resampling.BOX))/255
    # Width profile and central gaps retain vertical structure after normalization.
    prof=np.asarray(Image.fromarray(m.astype('uint8')*255).resize((48,32),Image.Resampling.BOX))/255
    return np.r_[patch.ravel(),prof.mean(1)*2,prof[:,21:27].mean(1),prof[:,:6].mean(1),prof[:,-6:].mean(1),np.repeat(np.log(w/h),12)]

def read_view(file):
    return feature(np.asarray(Image.open(file).convert('L'))<190)

def aggregate(x):
    return np.concatenate([x.mean(-2),x.max(-2)-x.min(-2)],axis=-1)

def predict(x,weights):
    w=weights
    a=np.clip((aggregate(x)-w['mu'])/w['sd'],-3,3)
    return expit(np.tanh(a@w['w']+w['b'])@w['v']+w['c'])

def infer(items):
    views=[]
    for item in items[:4]:
        mask=np.array([list(row) for row in item['mask']])=='1'
        ratio=max(.1,min(3,float(item['features']['aspect'])))
        views.append(feature(np.asarray(Image.fromarray(mask).resize((round(80*ratio),80)))))
    if not views:return None
    with np.load(root/'weights.npz') as weights:
        scores=predict(np.array(views),weights)
        return [dict(name=n,score=round(float(s),4),present=bool(s>=t),threshold=float(t)) for n,s,t in zip(names,scores,weights['threshold'])]
