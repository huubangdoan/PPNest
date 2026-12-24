from fitting8.sleeves import estimate
from vision8 import detect
from gcd.cnn import recognize as infer
from verify6 import verify,compare
import base64
from pair8 import package
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
import io,json,os,sys,threading
from pathlib import Path
import numpy as np
from PIL import Image,ImageOps
from scipy import ndimage as ndi
os.chdir(Path(__file__).parent)
sys.path.insert(0,str(Path('../../GarmentCode').resolve()))
import pygarment as pyg
db=[];sets={}
for f in sorted(next(Path.cwd().parents[1].glob('AAB*/data_repo/train')).glob('set*.json')):
 start=len(db)
 for p in json.load(open(f))['pieces']:db.append((f.stem,p))
 sets[f.stem]=slice(start,len(db))
N=128
def sample(p):
 x,y=np.array(p['vertices']).T
 z=np.r_[x+1j*y,x[0]+1j*y[0]]
 if np.sum((z[:-1].conj()*z[1:]).imag)<0:z=z[::-1]
 s=np.r_[0,np.cumsum(abs(np.diff(z)))]
 z=np.interp(np.arange(N)*s[-1]/N,s,z)
 return z-z.mean()
Z=np.array([sample(p) for _,p in db])
norm=lambda x:np.sqrt(np.sum(abs(x)**2,axis=-1))
L=norm(Z);F=np.fft.fft(Z/L[:,None])
def search(z):
 corr=np.fft.ifft(F*np.fft.fft(z/norm(z)).conj())
 shift=abs(corr).argmax(1)
 c=corr[np.arange(len(db)),shift]
 err=np.sqrt(np.maximum(0,2-2*abs(c)))
 return err,shift,c
