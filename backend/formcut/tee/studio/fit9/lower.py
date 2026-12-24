"""Sew lower blocks using the actual left/right boundaries, folded waistband and pinned waist."""
import numpy as np
import warp as wp
from .drape import move,project

def lower(parts,topology=False):
 panels={p['id']:np.array(p['vertices'],float) for p in parts}
 skirt='Front' in panels
 waist,band=np.ptp(panels['Waistband'],axis=0);band/=2
 if waist<350 or waist>1700:raise ValueError('Waist outside preview range')
 cols=16;hip=14;rows=50
 rest=[];pts=[];keys={};fixed=[];edges=[];faces=[];lines=[]
 for side in [-1,1]:
  for face in [1,-1]:
   name='Front' if face==1 else 'Back'
   v=panels[name if skirt else name+' leg']
   if skirt:
    half=v[:18].copy();half[:,0]-=v[:,0].max()/2
    outer=half;inner=half*[0,1]
   else:
    outer=v[:19];inner=v[19:][::-1]
   h=outer[-1,1];rise=outer[-2,1]
   ids=np.zeros((rows+4,cols+1),int);uv=np.zeros((*ids.shape,2))
   def at(edge,y):return np.interp(y,edge[:,1],edge[:,0])
   for j in range(-3,rows+1):
    t=max(j,0)/hip if j<=hip else 1
    y=rise*t if j<=hip else rise+(h-rise)*(j-hip)/(rows-hip)
    a,b=at(inner,y),at(outer,y)
    width=abs(a-b)
    for i in range(cols+1):
     u=i/cols
     uv[j+3,i]=[a+(b-a)*u,y] if j>=0 else [at(inner,0)+(at(outer,0)-at(inner,0))*u,band*j/3]
     key=(0 if not i and (skirt or j<=hip) else side,0 if i==cols or (not i and not skirt and j>=hip) else face,j,i)
     if key not in keys:
      keys[key]=len(pts)
      radius=width*2/np.pi
      x=radius*np.sin(u*np.pi/2);z=radius*.88*np.cos(u*np.pi/2)
      if not skirt:
       # Transition from a single waist ring to two leg rings at the crotch.
       k=np.clip((j-hip+4)/5,0,1)
       x=(1-k)*x+k*(radius*(1-np.cos(u*np.pi))/2+np.clip((j-hip)*2,0,25))
       z=(1-k)*z+k*radius*.5*np.sin(u*np.pi)
       if not i and j<=hip:x=0
       if not i and j==hip:z=0
      pts.append([side*x,band+uv[j+3,i,1],face*z]);fixed.append(int(j<=0))
     ids[j+3,i]=keys[key]
   lines.extend([ids[0],ids[3],ids[-1],ids[:,-1]])
   if not skirt:lines.append(ids[:,0])
   for j,i in np.ndindex(ids.shape):
    for dy,dx,s in [(1,0,.96),(0,1,.96),(1,1,.46),(1,-1,.46),(0,2,.22),(2,0,.22)]:
     if j+dy<len(ids) and 0<=i+dx<=cols:
      edges.append([ids[j,i],ids[j+dy,i+dx],np.linalg.norm(uv[j,i]-uv[j+dy,i+dx]),s])
    if j and i:
     a,b,c,d=ids[j-1,i-1],ids[j-1,i],ids[j,i],ids[j,i-1]
     if topology:
      block=uv[[j-1,j-1,j,j],[i-1,i,i,i-1]]
      rest.extend([block[o] for o in ([[0,1,2],[0,2,3]] if side*face>0 else [[2,1,0],[3,2,0]])])
     faces.extend([[a,b,c],[a,c,d]] if side*face>0 else [[c,b,a],[d,c,a]])
 if topology:
  p=np.array(pts);p[:,1]=1050-p[:,1]
  return p,edges,faces,rest,lines
 def arr(v,typ):return wp.array(np.asarray(v),dtype=typ,device='cpu')
 pos=arr(pts,wp.vec3);prior=arr(pts,wp.vec3);pins=arr(fixed,wp.int32)
 np.random.default_rng(9).shuffle(edges);e=np.array(edges)
 ij=arr(e[:,:2].astype('i'),wp.vec2i);rest=arr(e[:,2:].astype('f'),wp.vec2)
 for _ in range(80):
  wp.launch(move,len(pts),inputs=[pos,prior,pins],device='cpu')
  for k in range(7):wp.launch(project,1,inputs=[pos,ij,rest,pins],device='cpu')
 p=pos.numpy();main=e[e[:,3]>.9]
 strain=abs(np.linalg.norm(p[main[:,0].astype(int)]-p[main[:,1].astype(int)],axis=1)/main[:,2]-1)
 return dict(lower=True,waist=waist,panels=list(panels),vertices=p.round(3).tolist(),faces=np.array(faces).tolist(),seams=[s.tolist() for s in lines],center=[],stats=dict(nodes=len(p),inside=0,strain=round(float(np.percentile(strain,95)*100),2)))
