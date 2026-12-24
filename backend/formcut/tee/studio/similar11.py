"""Find patterns in GarmentCodeData that look like a draft. This only informs, it never changes the draft."""
import csv,json
from functools import lru_cache
import numpy as np
from PIL import Image,ImageDraw
from model11 import dataset
from outline11 import place
from predict11 import flat

ROWS=96
# Sleeves, collars and hoods hang at an angle in the 3D pose, so they are compared by presence only.
ATTACHED=('sleeve','sl_','collar','hood')

def body_views(d):
 """Front and back body outlines, assembled, centred and scaled to a height of 1."""
 unit=1000/d['properties']['units_in_meter'];views=([],[])
 for name,points in flat(d):
  if name.startswith(ATTACHED) or any(k in name for k in ATTACHED):continue
  p=place(d['pattern']['panels'][name],points,unit)
  views[int(p[:,2].mean()<0)].append(p[:,:2])
 out=[]
 for polygons in views:
  if not polygons:return None
  points=np.vstack(polygons);low,high=points.min(0),points.max(0);height=high[1]-low[1]
  if height<=0:return None
  middle=np.array([(low[0]+high[0])/2,high[1]])
  out.append([(p-middle)/height*[1,-1] for p in polygons])
 return out

def raster(polygons):
 """Boolean silhouette of outlines that lie in x -1..1, y 0..1."""
 im=Image.new('1',(2*ROWS,ROWS));draw=ImageDraw.Draw(im)
 for p in polygons:draw.polygon([tuple(q) for q in (p+[1,0])*ROWS],fill=1)
 return np.asarray(im)

def overlap(bank,query):
 both=(bank&query).sum((-2,-1));return both/np.maximum(bank.sum((-2,-1))+query.sum()-both,1)

@lru_cache(maxsize=1)
def garments():
 """Training garments only, so benchmark cases never match themselves."""
 with open(dataset/'manifest.csv') as f:info=[r for r in csv.DictReader(f) if r['split']=='train']
 rows=[];masks=[]
 for r in info:
  views=body_views(json.loads((dataset/r['folder']/'pattern.json').read_text()))
  if views is None:continue
  rows.append(dict(id=r['id'],category=r['category'],parts=[k for k in list(r)[4:] if r[k]=='1'],views=views))
  masks.append([raster(v) for v in views])
 return rows,np.array(masks)

def similar(d,limit=3):
 """Closest whole patterns by body shape, or None for a draft without a front and a back."""
 query=body_views(d)
 if query is None:return None
 rows,bank=garments()
 score=np.mean([overlap(bank[:,i],raster(v)) for i,v in enumerate(query)],axis=0)
 sleeves=any('sleeve' in k for k in d['pattern']['panels'])
 category=((d.get('evidence') or {}).get('structure') or {}).get('category')
 # Same kind of garment first. An outline alone cannot tell a long top from a short dress.
 same=np.array([('Sleeves' in r['parts'])==sleeves and category in (None,r['category']) for r in rows])
 order=[i for i in np.argsort(-score,kind='stable') if same[i]][:limit]
 rounded=lambda views:[[p.round(4).tolist() for p in v] for v in views]
 return dict(total=len(rows),compared=int(same.sum()),query=rounded(query),
  matches=[dict(id=rows[i]['id'],category=rows[i]['category'],parts=rows[i]['parts'],similarity=round(float(score[i]),3),views=rounded(rows[i]['views'])) for i in order])
