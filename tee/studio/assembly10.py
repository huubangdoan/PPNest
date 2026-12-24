"""Seam graph assembler. All solver coordinates are millimetres, Y up."""
from pathlib import Path
from functools import lru_cache
import numpy as np
from scipy.spatial import Delaunay
from outline11 import place
from scipy.sparse import coo_matrix
from matplotlib.path import Path as Polygon
import warp as wp
import json
from score10 import edges
from fit9.drape import project

@lru_cache
def avatar(mannequin='female'):
 if mannequin not in ('male','female'):raise ValueError('Choose a male or female mannequin.')
 base=Path('../../GarmentCode/assets/bodies')
 lines=(base/(mannequin[0]+'_smpl_average_A40.obj')).read_text().splitlines()
 points=np.array([s.split()[1:4] for s in lines if s.startswith('v ')],float)*1000
 faces=[]
 for s in lines:
  if s.startswith('f '):
   ids=[int(x.split('/')[0])-1 for x in s.split()[1:]]
   for j in range(1,len(ids)-1):faces.append([ids[0],ids[j],ids[j+1]])
 # Derive soft weights from the provided semantic segmentation by diffusion over mesh adjacency.
 segments=json.loads((base/'smpl_vert_segmentation.json').read_text())
 parents={'hips':None,'spine':'hips','spine1':'spine','spine2':'spine1','neck':'spine2','head':'neck'}
 for side in ('left','right'):
  for start,chain in [('hips',['UpLeg','Leg','Foot','ToeBase']),('spine2',['Shoulder','Arm','ForeArm','Hand','HandIndex1'])]:
   for suffix in chain:
    parents[side+suffix]=start;start=side+suffix
 bones=list(parents);w=np.zeros((len(points),len(bones)));joints=[]
 for i,name in enumerate(bones):
  rows=segments[name];w[rows,i]=1.
  center=points[rows].mean(0);par=parents[name]
  if par:
   other=points[segments[par]].mean(0)
   center=points[rows][np.argsort(np.linalg.norm(points[rows]-other,axis=1))[:12]].mean(0)
  joints.append(dict(name=name,parent=bones.index(par) if par else -1,pos=center.tolist()))
 tri=np.array(faces);src=tri.ravel();dst=np.roll(tri,1,axis=1).ravel()
 A=coo_matrix((np.ones(len(src)),(src,dst)),shape=(len(points),len(points))).tocsr()
 for _ in range(4):w=(A@w+2*w)/(A.sum(1).A+2)
 ids=w.argsort(1)[:,-4:];weights=np.take_along_axis(w,ids,axis=1)
 weights/=np.maximum(weights.sum(1,keepdims=True),1e-10)
 return dict(mannequin=mannequin,points=points.round(3).tolist(),faces=faces,bones=joints,ids=ids.tolist(),weights=weights.round(6).tolist())

def measure(path):return np.linalg.norm(np.diff(path,axis=0),axis=1).sum()
def resample(path,n):
 d=np.r_[0,np.cumsum(np.linalg.norm(np.diff(path,axis=0),axis=1))]
 return np.stack([np.interp(np.linspace(0,d[-1],n+1),d,v) for v in path.T],axis=1)

def read(d):
 panels=d['pattern']['panels'];units=float(d.get('properties',{}).get('units_in_meter',100))
 if not 0<units<=10000 or not 1<=len(panels)<=160:raise ValueError('Invalid units or panel count')
 if d.get('properties',{}).get('curvature_coords','relative')!='relative':raise ValueError('Expected relative curve controls')
 scale=1000/units
 paths={k:edges(p,scale) for k,p in panels.items()}
 if sum(map(len,paths.values()))>2200:raise ValueError('Too many edges')
 for k,e in paths.items():
  if not e or any(not np.isfinite(a).all() or measure(a)>50000 for a in e):raise ValueError('Invalid edge')
  if any(np.linalg.norm(a[0]-e[i-1][-1])>.05 for i,a in enumerate(e)):raise ValueError('Panel boundary must be ordered and closed')
 return paths,scale

