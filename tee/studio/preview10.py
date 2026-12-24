"""Render the eight profile tests from profiles10.py, with identical camera scale."""
from assembly10 import avatar
from size10 import morph, profiles
from PIL import Image,ImageDraw,ImageFont
from pathlib import Path
import numpy as np
import json

page=Image.new('RGB',(2880,1160),'#eef2f4')
draw=ImageDraw.Draw(page)
def label(x,y,s,size,color='#203345'):
 draw.text((x,y),s,font=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',size),fill=color)
def render(v,f,c,x,y,sign):
 a=v[f]*[sign,1,sign]
 n=np.cross(a[:,1]-a[:,0],a[:,2]-a[:,0])
 n/=np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-8)
 n*=np.sign(n[:,2:3])
 rgb=np.clip(c*(.57+.46*np.maximum(0,n@[-.42,.52,.74]))[:,None],0,255).astype(int)
 xy=(a[:,:,:2]*[.221,-.221]+[x,y]).round().astype(int)
 for i in a[:,:,2].mean(1).argsort():
  draw.polygon(xy[i].flatten().tolist(),tuple(rgb[i]))
label(24,12,'FORMCUT    /    V10      •      Fixed sewing patterns on four body profiles      /      front and back',29)
for j,(name,target) in enumerate(profiles.items()):
 x=720*j
 label(x+16,64,name+'   ·   '+' / '.join(map(str,target))+' cm',21)
 body=morph(avatar(),target)[0]
 v=np.array(body['points']);f=np.array(body['faces'])
 colors=[]
 for i,(xx,yy,z) in enumerate(v):
  n=body['bones'][body['ids'][i][3]]['name']
  h=yy*1658/(10*target[0])
  hair=n=='head' and (h>1590+.14*z or z<20 and h>1490 or abs(xx)>65 and h>1520)
  colors.append([63,43,35] if hair else [204,148,117] if n in ['head','neck'] or 'Hand' in n else [62,74,91])
 for k in range(2):
  r=json.loads(Path('/tmp/fit'+str(bool(k))+name+'.json').read_text())
  y=105+k*500
  draw.rectangle((x+6,y,x+713,y+490),fill='white')
  ok=r['fit']['pass']
  label(x+18,y+10,('Bodice + skirt' if k else 'Continuous dress')+'    /    '+('PASS' if ok else 'FAIL'),21,'#117368' if ok else '#bb4528')
  cloth=np.array(r['faces'])
  c=np.vstack([np.array(colors)[f].mean(1),np.tile([43,161,157] if k else [70,118,198],(len(cloth),1))])
  for i,sign in enumerate([1,-1]):
   render(np.vstack([v,r['vertices']]),np.vstack([f,cloth+len(v)]),c,x+182+356*i,y+440,sign)
  label(x+16,y+452,'p95 strain '+str(r['stats']['strain'])+'%    •    inside nodes '+str(r['stats']['inside']),19)
label(18,1114,'Measurements in cm    /    height, bust, waist, hips, arm length      •      Burda examples      •      Prototype simulation',22)
page.save('bench10/dresses.png')
page.thumbnail((1080,600));page.save('/tmp/checkdress.png')
