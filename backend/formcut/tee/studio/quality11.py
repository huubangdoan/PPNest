"""Assembly preflight and post-solve checks. Never alter the input sewing lines."""
from copy import deepcopy
import numpy as np
from outline11 import place
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from assembly10 import graph,measure,assemble

def inspect(source):
 if not isinstance(source,dict) or not isinstance(source.get('pattern',{}).get('panels'),dict):
  raise ValueError('Choose a GarmentCode JSON file with panels and sewing lines.')
 d=deepcopy(source)
 for key,panel in d['pattern']['panels'].items():
  if len(key)>100 or not key or not isinstance(panel,dict):raise ValueError('Invalid panel name or data.')
  if not panel.get('edges') or not panel.get('vertices'):raise ValueError('Each panel needs a closed outline.')
  if 'translation' in panel and len(panel['translation'])!=3:raise ValueError('Each placement needs three coordinates.')
 if 'profile' in d and (len(d['profile']) not in (5,6) or not np.isfinite(np.array(d['profile'],float)).all()):raise ValueError('Check all body measurements.')
 paths,scale,explicit,auto,uncertain=graph(d)
 panels=d['pattern']['panels']
 links=explicit+auto
 errors=[];notes=[]
 if d.get('allowance_mm',0) and not d.get('seam_lines'):errors.append('Provide sewing lines, excluding seam allowances.')
 groups={k:{k} for k in panels};linked=set()
 placed=all('translation' in p for p in panels.values())
 if any('translation' in p for p in panels.values()) and not placed:errors.append('Some panels lack placement. Supply all placements or omit them together.')
 world={}
 for k,v in paths.items():
  if any(measure(e)<.01 for e in v):errors.append('A boundary has zero length. Check duplicate vertices.')
  if not placed:continue
  p=panels[k];t=np.asarray(p['translation'],float)*scale
  if t.shape!=(3,) or not np.isfinite(t).all():raise ValueError('Invalid panel translation.')
  world[k]=[place(p,e[[0,-1]],scale) for e in v]
 keys=list(paths);equations=[];offsets=[];bad=[];twisted=[]
 for a,b,reverse in links:
  k,i=a;l,j=b
  if k==l:continue
  group=groups[k]|groups[l]
  for u in group:groups[u]=group
  linked.update((k,l))
  la,lb=measure(paths[k][i]),measure(paths[l][j])
  if max(la,lb)>2.25*max(min(la,lb),1) and abs(la-lb)>45:bad.append([a,b])
  if placed:
   x=world[k][i];y=world[l][j][::-1 if reverse else 1]
   # Compare oriented tangents independently of the initial front/back spacing.
   dx=x[1]-x[0];dy=y[1]-y[0]
   if min(la,lb)>60 and dx@dy<-.65*la*lb:twisted.append([a,b])
   if min(la,lb)>30 and abs(x[:,1].mean()-y[:,1].mean())<180:
    row=np.zeros(len(keys));row[keys.index(k)]=1;row[keys.index(l)]=-1
    equations.append(row);offsets.append(y[:,1].mean()-x[:,1].mean())
 components=sorted({tuple(sorted(g)) for g in groups.values()},key=lambda g:(-len(g),g))
 detached=sorted(set(panels)-linked) if len(panels)>1 else []
 if not links:errors.append('No reliable joins. Add another view or import a pattern with stitches.')
 if len(components)>1:errors.append(f'The pattern separates into {len(components)} groups. {len(detached)} pieces have no joins to another piece. Check the seams between groups.')
 if twisted:errors.append(f'Conflicting seam directions ({len(twisted)}). Check edge order and panel rotation.')
 if bad:errors.append(f'{len(bad)} paired edges differ greatly in length. Confirm gathering or correct the joins.')
 if uncertain:errors.append('Some joins are ambiguous. Confirm the intended seams and openings in the sewing file.')
 if placed:
  points=np.vstack([e for arr in world.values() for e in arr])
  if np.ptp(points[:,1])<50 or np.ptp(points[:,1])>2400 or np.max(abs(points))>3200:errors.append('Panel placement is outside the fitting area. Check units and origin.')
 # Estimate small rigid vertical corrections from seam endpoints, anchored to original placements.
 shifts={}
 if equations and d.get('evidence') and not errors:
  A=np.array(equations)
  dy=np.linalg.solve(A.T@A+.5*np.eye(len(keys)),A.T@offsets).clip(-45,45)
  for k,t in zip(keys,dy):
   panels[k]['translation'][1]+=float(t/scale)
   shifts[k]=round(float(t),2)
 if placed and not errors:
  # Place the highest transverse seam over the shoulder plane before welding.
  heights=[]
  for (k,i),(l,j),_ in links:
   x,y=world[k][i],world[l][j]
   if x[:,2].mean()*y[:,2].mean()>=0:continue
   if min(np.ptp(x[:,0]),np.ptp(y[:,0]))<26:continue
   h=(x[:,1].mean()+y[:,1].mean())/2
   if 1200<h<1470 and max(abs(x[:,0].mean()),abs(y[:,0].mean()))<195:heights.append(h)
  if heights and max(heights)<1375:
   rise=min(155.,1390-max(heights))
   for k in panels:
    panels[k]['translation'][1]+=rise/scale
    shifts[k]=round(shifts.get(k,0)+rise,2)
 if not placed:notes.append('Placement estimated from joins.')
 return d,dict(issues=errors,notes=notes,groups=components,detached=detached,direction=twisted,length=bad,shift_mm=shifts,mm_per_unit=scale,seams=len(links),panels=len(paths))