def parse(d,paths):
 used=set();links=[]
 for s in d['pattern'].get('stitches',[]):
  pair=[]
  for end in s[:2]:
   k,i=end['panel'],end['edge']
   if k not in paths or not 0<=i<len(paths[k]) or (k,i) in used:raise ValueError('Repeated or invalid stitch endpoint')
   used.add((k,i));pair.append((k,i))
  links.append((*pair,len(s)<3 or s[2]!='right_wrong'))
 return links,used

def infer(paths,locked,openings):
 # Only local 2D coordinates enter this stage. No class, placement or source labels.
 meta={};boxes={};sides={}
 for k,outline in paths.items():
  values=np.vstack(outline);low=values.min(0);high=values.max(0);size=high-low
  boxes[k]=size
  for i,curve in enumerate(outline):
   mid=(curve[0]+curve[-1])/2;normalized=(mid-low)/np.maximum(size,.001)
   v=curve[-1]-curve[0];L=measure(curve);straight=np.linalg.norm(v)/max(.01,L)
   if (k,i) in locked|openings or L<15:continue
   x,y=normalized;dx,dy=np.abs(v)/max(.1,L)
   # Exclude interior cutouts and curved openings unless explicitly stitched.
   role='unknown'
   if dy>.65 and abs(x-.5)>.32 and straight>.93:role='side'
   elif dx>.7 and y>.84 and .15<abs(x-.5)<.46 and straight>.98:role='slope'
   elif dx>.85 and abs(x-.5)<.13 and abs(y-.5)>.43 and straight>.985:role='border'
   if role!='unknown':meta[k,i]=(L,role,normalized,v)
 choices={a:[] for a in meta}
 for a,(L,role,m,v) in meta.items():
  for b,(length,other,n,w) in meta.items():
   if a[0]==b[0] or role!=other:continue
   rel=abs(L-length)/max(L,length)
   if rel>.12:continue
   if role=='border':
    if m[1]*.5+n[1]*.5<.4 or abs(m[1]-n[1])<.8:continue
    # Preserve unattached horizontal hems. Require a second complementary join.
    if not any(x[0]!=a[0] and r=='border' and abs(z[1]-m[1])<.1 and abs(l-L)<.12*L for x,(l,r,z,_) in meta.items()):continue
    cost=rel
   else:
    dim=abs(boxes[a[0]]-boxes[b[0]])/np.maximum(1,np.maximum(boxes[a[0]],boxes[b[0]]))
    if max(dim)>.22:continue
    cost=rel+.15*sum(dim)+.18*abs(n[0]+m[0]-1)+.1*abs(n[1]-m[1])
   choices[a].append((float(cost),b))
 for c in choices.values():c.sort()
 guessed=[];ambiguous=[];taken=set()
 for a,c in choices.items():
  if not c or a in taken:continue
  loss,b=c[0]
  if b in taken:continue
  if not choices[b] or loss>.105 or choices[b][0][1]!=a or any(len(q)>1 and q[1][0]-q[0][0]<.012 for q in [c,choices[b]]):
   ambiguous.append([a,b]);continue
  guessed.append((a,b,True));taken.update([a,b])
 return guessed,ambiguous

def graph(d,blind=False):
 paths,scale=read(d)
 explicit,used=([],set()) if blind else parse(d,paths)
 openings={(k,i) for k,p in d['pattern']['panels'].items() for i,e in enumerate(p['edges']) if e.get('open') or e.get('opening')}
 if openings&used:raise ValueError('An edge is marked both open and sewn.')
 guessed,ambiguous=infer(paths,used,openings) if blind or 'stitches' not in d['pattern'] or d.get('infer_missing') else ([],[])
 if blind or 'stitches' not in d['pattern'] or d.get('infer_missing'):
  # Prefer strong unambiguous mirrored matches when they explain nearly all eligible edges.
  if ambiguous or 2*len(guessed)<.8*(sum(map(len,paths.values()))-len(used|openings)):
   from seams10 import suggest
   guessed,ambiguous=suggest(paths,used|openings)
 return paths,scale,explicit,guessed,ambiguous

def audit(d):
 paths,_,_,pred,amb=graph(d,True)
 truth,_=parse(d,paths)
 pairs=lambda links:{frozenset((a,b)) for a,b,_ in links}
 matches=len(pairs(truth)&pairs(pred))
 return dict(expected=len(truth),suggested=len(pred),correct=matches,ambiguous=amb,links=pred)

