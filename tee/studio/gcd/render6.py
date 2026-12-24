import numpy as np,re
from pathlib import Path
from PIL import Image,ImageDraw
from concurrent.futures import ProcessPoolExecutor
Path('views6').mkdir(exist_ok=True)
def render(path):
 if Path('views6/'+path.stem+'-3.png').exists():return
 head,raw=path.read_bytes().split(b'end_header\n',1)
 n=int(re.search(rb'element vertex (\d+)',head)[1])
 vertices=np.frombuffer(raw,dtype='3f,2d',count=n)['f0']
 faces=np.frombuffer(raw,dtype='u1,3i',offset=n*28)['f1']
 verts=vertices-(vertices.min(0)+vertices.max(0))/2
 verts*=218/np.ptp(verts,axis=0).max()
 for i,(x,z,d) in enumerate([(0,2,1),(0,2,-1),(2,0,1),(2,0,-1)]):
  p=np.c_[120+d*verts[:,x],120-verts[:,1],verts[:,z]*d]
  tri=p[faces];norm=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0])
  norm/=np.maximum(np.linalg.norm(norm,axis=1,keepdims=True),1e-6)
  light=np.clip(70+65*(norm@[-.35,-.5,.78])*np.sign(norm[:,2]),38,133).astype(int)
  im=Image.new('L',(240,240),255);draw=ImageDraw.Draw(im)
  order=np.argsort(tri[:,:,2].mean(1))
  for poly,c in zip(tri[order,:,:2].reshape(-1,6).tolist(),light[order].tolist()):draw.polygon(poly,c)
  im.save('views6/'+path.stem+f'-{i}.png')
if __name__=='__main__':
 with ProcessPoolExecutor(5) as pool:list(pool.map(render,sorted(Path('raw6').glob('*.ply'))))