def audit_surface(sim,p,f,report):
 # Propagate triangle winding through shared edges only. Do not join by proximity.
 from collections import defaultdict
 edges=defaultdict(list)
 for i,(x,y,z) in enumerate(f):
  for a,b in ((x,y),(y,z),(z,x)):
   edges[min(a,b),max(a,b)].append((i,a<b))
 adjacent=defaultdict(list)
 for sides in edges.values():
  if len(sides)!=2:continue
  (i,a),(j,b)=sides
  adjacent[i].append((j,a==b));adjacent[j].append((i,a==b))
 flip={};conflict=False;groups=0
 for i in range(len(f)):
  if i in flip:continue
  groups+=1;stack=[i];flip[i]=False
  while stack:
   j=stack.pop()
   for k,same in adjacent[j]:
    expected=flip[j]^same
    if k not in flip:flip[k]=expected;stack.append(k)
    elif flip[k]!=expected:conflict=True
 mask=np.array([flip[i] for i in range(len(f))])
 f[mask]=f[mask,::-1]
 joins=[(min(a,b),max(a,b)) for s in sim['seams'] for a,b in zip(s,s[1:])]
 invalid=sum(len(edges.get(e,()))!=2 for e in joins)
 a,b,c=p[f].transpose(1,0,2)
 normals=np.cross(b-a,c-a)
 lengths=np.linalg.norm(normals,axis=1)
 normals/=np.maximum(lengths,1e-12)[:,None]
 folds=0
 for e in joins:
  if len(edges.get(e,()))==2:
   (i,_),(j,_)=edges[e]
   folds+=int(normals[i]@normals[j]<-.99)
 report['continuity']=dict(sim['continuity'],segments=len(joins),unresolved=invalid,
  face_groups=groups,reoriented=int(mask.sum()),folded_segments=folds,
  coincident_vertices=len(p)-len(np.unique(p,axis=0)))
 if conflict or groups!=1 or invalid or any(len(side)>2 for side in edges.values()) or np.any(lengths<1e-7) or sim['continuity']['max_gap_mm']>.01:
  report['issues'].append('The surface has missing or overlapping joins. Check seam directions, duplicate edges and narrow corners in the pattern.')
 if folds:
  report['notes'].append('Some seams fold back on themselves. Inspect both sides before use.')
  sim['fit']['pass']=False

def crossing_pairs(p,f):
 # Strict interior intersections between non-neighbouring triangles.
 # Coplanar contact, edge touches and shared vertices do not trigger a retry.
 from scipy.spatial import cKDTree
 t=p[f];a,b,c=t.transpose(1,0,2)
 normals=np.cross(b-a,c-a)
 normals/=np.maximum(np.linalg.norm(normals,axis=1)[:,None],1e-12)
 center=t.mean(1);radius=np.linalg.norm(t-center[:,None],axis=2).max(1)
 lo=t.min(1);hi=t.max(1);tree=cKDTree(center)
 def cuts(i,j):
  x=t[i];v=np.roll(x,-1,axis=1)-x
  d=(v*normals[j,None]).sum(2)
  h=np.divide(((a[j,None]-x)*normals[j,None]).sum(2),d,out=np.zeros_like(d),where=abs(d)>1e-9)
  y=x+v*h[:,:,None];q=t[j]
  sides=np.cross((np.roll(q,-1,axis=1)-q)[:,None],y[:,:,None]-q[:,None])
  inside=(sides*normals[j,None,None]).sum(3)>1e-8
  return (inside.all(2)&(h>1e-8)&(h<1-1e-8)).any(1)
 total=0
 for start in range(0,len(t),128):
  # Query from the larger triangle to bound memory on irregular meshes.
  sl=slice(start,start+128)
  near=tree.query_ball_point(center[sl],2*radius[sl])
  i=np.repeat(np.arange(start,start+len(near)),[len(row) for row in near])
  j=np.concatenate(near)
  keep=((radius[i]>radius[j])|((radius[i]==radius[j])&(i<j)))
  keep&=((lo[i]<=hi[j])&(lo[j]<=hi[i])).all(1)
  i,j=i[keep],j[keep]
  keep=~(f[i,:,None]==f[j,None,:]).any((1,2))
  i,j=i[keep],j[keep]
  if len(i):total+=int((cuts(i,j)|cuts(j,i)).sum())
 return total