@wp.kernel
def fall(x:wp.array(dtype=wp.vec3),prev:wp.array(dtype=wp.vec3),pins:wp.array(dtype=int)):
 i=wp.tid()
 p=x[i]
 if pins[i]==0:
  x[i]=p+(p-prev[i])*0.92+wp.vec3(0.,-.22,0.)
 prev[i]=p

@wp.kernel
def collide(x:wp.array(dtype=wp.vec3),prev:wp.array(dtype=wp.vec3),body:wp.uint64,gap:float,inside:wp.array(dtype=int)):
 i=wp.tid()
 p=x[i]
 q=wp.mesh_query_point_sign_normal(body,p,200.)
 inside[i]=0
 if q.result:
  b=wp.mesh_eval_position(body,q.face,q.u,q.v)
  v=p-b
  d=wp.length(v)*q.sign
  if d<0.:
   inside[i]=1
  if d<gap:
   norm=wp.normalize(v)*q.sign
   if wp.abs(d)<0.0001:
    norm=wp.mesh_eval_face_normal(body,q.face)
   x[i]=b+gap*norm
   prev[i]=x[i]-.35*(p-prev[i])

@lru_cache
def collider():
 a=avatar()
 return wp.Mesh(points=wp.array(a['points'],dtype=wp.vec3,device='cpu'),indices=wp.array(np.array(a['faces'],dtype=np.int32).ravel(),dtype=int,device='cpu'))

def mesh_for(body):
 return wp.Mesh(points=wp.array(body['points'],dtype=wp.vec3,device='cpu'),indices=wp.array(np.array(body['faces'],dtype=np.int32).ravel(),dtype=int,device='cpu'))

def penetration(points,mesh):
 x=wp.array(points,dtype=wp.vec3,device='cpu')
 flags=wp.zeros(len(points),dtype=int,device='cpu')
 wp.launch(collide,len(points),inputs=[x,x,mesh.id,0.,flags],device='cpu')
 return int(flags.numpy().sum())

def cloth(points,links,pins,mesh):
 arr=lambda a,t:wp.array(np.asarray(a),dtype=t,device='cpu')
 x=arr(points,wp.vec3);prev=arr(points,wp.vec3)
 flags=arr(pins,wp.int32);inside=wp.zeros(len(points),dtype=int,device='cpu')
 e=np.array(links);np.random.default_rng(93).shuffle(e)
 ij=arr(e[:,:2].astype('i'),wp.vec2i);params=arr(e[:,2:].astype('f'),wp.vec2)
 def contact(gap):wp.launch(collide,len(points),inputs=[x,prev,mesh.id,gap,inside],device='cpu')
 for _ in range(3):contact(7.)
 for step in range(115):
  wp.launch(fall,len(points),inputs=[x,prev,flags],device='cpu')
  for j in range(7):
   wp.launch(project,1,inputs=[x,ij,params,flags],device='cpu')
   if j in (2,6):contact(6.)
 for _ in range(4):contact(6.)
 contact(0.)
 p=x.numpy().copy()
 if not np.isfinite(p).all():raise ValueError('Unstable simulation')
 main=e[e[:,3]>.7];err=np.linalg.norm(p[main[:,0].astype(int)]-p[main[:,1].astype(int)],axis=1)/main[:,2]-1
 return p,int(inside.numpy().sum()),round(float(np.percentile(abs(err),95)*100),2)

@wp.kernel
def drift(x:wp.array(dtype=wp.vec3),prev:wp.array(dtype=wp.vec3),pins:wp.array(dtype=int),g:float):
 i=wp.tid()
 p=x[i]
 if pins[i]==0:
  x[i]=p+(p-prev[i])*0.86+wp.vec3(0.,-g,0.)
 prev[i]=p

