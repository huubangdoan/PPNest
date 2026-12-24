import json
from recognition11 import *
from product11 import clean
import csv


torch.set_num_threads(3)
def scores(x,t):
 model,ck=load();k=len(ck['classes'])
 with torch.no_grad():
  out=model(torch.tensor(np.array(x)))[:,:k].softmax(1).numpy()
 return out
def stats(x,y):
 pred=x.argmax(1);cm=np.zeros((5,5),int)
 np.add.at(cm,(y,pred),1)
 return round(float(np.mean(pred==y)),3),round(float((2*cm.diagonal()/np.maximum(1,cm.sum(0)+cm.sum(1))).mean()),3),cm.tolist()
def varied(im,i):
 # Generic product-like colours, soft shadows, short highlight and plain border.
 rng=np.random.default_rng(1100+i)
 lum=np.asarray(im.convert('L'),dtype='f')
 mask=lum<190
 base=rng.uniform(10,224,3)
 a=np.where(mask[:,:,None],base*(.55+lum[:,:,None]/170),rng.uniform(237,255,3))
 a=np.clip(a+rng.normal(0,2,a.shape),0,255).astype('uint8')
 return Image.fromarray(a)

from product11 import association,evidence
from scipy.special import softmax
_,ck=load()
mat=association()
official={p.split('/')[-1]:k for k,v in json.load(open('bench11/official-subset.json')).items() for p in v}
rows=[r for r in csv.DictReader(open('gcd/split9/manifest.csv')) if r['split']=='validation' and official.get(r['id']) in ('training','validation')]
Y=[ck['classes'].index(r['category']) for r in rows]
for multi in (False,True):
 A=[];Z=[]
 for i,r in enumerate(rows):
  ims=[varied(Image.open('gcd/split9/'+r['folder']+'/'+v+'.png'),i) if multi or v=='front' else None for v in views]
  proc,info=clean(ims)
  A.append(np.stack([rgb(im) if im else np.zeros((40,40),'f') for im in proc]))
  Z.append(evidence(proc))
 a=scores(A,Y)
 for t in [0,.25,.5,1]:
  v=softmax(np.log(a+1e-8)+t*np.stack(Z)@mat.T,axis=1)
  print(multi,t,stats(v,Y))
