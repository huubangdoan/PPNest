"""Four image inputs only. No target patterns, labels, mesh scales or stored test scores."""
import json,os,base64,sys
from pathlib import Path
import numpy as np
from PIL import Image
import v9
import torch
from vision8 import features
from gcd.cnn import pack
from fit9.compare import normalize,iou,overlay
from fit9.drape import simulate
torch.set_num_threads(1)
root=Path('bench10')
views=['front','back','left','right']
def read(img):
 a=np.array(img.convert('L'));m=a<190
 y,x=np.where(m);crop=m[y.min():y.max()+1,x.min():x.max()+1]
 return dict(features=features(crop),mask=[''.join(map(str,row)) for row in np.asarray(Image.fromarray(crop).resize((64,80),Image.Resampling.NEAREST),int)],pixels=base64.b64encode(pack(a,m).tobytes()).decode())
def reconstruct(images):
 rows=[read(i) for i in images]
 scores=v9.infer(rows);flags={v['name']:v['present'] for v in scores}
 top=flags['Bodice'] or flags['Sleeves']
 lower=flags['Skirt'] or flags['Trouser legs']
 front=rows[0]['features'];configs=[]
 def bound(x,a,b):return int(np.clip(round(x),a,b))
 if top or not lower:
  guess=v9.estimate(rows[:2]) if flags['Sleeves'] else None
  shape=(guess or {}).get('shape','plain') if flags['Sleeves'] else 'none'
  if shape=='none' and flags['Sleeves']:shape='plain'
  ratio=(guess or {}).get('ratio',0) or (.87 if flags['Sleeve cuffs'] else .36)
  if shape=='plain' and not flags['Collar'] and not flags['Sleeve cuffs']:
   w=bound(front['mid']*700,380,570) if not lower else 445
   configs.append(dict(kind='tee',dims=[700,w,round(700*ratio),round(w*.42)],options={}))
  else:
   cuff=flags['Sleeve cuffs'] and shape!='none'
   bust=bound(front['mid']*1260,880,1160) if not lower else 980
   opts=dict(fit='regular',sleeve=shape,collar='stand' if flags['Collar'] else 'none',closure='none',cuff='buttoned' if cuff else 'none',bow=False,neckTrim=False,wristTrim=False,bowTrim=False,fullness=1.8,neckRatio=1.5,wristRatio=2,bowRatio=1.6)
   configs.append(dict(kind='blouse',dims=[630,bust,round(max(.36,ratio)*630),145,192 if ratio>.65 else 295,36],options=opts))
 if lower:
  skirt=flags['Skirt'] and (not flags['Trouser legs'] or scores[6]['score']>=scores[7]['score'])
  kind='skirt' if skirt else 'shorts' if front['aspect']>.8 and not top else 'trousers'
  h={'skirt':660,'shorts':470,'trousers':1040}[kind]
  hip=bound(2*h*front['high'],810,1280) if not top else 1000
  waist=bound(2*h*front['top'],hip*.68,hip*.91) if not top else 790
  opening=bound(front['low']*h*(2 if skirt else 1)*(1.55 if top else 1),hip*(.91 if skirt else .24),hip*(2.6 if skirt else .71))
  configs.append(dict(kind=kind,dims=[h,waist,hip,210 if skirt else 290,opening,36],options={}))
 return [dict(**d,pieces=v9.draft(d)) for d in configs],flags

def visual(configs,images):
 # Align separately draped blocks at estimated waist height for multi-block predictions.
 meshes=[]
 for i,d in enumerate(configs):
  mesh=simulate(d['pieces'])
  pts=np.array(mesh['vertices'])
  if i:pts[:,1]+=configs[0]['dims'][0]*.78
  assert np.isfinite(pts).all()
  meshes.append((pts,np.array(mesh['faces'])))
 from PIL import ImageDraw
 results=[]
 for img,(x,sign) in zip(images,[(0,1),(0,-1),(2,1),(2,-1)]):
  frame=Image.new('L',(1400,1700));draw=ImageDraw.Draw(frame)
  for v,f in meshes:
   xy=np.stack([700+v[:,x]*sign*.75,200+v[:,1]*.75],1)
   for tri in xy[f].round().astype(int).reshape(-1,6).tolist():draw.polygon(tri,255)
  a=normalize(Image.fromarray(np.asarray(img.convert('L'))<190));b=normalize(frame)
  results.append(dict(score=round(100*iou(a,b),3),image=overlay(a,b)))
 return results

def run(folder):
 path=root/'drafts'/(folder.name+'.json')
 out=root/'visual'/path.name
 if out.exists():return
 images=[Image.open(folder/(v+'.png')) for v in views]
 configs,flags=reconstruct(images)
 path.write_text(json.dumps(dict(blocks=configs,flags=flags)))
 scores=visual(configs,images)
 out.write_text(json.dumps(scores))
 print(folder.name,[c['kind'] for c in configs],np.mean([s['score'] for s in scores]),flush=True)
if __name__=='__main__':
 from multiprocessing import get_context
 folders=sorted(Path('gcd/split9/test').iterdir())
 assert len(folders)==92
 with get_context('fork').Pool(4) as pool:pool.map(run,folders,chunksize=1)