def shoulders(p,lines,body):
 """Seat shoulder seams on the body before draping. Returns the raised points and held seam nodes."""
 top=p[:,1].max();held=[]
 for line in lines:
  q=p[line];span=np.ptp(q,axis=0)
  # Roughly horizontal seams near the top, away from the arms and collar.
  if q[:,1].mean()>top-130 and span[0]>25 and span[1]<1.2*span[0] and 50<abs(q[:,0].mean())<200 and abs(q[:,2].mean())<90:held.append(np.array(line))
 sides={np.sign(p[l][:,0].mean()) for l in held}
 if sides!={-1.,1.}:return p,None
 v=np.array(body['points']);v=v[(abs(v[:,0])>60)&(abs(v[:,0])<240)&(v[:,1]<.86*v[:,1].max())] # shoulders only, no head
 nodes=np.unique(np.concatenate(held));lift=[]
 for i in nodes:
  near=v[abs(v[:,0]-p[i,0])<14]
  if abs(p[i,0])>70 and len(near):lift.append(near[:,1].max()+10-p[i,1])
 p=p.copy();p[:,1]+=float(np.clip(max(lift,default=0.),-220,220))
 # Centre the seam over the crest of each shoulder.
 for i in nodes:
  near=v[abs(v[:,0]-p[i,0])<14]
  if len(near):p[i,2]=near[near[:,1].argmax(),2]
 return p,nodes

def pose(points,links,pins,mesh,faces,seat=None):
 """Display drape: settle on the body first, then hang from the shoulders or waist.

 The top band is held, so this shows the garment and does not test its fit.
 """
 arr=lambda a,t:wp.array(np.asarray(a),dtype=t,device='cpu')
 x=arr(points,wp.vec3);prev=arr(points,wp.vec3);inside=wp.zeros(len(points),dtype=int,device='cpu')
 e=np.array(links);np.random.default_rng(93).shuffle(e)
 ij=arr(e[:,:2].astype('i'),wp.vec2i);params=arr(e[:,2:].astype('f'),wp.vec2)
 pins=np.array(pins).copy()
 if seat is not None:pins[seat]=1
 flags=arr(pins,wp.int32)
 def contact(gap):wp.launch(collide,len(points),inputs=[x,prev,mesh.id,gap,inside],device='cpu')
 def run(steps,g):
  for _ in range(steps):
   wp.launch(drift,len(points),inputs=[x,prev,flags,g],device='cpu')
   for j in range(8):
    wp.launch(project,1,inputs=[x,ij,params,flags],device='cpu')
    if j in (3,7):contact(9.)
 for _ in range(3):contact(9.)
 run(55,0.)
 p=x.numpy();held=pins.copy()
 if seat is None:held[p[:,1]>p[:,1].max()-45]=1
 flags=arr(held,wp.int32);prev=arr(p.copy(),wp.vec3)
 run(90,.16)
 # Coarse triangles can cut across the skin between clear corners. Lift those corners.
 p=x.numpy().copy();f=np.asarray(faces)
 bary=np.array([[1,1,1],[1,1,0],[0,1,1],[1,0,1],[4,1,1],[1,4,1],[1,1,4]],float);bary/=bary.sum(1)[:,None]
 for _ in range(14):
  q=np.einsum('kc,fcd->kfd',bary,p[f]).reshape(-1,3)
  s=arr(q,wp.vec3);flag=wp.zeros(len(q),dtype=int,device='cpu')
  wp.launch(collide,len(q),inputs=[s,arr(q,wp.vec3),mesh.id,2.,flag],device='cpu')
  move=(s.numpy()-q).reshape(len(bary),len(f),3)
  if not np.linalg.norm(move,axis=2).max()>.05:break
  total=np.zeros_like(p);weight=np.zeros(len(p))
  for b,m in zip(bary,move):
   hit=np.linalg.norm(m,axis=1)>.01
   for c in range(3):
    np.add.at(total,f[hit,c],m[hit]*b[c]);np.add.at(weight,f[hit,c],b[c]**2)
  p+=total/np.maximum(weight,1e-9)[:,None]
 if not np.isfinite(p).all():raise ValueError('Unstable simulation')
 main=e[e[:,3]>.7];err=np.linalg.norm(p[main[:,0].astype(int)]-p[main[:,1].astype(int)],axis=1)/main[:,2]-1
 return p,penetration(p,mesh),round(float(np.percentile(abs(err),95)*100),2)

