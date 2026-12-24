"""Isolate a single product on a plain background, without garment labels."""
from functools import lru_cache
import numpy as np
from scipy import ndimage as ndi
from PIL import Image,ImageOps

def silhouette(contrast,strong,floor):
 """Recover the whole garment. Prints and pale folds are fabric, not openings."""
 # The Otsu cut can fall between folds of a pale garment. Relax it relative to
 # the garment's own contrast, which still leaves a soft shadow outside.
 cutoff=max(floor,min(strong[1],.22*np.median(contrast[strong[0]])))
 labels,_=ndi.label(contrast>cutoff,np.ones((3,3)))
 sizes=np.bincount(labels[strong[0]],minlength=labels.max()+1);sizes[0]=0
 mask=labels==sizes.argmax()
 holes,n=ndi.label(ndi.binary_fill_holes(mask)&~mask)
 for i in range(1,n+1):
  hole=holes==i
  # Fill coloured regions and small background-coloured lettering. A large
  # region matching the background can be a real opening and stays open.
  if hole.sum()<.004*mask.sum() or np.median(contrast[hole])>floor:mask|=hole
 return mask

def prepare(im):
 if im is None:return None,{}
 rgba=ImageOps.exif_transpose(im).convert('RGBA')
 rgba.thumbnail((720,720))
 canvas=Image.new('RGB',rgba.size,'white')
 canvas.paste(rgba,mask=rgba.getchannel('A'))
 a=np.asarray(canvas,dtype=np.float32)
 border=np.concatenate([a[0],a[-1],a[:,0],a[:,-1]])
 bg=np.median(border,axis=0)
 # Largest channel difference also retains coloured products of similar luminance.
 contrast=np.abs(a-bg).max(2)
 noise=np.percentile(np.abs(border-bg).max(1),90)
 if noise>45:return im,dict(unclear=True)
 hist=np.bincount(contrast.astype(int).ravel(),minlength=256)
 w=hist.cumsum()/hist.sum()
 m=(hist*np.arange(len(hist))).cumsum()/hist.sum()
 threshold=int(np.argmax((m[-1]*w-m)**2/np.maximum(1e-9,w*(1-w))))
 cutoff=max(12,noise*2,threshold)
 labels,n=ndi.label(contrast>cutoff,np.ones((3,3)))
 if not n:return im,dict(unclear=True)
 floor=max(12,noise*2)
 area=np.bincount(labels.ravel())[1:]
 if (area>.18*area.max()).sum()>1:
  # Dark folds on one pale garment look separate until the paler cloth
  # between them is included. Real separate products stay separate.
  cutoff=max(floor,min(cutoff,.22*np.median(contrast[labels>0])))
  labels,_=ndi.label(contrast>cutoff,np.ones((3,3)))
  area=np.bincount(labels.ravel())[1:]
 primary=area.argmax()+1
 if area.max()<.01*labels.size:return im,dict(unclear=True)
 crowded=(area>.18*area.max()).sum()>1
 # The global threshold can omit an entire lighter product next to a
 # dark one. Cross-check disconnected regions above the background noise.
 if not crowded and threshold>floor:
  weak,_=ndi.label(contrast>floor,np.ones((3,3)))
  sizes=np.bincount(weak.ravel())[1:]
  crowded=(sizes>.18*sizes.max()).sum()>1
 mask=silhouette(contrast,(labels==primary,cutoff),floor)
 # With several products, outline the largest one and still ask for separate photos.
 if crowded:return flat(mask),dict(multiple=True)
 # Only the outline is passed on. Prints, colours, folds and shading are discarded.
 return flat(mask),dict(isolated=True)

def flat(mask):
 return Image.fromarray(np.where(mask,60,255).astype('uint8'))

def clean(images):
 pairs=[prepare(im) for im in images]
 return [x for x,_ in pairs],dict(multiple=any(q.get('multiple') for _,q in pairs),unclear=any(q.get('unclear') for _,q in pairs))

@lru_cache(maxsize=1)
def association():
 # Class-to-part relationships come from the manifest, not a routing table.
 import csv
 from recognition11 import load
 from gcd.cnn import get
 _,ck=load();_,meta=get()
 assert ck['parts']==meta['names']
 ids=set(ck['train'])
 with open('gcd/split9/manifest.csv') as file:
  rows=[r for r in csv.DictReader(file) if r['id'] in ids]
 return np.stack([np.mean([[int(r[n]) for n in ck['parts']] for r in rows if r['category']==c],0) for c in ck['classes']])

