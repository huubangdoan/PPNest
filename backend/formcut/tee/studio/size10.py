"""Profile targets from Burda with independent height examples. Centimetres, no nominal EU size conversion."""
import numpy as np
from scipy.spatial import ConvexHull
from scipy.interpolate import PchipInterpolator
import json
from pathlib import Path
from functools import lru_cache
profiles={'Petite':[160,84,66,90,57],'Regular':[168,88,70,94,60],'Tall':[176,96,78,102,62],'Mismatch':[168,122,104,128,62]}
forms={'female':profiles,'male':{'Compact':[168,88,78,90,61],'Regular':[176,96,86,98,63],'Tall':[184,104,94,106,65]}}
@lru_cache
def groups():
 return json.loads(Path('../../GarmentCode/assets/bodies/smpl_vert_segmentation.json').read_text())

def ring(v,faces,y):
 tri=v[faces];tri=tri[(tri[:,:,1].min(1)<=y)&(tri[:,:,1].max(1)>y)]
 a=tri.reshape(-1,3);b=np.roll(tri,-1,axis=1).reshape(-1,3)
 use=(a[:,1]>y)!=(b[:,1]>y);a=a[use];b=b[use]
 if len(a)<3:return None
 pts=a+(b-a)*((y-a[:,1])/(b[:,1]-a[:,1]))[:,None]
 return ConvexHull(pts[:,[0,2]]).area

def morph(body,target):
 h,b,w,hip,arm=np.asarray(target[:5],float)*10
 form=body.get('mannequin','female')
 if not (1350<=h<=2050 and 600<=b<=1500 and 480<=w<=1450 and 650<=hip<=1650 and 390<=arm<=850):raise ValueError('Body dimensions outside this rig range')
 v=np.array(body['points']);f=np.array(body['faces']);seg=groups()
 g=np.zeros(len(v));sides={}
 for side in ['left','right']:
  ix=np.unique(sum([seg[side+t] for t in ['Arm','ForeArm','Hand','HandIndex1']],[]))
  g[ix]=1;sides[side]=ix
 core=f[(g[f]==0).all(1)]
 levels=np.array([1240.,1045.,865.])
 # Maintain horizontal tape gates at homologous cross sections.
 y=v[:,1].copy()
 nominal=1658.395
 if form=='male':y*=nominal/y.max()
 axis=[0,1045,y.max()]
 waist=target[5]*10 if len(target)==6 else h*1045/y.max()
 if not .56*h<=waist<=.69*h:raise ValueError('Waist height must be 56–69% of height for this rig.')
 v[:,1]=np.interp(y,axis,[0,waist,h])
 levels=np.interp(levels,axis,[0,waist,h])
 for _ in range(3):
  measures=np.array([ring(v,core,l) for l in levels])
  ratio=np.array([b,w,hip])/measures
  gain=PchipInterpolator([0,650,*[865,1045,1240],1370,1660],[1,1,*ratio[::-1],1,1])(y)
  v[:,[0,2]]*=np.where(g>0,1,gain)[:,None]
 # Shoulder and wrist rings are identified in the rest mesh, not by the requested targets.
 # Both base meshes share vertex indices. Use the same landmarks on each.
 from assembly10 import avatar
 reference=np.array(avatar()['points'])
 lengths=[]
 for side,ix in sides.items():
  x=abs(reference[ix,0]);near=ix[np.abs(x-182)<14];far=ix[np.abs(x-528)<11]
  a=v[near].mean(0);z=v[far].mean(0);shift=(z-a)*(arm/np.linalg.norm(z-a)-1)
  v[ix]+=np.clip((x-199)/310,0,1)[:,None]*shift
  lengths.append(np.linalg.norm(v[far].mean(0)-v[near].mean(0)))
 joints=[]
 for bone in body['bones']:
  idx=seg[bone['name']]
  center=bone['pos']+np.mean(v[idx]-np.array(body['points'])[idx],0)
  joints.append(dict(bone,pos=center.tolist()))
 measured=np.array([np.ptp(v[:,1]),*[ring(v,core,l) for l in levels],np.mean(lengths)])/10
 if len(target)==6:
  torso=np.unique(core);order=torso[np.argsort(y[torso])]
  measured=np.append(measured,np.interp(1045,y[order],v[order,1])/10)
 return dict(body,points=v.round(3).tolist(),bones=joints),dict(mannequin=form,target=target,measured=measured.round(2).tolist(),levels=levels.tolist())

def diagnostics(p,f,body,info,rest,links,explicit,ambiguous):
 from assembly10 import penetration
 actual=np.array(info['measured'])
 info['ease']=[]
 for y,t in zip(info['levels'],actual[1:4]):
  # Sum the actual cut-plane lengths of triangle intersections, without counting stretch as ease.
  ids=np.array(f);q=p[ids][:,:,1];keep=(q.min(1)<=y)&(q.max(1)>y)
  q=q[keep];r=rest[keep]
  if len(q)==0:info['ease'].append(None);continue
  a=np.roll(q,-1,axis=1);take=(a>y)!=(q>y)
  pct=(y-q[take])/(a[take]-q[take])
  pts=(r[take]+(np.roll(r,-1,axis=1)[take]-r[take])*pct[:,None]).reshape(-1,2,2)
  info['ease'].append(round(float(np.linalg.norm(pts[:,1]-pts[:,0],axis=1).sum()/10-t),1))
 return info