def arrange(paths,links):
 # Estimate relative heights and front/back parity from opposing sewn edges.
 ext={k:np.vstack(v) for k,v in paths.items()}
 loc={}
 for start in paths:
  if start in loc:continue
  loc[start]=(1,0.)
  for _ in range(len(paths)):
   count=len(loc)
   for a,b,_ in links:
    if b[0] in loc:a,b=b,a
    if a[0] not in loc or b[0] in loc:continue
    s,y=loc[a[0]];v=paths[a[0]][a[1]];u=paths[b[0]][b[1]]
    above=abs(v[:,0].ptp() if hasattr(v[:,0],'ptp') else np.ptp(v[:,0]))>.65*np.ptp(ext[a[0]][:,0])
    loc[b[0]]=(s if above else -s,y+(np.mean(v[:,1])-np.mean(u[:,1])) if above else y+ext[a[0]][:,1].max()-ext[b[0]][:,1].max())
   if len(loc)==count:break
 top=max(loc[k][1]+v[:,1].max() for k,v in ext.items())
 return {k:(s,y+1415-top,(ext[k][:,0].min()+ext[k][:,0].max())/2) for k,(s,y) in loc.items()}

def constrain_outline(uv,n,tri):
 # Recover missing polygon edges by flipping crossing interior diagonals.
 # Boundary samples remain fixed, including both sides of a narrow dart.
 def area(a,b,c):
  u,v=uv[b]-uv[a],uv[c]-uv[a]
  return u[0]*v[1]-u[1]*v[0]
 def crosses(a,b,c,d):
  return area(a,b,c)*area(a,b,d)<-1e-9 and area(c,d,a)*area(c,d,b)<-1e-9
 edges={}
 def update(i,add):
  a,b,c=tri[i]
  for u,v,w in ((a,b,c),(b,c,a),(c,a,b)):
   key=(min(u,v),max(u,v))
   if add:edges.setdefault(key,{})[i]=w
   else:
    del edges[key][i]
    if not edges[key]:del edges[key]
 for i in range(len(tri)):update(i,True)
 locked=set()
 for a in range(n):
  b=(a+1)%n
  key=min(a,b),max(a,b)
  if key not in edges:
   for _ in range(64):
    if key in edges:break
    for (u,v),adj in edges.items():
     if len(adj)!=2 or (u,v) in locked or not crosses(a,b,u,v):continue
     (i,c),(j,d)=adj.items()
     if not crosses(u,v,c,d) or crosses(a,b,c,d):continue
     update(i,False);update(j,False)
     for k,w in [(i,u),(j,v)]:
      tri[k]=(c,d,w) if area(c,d,w)>0 else (d,c,w)
      update(k,True)
     break
    else:break
   if key not in edges:raise ValueError('Cannot trace a panel boundary. Check crossing edges and dart tips.')
  locked.add(key)
 return tri

def seam_bends(tris,rest,lines):
 # Unfold the two rest triangles around each shared stitch segment.
 # This gives the same soft bending resistance as inside a panel.
 sides={tuple(sorted((a,b))):[] for line in lines for a,b in zip(line,line[1:])}
 for tri,uv in zip(tris,rest):
  for i in range(3):
   a,b,c=tri[i],tri[i-2],tri[i-1]
   key=(min(a,b),max(a,b))
   if key not in sides or c in key:continue
   x,y,z=uv[i],uv[i-2],uv[i-1]
   if a>b:x,y=y,x
   edge=y-x
   L=np.linalg.norm(edge)
   if L<1e-6:continue
   u=np.dot(z-(x+y)*.5,edge)/L
   h=abs((z-x)@[-edge[1],edge[0]])/L
   sides[key].append((c,u,h,L))
 for pair in sides.values():
  if len(pair)!=2:continue
  (a,u,h,L),(b,v,g,M)=pair
  if a!=b and min(L,M)>.9*max(L,M):
   yield [a,b,np.hypot(u-v,h+g),.095]

