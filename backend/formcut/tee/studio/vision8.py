"""Silhouette measurements for uncropped, plain background views."""
from PIL import Image,ImageOps
from scipy import ndimage as nd
import numpy as np,io

def masks(raw, color=False):
 im=Image.open(io.BytesIO(raw))
 if im.width*im.height>24000000:raise ValueError('Limit each photo to 24 megapixels.')
 im=ImageOps.exif_transpose(im).convert('RGBA');im.thumbnail((1400,900))
 bg=Image.new('RGB',im.size,'white');bg.paste(im,mask=im.getchannel('A'))
 a=np.asarray(bg,float);h,w=a.shape[:2]
 delta=a-np.median(a[:max(2,h//30)],axis=(0,1))
 # Use chroma when luminance contrast is weak.
 dist=np.maximum(np.linalg.norm(delta,axis=2),2*np.ptp(delta,axis=2))
 mask=dist>(43 if np.percentile(dist,85)<160 else 100)
 if np.percentile(dist,85)<160 and np.percentile(np.ptp(a,axis=2),85)>32:mask=np.ptp(a,axis=2)>31
 labels,n=nd.label(nd.binary_closing(mask,iterations=3))
 items=[]
 for i in np.argsort(np.bincount(labels.ravel())[1:])[::-1][:10]+1:
  y,x=np.where(labels==i);H=np.ptp(y)+1;W=np.ptp(x)+1
  if H<h*.33 or W<.18*H or W>2.3*H:continue
  cut=labels[y.min():y.max()+1,x.min():x.max()+1]==i
  filled=nd.binary_fill_holes(cut)
  if filled.mean()<.29:continue
  crop=a[y.min():y.max()+1,x.min():x.max()+1]
  rgb=np.median(crop[cut],axis=0).astype(int)
  items.append((int(x.min()),filled,crop.mean(2),'#%02x%02x%02x'%tuple(rgb)))
 for _,m,g,c in sorted(items,key=lambda r:r[0])[:6]:yield (m,g,c) if color else (m,g)

def features(m):
 h,w=m.shape
 a=np.asarray(Image.fromarray(m).resize((120,120),Image.Resampling.NEAREST))
 width=a.sum(1)/120*w/h
 def mean(x,y):return float(np.median(width[x:y]))
 center=a[:,51:69].mean(1)
 edges=a[:,:14].any(1)|a[:,106:].any(1)
 end=np.where(edges)[0]
 reach=float(end[-1]/120) if len(end) else 0
 return dict(aspect=round(w/h,3),high=mean(10,24),mid=mean(63,78),low=mean(102,111),
             gap=round(float((center[65:112]<.7).mean()),3),reach=round(reach,3),
             top=mean(2,8),coverage=round(float(a.mean()),3),
             split=float(np.mean([len(np.where(np.diff(row.astype(int))==1)[0])>=2 for row in a[49:93]])))
if __name__=='__main__':
 from pathlib import Path
 for p in [Path('victorian.jpg'),Path('sample.png'),*Path('/tmp').glob('codex-clipboard-786*.png'),Path('../front.png')]:
  print(p.name)
  for m in masks(p.read_bytes()):print(features(m))

def classify(m):
 f=features(m)
 a=f['aspect']
 def result(k,why):
  return dict(kind=k,reason=why,features=f)
 if f['gap']>.35:
  return result('trousers' if a<.8 else 'shorts','Separated legs and overall width-to-length ratio')
 if f['reach']<.66 and f['mid']<.84*a:
  return result('tee','Short outer sleeve span above a narrower torso')
 if f['coverage']>.94 or f['coverage']<.36:
  return result('unknown','Insufficient outline detail')
 if f['reach']>.72 and (f['low']<.76*a or f['split']>.6 or f['top']<.32*a) and a>.48:
  return result('blouse','Long outer contours with a narrow upper edge or separated sleeves')
 if f['low']>f['high']*.98 and f['low']>.74*a and f['top']>.27*a:
  return result('skirt','Continuous lower edge with no clear leg split')
 return result('unknown','Ambiguous profile or incomplete outline')

def detect(raw):
 items=[]
 for m,g,c in masks(raw,True):
  import base64
  from gcd.cnn import pack
  r=classify(m);r["color"]=c
  r['pixels']=base64.b64encode(pack(g,m).tobytes()).decode()
  f=r['features']
  if f['gap']<.1 and .38<f['aspect']<.96 and f['top']<.78*f['high'] and f['mid']>.68*f['aspect'] and f['reach']>.78 and f['split']<.3 and f['low']>.75*f['aspect']:
   r.update(kind='blouse',reason='Narrow neckline, full torso and no projecting sleeves',sleeveless=True)
  small=Image.fromarray(m).resize((64,80),Image.Resampling.NEAREST)
  r['mask']=[''.join(map(str,row)) for row in np.asarray(small,dtype=int)]
  items.append(r)
 return items
