"""Match a fixed-pose cloth simulation to segmented views with scale-free silhouette IoU."""
import base64,io,json
from copy import deepcopy
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
from vision8 import masks
from .drape import simulate
ROOT=Path(__file__).parent
FILES={'green':'fitting8/green.jpg','pink':'pink.png','victorian':'victorian.jpg'}
def preset(key):
 if key=='green':return dict(kind='tee',dims=[700,392,614,169],options={})
 v=key=='victorian'
 return dict(kind='blouse',dims=[630,980,620,142,192,36],options=dict(fit='fitted',sleeve='bishop' if v else 'none',collar='stand',closure='buttons',cuff='buttoned' if v else 'none',bow=True,neckTrim=v,wristTrim=v,bowTrim=v,fullness=1.8,neckRatio=1.5,wristRatio=2,bowRatio=1.6))
def normalize(img):
 box=img.getbbox()
 if not box:raise ValueError('Empty garment outline')
 img=img.crop(box)
 w=max(1,round(200*img.width/img.height))
 if w>500:raise ValueError('Garment is too wide for this camera')
 a=np.zeros((212,504),bool)
 a[6:206,252-w//2:252-w//2+w]=np.asarray(img.resize((w,200),Image.Resampling.NEAREST))>0
 return a
def targets(images):
 views=[]
 for raw,angle in images:
  for m,_ in masks(raw):
   views.append((normalize(Image.fromarray(m)),angle,m.shape[1]/m.shape[0]))
 if not views:raise ValueError('No outlines detected. Try a contrasting background.')
 width=max(a for _,_,a in views)
 result=[];broad=0
 for mask,angle,w in views:
  if angle not in ('Front','Back','Left','Right'):
   if w<width*.74:angle='Profile'
   else:
    angle=['Front','Back'][broad%2];broad+=1
  result.append([mask,angle])
 return result
def render(mesh,angle):
 # Fixed perspective camera, y down. Render cloth triangles only, without mannequin.
 a=np.deg2rad(dict(Front=0,Back=180,Left=-90,Right=90)[angle])
 frame=Image.new('L',(1200,1000))
 draw=ImageDraw.Draw(frame)
 def paint(v,f):
  x,y,z=np.asarray(v).T
  u=x*np.cos(a)-z*np.sin(a);depth=x*np.sin(a)+z*np.cos(a)
  k=1500/(2350-depth)
  xy=np.stack([600+u*k,500+(y-300)*k],axis=1)
  for triangle in xy[np.asarray(f)].round().astype(int).reshape(-1,6).tolist():draw.polygon(triangle,255)
 paint(mesh['vertices'],mesh['faces'])
 if mesh.get('tie'):
  for sign in [1,-1]:paint(np.array(mesh['tie']['vertices'])*[sign,1,1],mesh['tie']['faces'])
 return normalize(frame)
def iou(a,b):
 return float((a&b).sum()/(a|b).sum())
def overlay(a,b):
 rgb=np.full((*a.shape,3),[248,249,248],dtype='uint8')
 rgb[a&b]=[43,131,116];rgb[a&~b]=[222,129,62];rgb[b&~a]=[107,102,185]
 xs=np.where((a|b).any(0))[0]
 pad=max(78,258-xs.min(),xs.max()-246)
 img=Image.fromarray(rgb[:,252-pad:252+pad])
 buf=io.BytesIO();img.save(buf,'PNG')
 return base64.b64encode(buf.getvalue()).decode()
def score(mesh,refs):
 rendered={};rows=[];groups={}
 for ref in refs:
  mask,angle=ref
  for view in (['Left','Right'] if angle=='Profile' else [angle]):
   if view not in rendered:rendered[view]=render(mesh,view)
  if angle=='Profile':
   angle=ref[1]=max(['Left','Right'],key=lambda v:iou(mask,rendered[v]))
  b=rendered[angle];value=iou(mask,b)
  groups.setdefault('Side' if angle in ('Left','Right') else angle,[]).append(value)
  rows.append(dict(view=angle,score=round(100*value,3),image=overlay(mask,b)))
 return round(float(100*np.mean([np.mean(v) for v in groups.values()])),3),rows
def optimize(draft,initial,refs,emit=lambda x:None,source=None):
 # Bounded coordinate search. Test both directions from the same incumbent.
 best=None;history=[];seen=set()
 tee=initial['kind']=='tee';opts=initial['options']
 axes=[(1,42 if tee else 82),(3,18)]
 if not tee:axes.append(('fit',0))
 if tee or opts.get('sleeve','none')!='none':axes.insert(0,(2,52))
 if not tee and opts.get('sleeve','none') in ('bishop','puff'):axes.append(('fullness',.4))
 if initial['kind'] in ('trousers','shorts','skirt'):
  axes=[(2,60),(4,60),(3,24)]
 def evaluate(d):
  nonlocal best
  key=json.dumps(d,sort_keys=True)
  if key in seen:return
  seen.add(key)
  try:
   panels=source if not history and source is not None else draft(d)
   if best and {p['id'] for p in panels}!=parts:return
   mesh=simulate(panels)
  except ValueError:
   if best:return
   raise
  val,rows=score(mesh,refs)
  ok=not best or (val>best['score'] and mesh['stats']['inside']==0 and mesh['stats']['strain']<=max(15,baseline['stats']['strain']+1))
  if ok:best=dict(config=d,score=val,views=rows,stats=mesh['stats'])
  record=dict(step=len(history)+1,config=d,score=val,best=best['score'],accepted=ok,stats=mesh['stats'],views=[r['score'] for r in rows])
  history.append(record);emit(record)
 parts={p['id'] for p in draft(initial)}
 evaluate(initial);baseline=best
 for factor in (1,.5):
  start=best
  for axis,delta in axes:
   anchor=best['config']
   if axis=='fit' and factor<1:continue
   for change in (['regular','fitted','flared'] if axis=='fit' else [-1,1]):
    d=deepcopy(anchor)
    if axis=='fit':d['options'][axis]=change
    elif axis=='fullness':d['options'][axis]=round(d['options'][axis]+change*delta*factor,2)
    else:d['dims'][axis]+=round(change*delta*factor)
    evaluate(d)
  if best is start and factor<1:break
 return dict(before=baseline,after=best,history=history)