def assemble(d,*,solver=None,studio_mode=False,spread=False,hold=False):
 from size10 import morph,diagnostics,forms
 if d.get('allowance_mm',0) and not d.get('seam_lines'):raise ValueError('Provide stitch-line coordinates. Cut edges with allowances cannot be sewn as seam lines.')
 form=d.get('mannequin','female')
 body,info=morph(avatar(form),d.get('profile',forms[form]['Regular']))
 collision=mesh_for(body)
 display={}
 if studio_mode:
  actual=collision.points.numpy()
  info['collisionDeltaMm']=float(np.abs(actual-body['points']).max())
  display['body']=dict(points=actual.tolist(),faces=body['faces'])
 paths,factor,explicit,recovered,uncertain=graph(d)
 seams=explicit+recovered
 if not seams:raise ValueError('No reliable seams. Supply stitches or mark matching edges before draping.')
 step=21.
 counts={(k,i):max(1,int(np.ceil(measure(path)/step))) for k,outline in paths.items() for i,path in enumerate(outline)}
 for a,b,_ in seams:counts[a]=counts[b]=max(counts[a],counts[b])
 if sum(counts.values())>8000:raise ValueError('Too many boundary nodes')
 loc=arrange(paths,seams)
 xyz=[];cuts={};faces=[];constraints=[];rest=[];pin=set()
 discarded=0
 placements=all('translation' in p for p in d['pattern']['panels'].values())
 for k,outline in paths.items():
  panel=d['pattern']['panels'][k];start=len(xyz)
  pieces=[resample(curve,counts[k,i])[:-1] for i,curve in enumerate(outline)]
  boundary=np.vstack(pieces);n=len(boundary);off=0
  for i,p in enumerate(pieces):
   cuts[k,i]=start+np.arange(off,off+len(p)+1)%n;off+=len(p)
   if panel['edges'][i].get('pinned'):pin.update(cuts[k,i])
  lo=boundary.min(0);hi=boundary.max(0)
  if np.prod(hi-lo)>8e6:raise ValueError('Panel too large')
  poly=Polygon(boundary)
  xy=np.mgrid[lo[0]+step*.45:hi[0]:step,lo[1]+step*.45:hi[1]:step].reshape(2,-1).T
  from scipy.spatial import cKDTree
  xy=xy[poly.contains_points(xy)&(cKDTree(boundary).query(xy)[0]>step*.38)]
  uv=np.vstack([boundary,xy])
  if len(uv)+start>24000:raise ValueError('Mesh budget exceeded')
  triangles=Delaunay(uv).simplices
  if studio_mode:triangles=constrain_outline(uv,n,triangles)
  triangles=triangles[poly.contains_points(uv[triangles].mean(1))]
  # Qhull can leave chains of collinear boundary samples as extra
  # triangles. Once bent, they become false flaps spanning the seam.
  a,b,c=uv[triangles].transpose(1,0,2)
  ab,ac=b-a,c-a
  valid=np.abs(ab[:,0]*ac[:,1]-ab[:,1]*ac[:,0])>1e-7
  discarded+=int((~valid).sum())
  triangles=triangles[valid]
  if placements:
   world=place(panel,uv,factor)
  else:
   side,y,x=loc[k];w=(uv[:,0]-x)*side
   world=np.c_[w,uv[:,1]+y,np.full(len(uv),side*195.)]
  world[:,1]+=(max(v[1] for v in body["points"])-1658)*.85
  xyz.extend(world);rest.extend(uv[triangles]);faces.extend(triangles+start)
  neighbors={}
  for tri in triangles:
   for u,v,w in [tri,tri[[1,2,0]],tri[[2,0,1]]]:
    key=tuple(sorted((u,v)))
    if key in neighbors:
     o=neighbors[key];constraints.append((o+start,w+start,np.linalg.norm(uv[o]-uv[w]),.095))
    else:
     neighbors[key]=w;constraints.append((u+start,v+start,np.linalg.norm(uv[u]-uv[v]),.92))
 # Join matching samples exactly. Retain rest lengths in the cut plane.
 parent=list(range(len(xyz)))
 def find(i):
  while parent[i]!=i:
   parent[i]=parent[parent[i]];i=parent[i]
  return i
 for a,b,reverse in seams:
  for u,v in zip(cuts[a],cuts[b][::-1 if reverse else 1]):parent[find(u)]=find(v)
 _,ids=np.unique([find(i) for i in range(len(xyz))],return_inverse=True)
 p=np.zeros((ids.max()+1,3));np.add.at(p,ids,xyz);p/=np.bincount(ids)[:,None]
 if spread:
  # Spread initial seam travel into neighbouring samples before projection.
  from scipy.sparse import diags
  from scipy.sparse.linalg import spsolve
  a,b=np.array([(a,b) for a,b,L,s in constraints if s>.7]).T
  W=coo_matrix((np.ones(len(a)),(a,b)),shape=(len(ids),len(ids))).tocsr()
  W=W+W.T
  moving=np.bincount(ids)[ids]>1
  # Solve a screened graph Laplacian with seam travel fixed. Only the
  # starting pose changes. The cut lengths and welded IDs stay identical.
  weights=np.where(moving,0.,1.)
  A=diags(weights)@(diags(W.sum(1).A1)-W)+diags(np.where(moving,1.,0.1))
  offset=spsolve(A.tocsc(),np.where(moving[:,None],p[ids]-xyz,0.))
  free=~moving
  if pin:free[list(pin)]=False
  p[ids[free]]+=offset[free]
 fixed=np.zeros(len(p),dtype=int)
 for i in pin:fixed[ids[i]]=1
 links=[[ids[a],ids[b],L,s] for a,b,L,s in constraints if ids[a]!=ids[b] and L>.001]
 if solver is not None:
  return solver(p,links,fixed,ids[np.array(faces)],[ids[cuts[a]].tolist() for a,b,_ in seams])
 lines=[ids[cuts[a]].tolist() for a,b,_ in seams]
 f=ids[np.array(faces)]
 if studio_mode:links.extend(seam_bends(f,rest,lines))
 seat=None
 if hold:p,seat=shoulders(p,lines,body)
 output,inside,strain=pose(p,links,fixed,collision,f,seat) if hold else cloth(p,links,fixed,collision)
 if studio_mode:
  residuals=[]
  for a,b,reverse in seams:
   left=output[ids[cuts[a]]]
   right=output[ids[cuts[b][::-1 if reverse else 1]]]
   residuals.extend(np.linalg.norm(left-right,axis=1))
  display['continuity']=dict(paired_samples=len(residuals),max_gap_mm=float(max(residuals,default=0)),discarded_flat_faces=discarded)
 samples=output[f]
 hits=penetration(np.vstack([samples.mean(1),((samples+np.roll(samples,1,axis=1))*.5).reshape(-1,3)]),collision)
 diagnostics(output,f,body,info,np.array(rest),links,explicit,uncertain)
 info['sampleHits']=hits
 info['pass']=bool(not hits and not inside and strain<=15 and not uncertain and all(a is None or a>=0 for a in info['ease']) and max(abs(np.array(info['target'])-info['measured']))<=1)
 return dict(**display,fit=info,vertices=output.round(2).tolist(),faces=f.tolist(),seams=lines,
  stats=dict(panels=len(paths),explicit=len(explicit),inferred=len(recovered),ambiguous=len(uncertain),inside=inside,strain=strain,placement='supplied' if placements else 'estimated',nodes=len(output)),
  inferred=recovered,uncertain=uncertain,sourceEdges=[(a,b,r) for a,b,r in seams])

