"""Freeze predictions from images before reading any reference sewing data."""
from predict11 import *
from PIL import ImageDraw
import csv,sys
from multiprocessing import get_context
def save(key,d):
 (root/'patterns'/f'{key}.json').write_text(json.dumps(d,allow_nan=False))
def freeze():
 ids=json.loads((dataset/'splits.json').read_text())['test']
 assert len(set(ids))==len(ids)==92 and not set(ids)&set(params()[0]['ids'])
 x=np.stack([load('test',gid) for gid in ids])
 thresholds=json.loads((root/'thresholds.json').read_text())
 for key,c in zip(ids,forward(x)):save(key,decode(c,*thresholds))
 if len(sys.argv)>1:
  im=Image.open(sys.argv[1])
  save('photo',decode(forward(pack([im,None,None,None])[None])[0],*thresholds))
def render(d,gid):
 from form11 import preview
 from fit9.compare import normalize,iou,overlay
 sim=preview(d)
 v=np.array(sim['vertices']);f=np.array(sim['faces']);results=[]
 for name,(col,sign) in zip(views,[(0,1),(0,-1),(2,1),(2,-1)]):
  a=normalize(Image.fromarray(np.asarray(Image.open(dataset/'test'/gid/(name+'.png')).convert('L'))<190))
  xy=np.column_stack([sign*v[:,col],v[:,1]])
  xy=(xy-xy.min(0))*(1300/max(1,np.ptp(xy,axis=0).max()))+4
  img=Image.new('L',(1310,1310));draw=ImageDraw.Draw(img)
  for t in xy[f].round().astype(int).reshape(-1,6).tolist():draw.polygon(t,255)
  b=normalize(img);results.append(dict(score=round(100*iou(a,b),3),image=overlay(a,b)))
 return results,sim['stats']
def evaluate(row):
 gid=row['id']
 d=json.loads((root/'patterns'/f'{gid}.json').read_text())
 ref=json.loads((dataset/'test'/gid/'pattern.json').read_text())
 A=flat(ref);B=flat(d);pattern,pairs=compare(A,B)
 correct,proposed,actual=metrics(ref,d)
 r=dict(id=gid,pattern10=row['pattern'],pattern11=pattern,visual10=row['visual'],predicted=len(B),original=len(A),correct=correct,proposed=proposed,actual=actual)
 try:
  scores,stats=render(d,gid)
  r['visual11']=round(sum(v['score'] for v in scores)/4,3)
 except Exception as exc:
  scores=[];stats=dict(error=str(exc));r['visual11']=None
 (root/'records'/f'{gid}.json').write_text(json.dumps(dict(**r,pairs=pairs,views=scores,stats=stats),allow_nan=False))
 print(gid,r['pattern11'],r['visual11'],stats.get('error',''),flush=True)
 return r
if __name__=='__main__':
 for folder in ['patterns','records']:(root/folder).mkdir(exist_ok=True)
 freeze()
 rows=json.loads(Path('bench10/index.json').read_text())
 assert {r['id'] for r in rows}==set(json.loads((dataset/'splits.json').read_text())['test'])
 with get_context('spawn').Pool(6) as pool:out=pool.map(evaluate,rows,chunksize=1)
 (root/'index.json').write_text(json.dumps(out))
 with (root/'results.csv').open('w') as f:
  w=csv.DictWriter(f,fieldnames=out[0]);w.writeheader();w.writerows(out)