def evidence(images):
 import torch
 from gcd.cnn import get,pack,normalize
 model,_=get()
 obs=[]
 for im in images:
  if im is None:continue
  a=np.asarray(im.convert('L'))
  mask=a<190
  if not mask.any():return None
  obs.append(pack(a,mask))
 with torch.inference_mode():
  z=normalize(obs)
  scores=model(torch.stack([z,z.flip(-1)])).mean(0).numpy()
 return scores


@lru_cache(maxsize=1)
def outline_model():
 import torch
 from recognition11 import network
 from predict11 import root
 ck=torch.load(root/'recognition-shape.pt',map_location='cpu',weights_only=True);nets=[]
 for state in ck['models']:
  net=network(len(ck['classes'])+len(ck['parts']));net.load_state_dict(state);nets.append(net.eval())
 return ck,nets

def recognize_shape(masks):
 """Category and parts from the outline only. masks is the output of predict11.pack."""
 import torch
 from train_shape11 import small
 from structure11 import mirror,flipped
 ck,nets=outline_model();k=len(ck['classes'])
 with torch.inference_mode():
  both=small(np.stack([masks,flipped(masks)]))
  out=[row for net in nets for row in net(both)]
 p=sum(o[:k].softmax(0) for o in out)/len(out);q=(sum(o[k:].sigmoid() for o in out)/len(out)).tolist()
 order=p.argsort(descending=True).tolist();n=int(sum(m.any() for m in masks));full=n==4
 cut=ck['thresholds']['four' if full else 'front'];score=float(p[order[0]])
 return dict(category=ck['classes'][order[0]],score=score,threshold=cut,review=score<cut or not full,views=n,
  alternatives=[dict(category=ck['classes'][i],score=float(p[i])) for i in order[1:3]],
  prior={c:float(v) for c,v in zip(ck['classes'],p)},parts={c:v for c,v in zip(ck['parts'],q) if v>=.5},
  seen=dict(zip(ck['parts'],q)),symmetry=mirror(masks[0]))

def scores(prepared,hints,choice=None):
 from predict11 import pack
 from structure11 import rank,read
 code=read(pack(prepared)[None])[0];choice=choice or {}
 return code,rank(code,choice.get('category'),choice.get('parts'),hints['prior'],choice.get('neck'),hints['seen'],hints['symmetry'])

def analyze(images):
 from predict11 import pack
 from structure11 import library,sewable
 prepared,info=clean(images)
 hints=recognize_shape(pack(prepared))
 # The label follows the selected pattern, so both always describe one garment.
 category=library()[0][sewable(*scores(prepared,hints))[0]]['category']
 if category!=hints['category']:
  options=sorted(hints['prior'].items(),key=lambda x:-x[1])
  hints.update(category=category,score=hints['prior'][category],
   alternatives=[dict(category=c,score=v) for c,v in options if c!=category][:2],review=True)
 hints.update(info)
 hints['review']=hints['review'] or any(info.values())
 return prepared,hints

def predict(prepared,hints=None,choice=None):
 """choice holds explicit corrections: category, wanted/unwanted parts and neckline."""
 from predict11 import pack
 from structure11 import library,sewable
 hints=hints or recognize_shape(pack(prepared))
 from outline11 import draft as traced
 d=traced(np.asarray(prepared[0].convert('L'))<190,(choice or {}).get('category') or hints['category'],choice)
 if d:
  # Cut from the photo outline. The library below only covers what an outline cannot.
  if choice:
   s=d['evidence']['structure'];s.update(corrected=True,sized=bool(choice.get('width') or choice.get('length')),unmatched=[k for k,v in choice['parts'].items() if k=='Sleeves' and (k in s['parts'])!=v])
  return d,None
 index,draft=sewable(*scores(prepared,hints,choice))
 if choice:
  row=library()[0][index];have=row['parts']
  draft['evidence']['structure'].update(corrected=True,unmatched=[k for k,v in choice['parts'].items() if (k in have)!=v]+(['neck'] if choice.get('neck') not in (None,row['neck']) else []))
 return draft,None
