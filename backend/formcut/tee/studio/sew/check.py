from PIL import Image,ImageDraw
import numpy as np,json
d=json.load(open('pink.json'))
p=np.array(d['vertices']);tris=p[np.array(d['faces'])]
r=np.array(d['body']);y=np.arange(len(r))*5-115
t=np.linspace(0,2*np.pi,80)
b=np.stack([r[:,0,None]*np.sin(t),y[:,None]+0*t,r[:,1,None]*np.cos(t)+r[:,2,None]],2)
a=np.stack([b[:-1,:-1],b[:-1,1:],b[1:,1:],b[1:,:-1]],2).reshape(-1,4,3)
im=Image.new('RGB',(1050,650),'#e4e7eb')
pen=ImageDraw.Draw(im)
for i,ang in enumerate([0,np.pi/2,np.pi]):
 co=np.cos(ang);si=np.sin(ang)
 cells=[]
 for f,c in [(tris,[244,192,177]),(a,[241,233,218])]:
  v=f@[[co,0,si],[0,1,0],[-si,0,co]]
  n=np.cross(v[:,1]-v[:,0],v[:,2]-v[:,0]);n*=np.sign(n[:,2:])
  br=np.clip(.65+.4*(n@[-.5,-.6,.7])/np.maximum(.01,np.linalg.norm(n,axis=1)),.2,1)
  for pts,l in zip(v,br):cells.append((pts[:,2].mean(),((pts[:,:2]*.74)+[175+i*350,93]).flatten().tolist(),tuple((l*np.array(c)).astype(int))))
 for _,ps,color in sorted(cells):pen.polygon(ps,color)
im.save('check.png')