def generate(source):
 out=show(source);cut=(source.get('evidence') or {}).get('outline')
 if cut and out.get('fit') and 'front' in source['pattern']['panels'] and source['evidence']['structure']['category']!='Skirt':
  # The body slice also crosses the sleeves, so take chest room from the flat front and back.
  chest=np.array(source['pattern']['panels']['front']['vertices'])[[e['endpoints'][1] for e in source['pattern']['panels']['front']['edges'][:4]],0].max()
  sliced=out['fit']['ease'][0];out['fit']['ease'][0]=round(float(4*chest-out['fit']['target'][1]),1)
  # On a sleeveless top the slice runs through the open armholes and reads as too tight.
  if sliced is not None and sliced<0 and not source['evidence']['outline']['sleeves']:out['fit']['pass']=fits(out)
 return out

def fits(out):
 fit=out['fit'];seams=out['review'].get('continuity') or {}
 return bool('vertices' in out and not out['review'].get('preview_only') and not out['review']['issues'] and not fit['sampleHits'] and not out['stats']['inside'] and out['stats']['strain']<=15
  and not seams.get('crossing_pairs') and not seams.get('folded_segments') and all(v is None or v>=0 for v in fit['ease']))

def show(source):
 """Always show a garment whose seams close. Fit problems are notes, not blockers."""
 first=check_fit(source)
 if 'vertices' in first or not first.get('sim'):
  first.pop('sim',None);return first
 best=first
 for spread in (False,True):
  trial=solve(source,spread=spread,hold=True)
  if 'vertices' in trial or trial.get('sim') and len(trial['review']['issues'])<len(best['review']['issues']):best=trial
  if 'vertices' in trial:break
 sim=best.pop('sim',None)
 if 'vertices' not in best:best.update(sim)
 review=best['review'];review['preview_only']=True
 # Keep what the strict drape found, so the picture never reads as a passed fitting.
 review['warnings']=list(dict.fromkeys(review['issues']+first['review']['issues']));review['issues']=[]
 best['fit']['pass']=False
 return best

def check_fit(source):
 first=solve(source)
 if 'vertices' not in first:return first
 def count(result):
  n=crossing_pairs(np.asarray(result['vertices']),np.asarray(result['faces']))
  result['review']['continuity']['crossing_pairs']=n
  return n
 before=count(first)
 if not before:return first
 # Only retry demonstrated intersections. Re-run all original acceptance tests.
 second=solve(source,spread=True)
 if ('vertices' in second and not count(second) and
     (second['fit']['pass'] or not first['fit']['pass']) and
     second['review']['continuity']['folded_segments']<=first['review']['continuity']['folded_segments']):
  second['review']['continuity']['initial_crossing_pairs']=before
  return second
 first['fit']['pass']=False
 first['review']['notes'].append('Fabric crosses itself. Check panel placement and seam directions.')
 return first