from templates import lower,blouse
from modular8 import draft_blouse
def measure(raw,kind):
 im=Image.open(io.BytesIO(raw))
 if im.width*im.height>24000000:raise ValueError('Image exceeds 24 megapixels.')
 im=ImageOps.exif_transpose(im).convert('RGBA');im.thumbnail((1800,1400))
 bg=Image.new('RGB',im.size,'white');bg.paste(im,mask=im.getchannel('A'))
 a=np.asarray(bg,dtype=float);h,w=a.shape[:2]
 color=np.median(a[:max(1,h//25)],axis=(0,1))
 labels,n=ndi.label(ndi.binary_closing(np.linalg.norm(a-color,axis=2)>65,iterations=2))
 widths=[];spans=[];waists=[];hems=[]
 for i in np.argsort(np.bincount(labels.ravel())[1:])[::-1][:8]+1:
  m=ndi.binary_fill_holes(labels==i);y,x=np.where(m);H=np.ptp(y)+1
  if H<h*.45 or len(y)<.04*h*w or not .22<np.ptp(x)/H<2.6:continue
  width=np.median(m.sum(1)[y.min()+int(.53*H):y.min()+int(.79*H)])/H
  bottom=kind in ('trousers','shorts','skirt')
  def section(a,b):return float(np.median(m.sum(1)[y.min()+int(a*H):y.min()+int(b*H)])/H)
  if bottom:width=section(.15,.22)
  if .22<width<2.2:
   widths.append(width);spans.append(np.ptp(x)/H)
   waists.append(section(.03,.08));hems.append(section(.86,.93))
 if not widths:raise ValueError('No clear garment silhouette. Try a contrasting plain background with the entire shirt visible.')
 return dict(waist=float(np.mean(waists)),hem=float(np.mean(hems)),width=float(np.mean(widths)),span=float(np.mean(spans)),views=len(widths))
def draft(d):
 kind=d.get('kind','tee')
 dims=list(map(float,d['dims']))
 if not all(10<=x<=3000 for x in dims) or not 200<=dims[0]<=1400:raise ValueError('Check millimetre inputs. Length must be 200–1400 mm.')
 if kind in ('trousers','shorts','skirt'):return lower(kind,dims)
 if kind=='blouse' and d.get('options'):return draft_blouse(dims,d['options'])
 if kind=='blouse':return blouse(dims,tee)
 return tee(d)
def tee(d):
 H,W,S,neck=map(float,d['dims'])
 if not (250<=H<=1300 and .32*H<W<1.2*H and .12*H<S<1.3*H and 50<neck<.82*W):raise ValueError('Check the dimensions. Neck width must be below 82% of chest width.')
 half=W;hem=W*1.005;t=np.linspace(0,np.pi,401)
 def curve(a,b,c):
  t=np.linspace(0,1,25)[:,None]
  return (1-t)**2*np.array(a)+2*t*(1-t)*np.array(b)+t*t*np.array(c)
 def length(p):return np.linalg.norm(np.diff(p,axis=0),axis=1).sum()
 arm=curve([W*.536,H*.087],[W*.43,H*.27],[half/2,H*.379])
 def body(drop):
  right=np.vstack(([neck/2,0],arm,[hem/2,H]))
  return np.vstack((right,right[::-1]*[-1,1],np.c_[-neck/2*np.cos(t[8:-1:8]),drop*np.sin(t[8:-1:8])]))
 def cap(x):
  u=np.linspace(0,1,51)
  return np.c_[x*u,min(.186*H,.61*S)*(1-np.cos(np.pi*u))/2]
 lo,hi=0,H
 for _ in range(40):
  x=(lo+hi)/2
  if length(cap(x))<length(arm):lo=x
  else:hi=x
 long=S>.65*H
 depth=round(H*.055) if long else 0
 r=np.vstack((cap(x),[x*.85 if not long else W*.26,S-depth]))
 sleeve=np.vstack((r,r[:0:-1]*[-1,1]))
 panels={}
 for name,p in [('Front',body(neck*.598)),('Back',body(neck*.168)),('Sleeve',sleeve)]:
  panel=pyg.Panel(name)
  panel.edges=pyg.EdgeSeqFactory.from_verts(*(p/10).tolist(),loop=True)
  v=np.array(panel.assembly().pattern['panels'][name]['vertices'])*10
  panels[name]=v-v.min(0)
 out=[dict(id=k,quantity=2 if k=='Sleeve' else 1,vertices=v.round(3).tolist()) for k,v in panels.items()]
 from templates import rect
 if long:out.append(rect('Cuff',W*.47,depth*2,2))
 v=panels['Front']
 necklen=sum(np.linalg.norm(np.diff(np.vstack([a[53:],a[0]]),axis=0),axis=1).sum() for a in [v,panels['Back']])
 out.append(rect('Stand',necklen,19,1))
 return out
def matches(data):
 p=data['piece'];z=sample(p);err,shift,c=search(z);scale=norm(z)/L
 keep=np.ones(len(db),bool)
 if data['size']:keep=(scale>=.8)&(scale<=1.2)
 if data['quantity']:keep &= np.array([m['quantity']>=p['quantity'] for _,m in db])
 ids=np.flatnonzero(keep);out=[]
 for i in ids[err[ids].argsort()[:30]]:
  name,m=db[i];v=np.roll(Z[i],-shift[i])*scale[i]*np.exp(-1j*np.angle(c[i]))
  out.append(dict(name=name,**m,score=round(float(100*(1-err[i])),2),scale=round(float(scale[i]),3),overlay=np.c_[v.real,v.imag].round(2).tolist()))
 return dict(total=len(ids),results=out,query=np.c_[z.real,z.imag].tolist())
from fit9.drape import simulate
from fit9.compare import targets,optimize
from functools import lru_cache
@lru_cache(maxsize=8)
def sewn(raw):
 d=json.loads(raw)
 panels=draft(d)
 if d.get('pieces')!=panels:raise ValueError('Draft changed. Apply the measurements again.')
 return simulate(d['pieces'])
assets={p.name:p for p in Path("sew/package").rglob("*.js")}
assets["view.js"]=Path("fit9/view.js")
lock=threading.Lock()
class Handler(BaseHTTPRequestHandler):
 def reply(self,data,kind='application/json',code=200):
  if not isinstance(data,bytes):data=json.dumps(data,allow_nan=False).encode()
  self.send_response(code);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
 def do_GET(self):
  if self.path=='/':self.reply(Path('v9.html').read_bytes(),'text/html; charset=utf-8')
  elif self.path=='/experiments':self.reply(Path('fit9/results.html').read_bytes(),'text/html; charset=utf-8')
  elif self.path=='/pink-blouse.html':self.reply(Path('sew/pink-blouse.html').read_bytes(),'text/html; charset=utf-8')
  elif self.path.startswith('/3d/') and self.path.split('/')[-1] in assets:self.reply(assets[self.path.split('/')[-1]].read_bytes(),'text/javascript')
  elif self.path=='/lab' :self.reply(Path('gcd/lab6.html').read_bytes(),'text/html; charset=utf-8')
  elif self.path=='/report':self.reply(Path('gcd/report6.json').read_bytes())
  elif self.path.startswith('/view/'):
   try:
    _,_,idx,view=self.path.split('/')
    name=json.loads(Path('gcd/report6.json').read_text())['test'][int(idx)]
    assert int(view) in range(4)
    self.reply(Path(f'gcd/views/{name}-{int(view)}.png').read_bytes(),'image/png')
   except (AssertionError,ValueError,IndexError):self.send_error(404)
  elif self.path=='/victorian.jpg':self.reply(Path('victorian.jpg').read_bytes(),'image/jpeg')
  elif self.path=='/green-tee.html':self.reply(Path('fitting8/green-tee.html').read_bytes(),'text/html; charset=utf-8')
  elif self.path=='/green.jpg':self.reply(Path('fitting8/green.jpg').read_bytes(),'image/jpeg')
  elif self.path=='/pink.png':self.reply(Path('pink.png').read_bytes(),'image/png')
  elif self.path=='/sample.png':self.reply(Path('sample.png').read_bytes(),'image/png')
  elif self.path=='/library':self.reply([dict(name=n,**m) for n,m in db])
  else:self.send_error(404)
 def refine(self,raw):
  self.send_response(200);self.send_header('Content-Type','application/x-ndjson');self.send_header('Cache-Control','no-store');self.end_headers()
  def send(obj):
   self.wfile.write((json.dumps(obj,allow_nan=False)+chr(10)).encode());self.wfile.flush()
  try:
   d=json.loads(raw)
   if not 1<=len(d['images'])<=6:raise ValueError('Attach 1–6 images of this garment.')
   refs=targets([(base64.b64decode(img['data'].split(',')[1],validate=True),img.get('angle')) for img in d['images']])
   config={key:d[key] for key in ['kind','dims','options']}
   with lock:
    if d['pieces']!=draft(config):raise ValueError('Workspace changed. Update the draft before comparing.')
    result=optimize(draft,config,refs,lambda r:send(dict(progress=r)),d['pieces'])
   send(dict(result=result))
  except (ConnectionError,BrokenPipeError):return
  except Exception as exc:send(dict(error=str(exc)))
 def do_POST(self):
  try:
   n=int(self.headers['Content-Length'])
   if n>90000000:raise ValueError('90 MB upload limit')
   raw=self.rfile.read(n)
   if self.path=='/refine':return self.refine(raw)
   with lock:
    if self.path=="/sew":return self.reply(sewn(raw))
    if self.path=="/verify":
     request=json.loads(raw);parts=request['pieces']
     photo=request.get('photo')
     overlap=compare(parts,base64.b64decode(photo.split(',')[1])) if photo else None
     return self.reply(dict(rows=verify(parts),overlap=overlap))
    if self.path=="/recognize":
     rows=json.loads(raw)
     ordered=sorted(rows,key=lambda r:r["features"]["aspect"],reverse=True)
     return self.reply(dict(components=infer(ordered),sleeves=estimate(ordered)))
    if self.path=="/detect":return self.reply(detect(raw))
    if self.path=="/pair":return self.reply(package(raw),"application/zip")
    if self.path=='/measure':result=measure(raw,self.headers.get('X-Garment','tee'))
    elif self.path=='/draft':result=draft(json.loads(raw))
    elif self.path=='/search':result=matches(json.loads(raw))
    else: return self.send_error(404)
   self.reply(result)
  except Exception as e:self.reply({'error':str(e)},code=400)
if __name__=='__main__':ThreadingHTTPServer(('127.0.0.1',8773),Handler).serve_forever()