def workspace(d):
 """Use the existing drafting engine's welded charts as a rest mesh."""
 from fit9.drape import drape
 from fit9.lower import lower
 from size10 import morph,profiles,diagnostics
 panels=d['pieces']
 low=any(p['id']=='Waistband' for p in panels)
 body,info=morph(avatar(),d.get('profile',profiles['Regular']))
 mesh=mesh_for(body)
 p,links,faces,rest,lines=(lower if low else drape)(panels,topology=True)
 p[:,1]+=(info['target'][0]*10-1658)*(.63 if low else .85)
 out,inside,strain=cloth(p,links,np.zeros(len(p),int),mesh)
 f=np.asarray(faces);samples=out[f]
 hits=penetration(np.vstack([samples.mean(1),((samples+np.roll(samples,1,axis=1))*.5).reshape(-1,3)]),mesh)
 diagnostics(out,f,body,info,np.array(rest),links,[],[])
 info['sampleHits']=hits
 info['pass']=bool(not hits and not inside and strain<=15 and all(a is None or a>=0 for a in info['ease']))
 return dict(avatar=body,fit=info,vertices=out.round(2).tolist(),faces=f.tolist(),seams=[list(map(int,s)) for s in lines],
  stats=dict(panels=sum(p['quantity'] for p in panels),explicit=0,inferred=0,ambiguous=0,inside=inside,strain=strain,placement='workspace charts',nodes=len(out)),sourceEdges=[],uncertain=[])