def solve(source,spread=False,hold=False):
 d,report=inspect(source)
 if report['issues']:return dict(review=report)
 sim=assemble(d,studio_mode=True,spread=spread,hold=hold)
 st=sim['stats'];info=sim['fit'];errors=report['issues']
 p=np.asarray(sim['vertices']);f=np.asarray(sim['faces'])
 if not np.isfinite(p).all() or not len(f):raise ValueError('The simulation produced an invalid mesh.')
 # Welded darts can collapse a triangle. Exclude zero-area and duplicate faces.
 f=f[(np.diff(np.sort(f,axis=1),axis=1)>0).all(1)]
 _,unique=np.unique(np.sort(f,axis=1),axis=0,return_index=True)
 f=f[np.sort(unique)]
 if not len(f):raise ValueError('The joined panels have no usable faces.')
 audit_surface(sim,p,f,report)
 broken=bool(errors)
 sim['faces']=f.tolist()
 _,idx=np.unique(f,return_inverse=True);tri=idx.reshape(-1,3)
 a=tri.ravel();b=np.roll(tri,1,axis=1).ravel()
 n=connected_components(coo_matrix((np.ones(len(a)),(a,b))),directed=False,return_labels=False)
 report['mesh_groups']=int(n)
 # Large interior boundaries on an inferred garment can be holes even in a connected mesh.
 e,c=np.unique(np.sort(np.column_stack([f.ravel(),np.roll(f,1,axis=1).ravel()]),axis=1),axis=0,return_counts=True)
 boundary=e[c==1];u,v=boundary.T
 _,label=connected_components(coo_matrix((np.ones(len(u)),(u,v)),shape=(len(p),len(p))),directed=False)
 gaps=[]
 for group in set(label[u]):
  ring=p[np.unique(boundary[label[u]==group])]
  if np.ptp(ring,axis=0).max()<90:continue
  if ring[:,1].max()<p[:,1].max()-110 and ring[:,1].min()>p[:,1].min()+110:
   gaps.append(np.mean(ring,axis=0).round().tolist())
 report['unconfirmed_openings_mm']=gaps
 report['multi_face_edges']=int((c>2).sum())
 if d.get('evidence') and gaps and not any(e.get('open') or e.get('opening') for q in d['pattern']['panels'].values() for e in q['edges']):
  errors.append('There are large gaps within the garment. Check missing seams or mark intentional openings.')
 if d.get('evidence') and np.ptp(p[:,1])>350 and len(boundary) and np.ptp(p[np.unique(boundary),1])<np.ptp(p[:,1])*.5:
  errors.append('The boundaries are clustered on one end. Review the orientation of the pieces.')
 if n!=1:errors.append('The sewn surface has disconnected sections. Review the marked seams.')
 if st['inside'] or info['sampleHits']:errors.append('Fabric intersects the body. Check measurements and available room.')
 if st['strain']>25:errors.append('Excessive stretching distorts the pattern. Check paired edges and measurements.')
 if p[:,1].min()<-30 or p[:,1].max()>info['target'][0]*10+50 or np.abs(p[:,[0,2]]).max()>1080:errors.append('Fabric moved outside the body area. Check placement and support.')
 if p[:,1].max()-p[:,1].min()<50:errors.append('The cloth collapsed. Check the units and seam direction.')
 if any(v is not None and v < -30 for v in info['ease']):errors.append('A body section is largely uncovered. Check missing joins and the selected size.')
 if all('translation' in panel for panel in d['pattern']['panels'].values()):
  top=max(place(q,np.array(q['vertices'])*report['mm_per_unit'],report['mm_per_unit'])[:,1].max() for q in d['pattern']['panels'].values())
  drop=top+(info['target'][0]*10-1658)*.85-p[:,1].max()
  report['drop_mm']=round(float(drop),1)
  if drop>max(118,.15*np.ptp(p[:,1])):errors.append('The garment slipped down the body. Check upper support, openings and size.')
 shown=dict(vertices=sim['vertices'],faces=sim['faces'],seams=sim['seams'],body=sim['body'])
 # Torn, scattered or collapsed cloth has nothing useful to show.
 broken|=n!=1 or np.ptp(p[:,1])<50
 if errors:return dict(review=report,stats=st,fit=info,**({} if broken else dict(sim=shown)))
 return dict(review=report,stats=st,fit=info,vertices=sim['vertices'],faces=sim['faces'],seams=sim['seams'],body=sim['body'])


def supplement(source):
 # Preserve every existing join. Only suggest free edges, never intentional openings.
 from seams10 import suggest
 d=deepcopy(source)
 paths,scale,explicit,_,_=graph(d)
 reserved={end for a,b,_ in explicit for end in (a,b)}
 reserved.update((k,i) for k,p in d['pattern']['panels'].items()
                 for i,e in enumerate(p['edges']) if e.get('open') or e.get('opening'))
 pairs,ambiguous=suggest(paths,reserved)
 if not pairs:raise ValueError('No reliable extra joins. Add another view or use a corrected sewing file.')
 rows=d['pattern'].setdefault('stitches',[])
 for a,b,rev in pairs:
  rows.append([dict(panel=k,edge=i) for k,i in (a,b)]+([] if rev else ['right_wrong']))
 d.setdefault('evidence',{})['additional_pairs']=len(pairs)
 d['evidence']['uncertain_pairs']=len(ambiguous)
 return d
