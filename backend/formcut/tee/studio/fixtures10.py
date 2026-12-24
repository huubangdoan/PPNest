import json
from pathlib import Path
def make(split):
 panels={};seams=[]
 def connect(k,i,l,j):
  seams.append([dict(panel=k,edge=i),dict(panel=l,edge=j)])
 for key,w,y,z in [('a',220,52,218),('b',207,14,-218)]:
  v=[[-w,0],[w,0],[235,191],[180,360],[78,395],[-78,395],[-180,360],[-235,191]]
  if not split:v=[[-307,-620],[307,-620]]+v[1:]+[v[0]]
  def add(name,u):
   e=[dict(endpoints=[i,(i+1)%len(u)]) for i in range(len(u))]
   panels[name]=dict(vertices=u,edges=e,translation=[0,1020,z],rotation=[0,0 if z>0 else 180,0])
   return e
  e=add(key,v);idx=4 if split else 5
  e[idx].update(curvature=dict(type='quadratic',params=[[.5,2*y/156]]),open=True)
  for i in [idx-2,idx+2]:e[i].update(open=True,curvature=dict(type='quadratic',params=[[.52,.14]]))
  if split:
   bottom=add(key+'2',[[-307,-620],[307,-620],[w,0],[-w,0]])
   bottom[0]['open']=True;connect(key,0,key+'2',2)
  else:e[0]['open']=True
 n=len(v)
 for i in ([1,3,5,7] if split else [1,2,4,6,8,9]):connect('a',i,'b',n-i)
 if split:
  for i in [1,3]:connect('a2',i,'b2',4-i)
 return dict(properties=dict(units_in_meter=1000),pattern=dict(panels=panels,stitches=seams))
if __name__=='__main__':
 for name,split in [('continuous',False),('joined',True)]:Path('bench10/'+name+'.json').write_text(json.dumps(make(split),indent=2))
