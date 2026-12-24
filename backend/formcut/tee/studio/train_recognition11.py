"""CPU pilot. Run from tee/studio. Reuse the saved weights when present."""
from recognition11 import *
from gcd.model import truth
import csv,json,hashlib
from collections import Counter
from copy import deepcopy
seed=1127
torch.set_num_threads(3);torch.manual_seed(seed)
torch.use_deterministic_algorithms(True)
ds=Path('gcd/split9')
rows=list(csv.DictReader((ds/'manifest.csv').open()))
parts=list(rows[0])[4:]
classes=sorted({r['category'] for r in rows if r['split']=='train'})
k=len(classes)
official={}
for name,paths in json.loads((root/'official-subset.json').read_text()).items():
  for path in paths:
   key=path.rstrip('/').split('/')[-1]
   if key in official:assert official[key]==name
   official[key]=name
groups={};seen={};samples=[];data=[];targets=[];labels=[];shapes=[]
for r in rows:
 path=ds/r['folder'];gid=r['id']
 assert gid not in groups
 groups[gid]=r['split']
 spec=json.loads((path/'pattern.json').read_text())['pattern']
 target=[int(r[key]) for key in parts]
 assert target==truth(spec['panels']).tolist()
 buf=[(path/(v+'.png')).read_bytes() for v in views]
 for src in (b''.join(buf),json.dumps(spec,sort_keys=True).encode(),(path/'mesh.ply').read_bytes()):
  assert seen.setdefault(hashlib.sha256(src).digest(),r['split'])==r['split']
 if not any(x['split']==r['split'] for x in samples):
  for j,v in enumerate(views):assert buf[j]==Path(f'gcd/views6/{gid}-{j}.png').read_bytes()
  assert (path/'pattern.json').read_bytes()==Path(f'gcd/raw6/{gid}.json').read_bytes()
  assert (path/'mesh.ply').read_bytes()==Path(f'gcd/raw6/{gid}.ply').read_bytes()
  samples.append(dict(**r,panels=list(spec['panels']),stitches=len(spec['stitches'])))
 data.append(np.stack([rgb(Image.open(path/(v+'.png'))) for v in views]))
 targets.append(target);labels.append(classes.index(r['category']))
 shapes.append(tuple(sorted(len(p['edges']) for p in spec['panels'].values())))
tst=[i for i,r in enumerate(rows) if r['split']=='test']
val=[i for i,r in enumerate(rows) if r['split']=='validation' and (official.get(r['id']) in ('training','validation'))]
external=[i for i,r in enumerate(rows) if official.get(r['id'])=='test' and r['split']!='test']
reserved={shapes[i] for i in tst+val+external}
train=[i for i,r in enumerate(rows) if r['split']=='train' and shapes[i] not in reserved and (official.get(r['id'])=='training')]
print('split',len(train),len(val),len(tst),Counter(labels[i] for i in train),flush=True)
assert len(train)>100 and len(val)>30 and len(set(labels[i] for i in train))==k
x=torch.from_numpy(np.stack(data));y=torch.tensor(labels);z=torch.tensor(targets,dtype=torch.float32)
net=network(k+len(parts))
path=root/'recognition.pt'
def batch(idx,mode):
 a=x[idx].clone()
 if mode=='front':a[:,1:]=0
 return a
def outputs(idx,mode):
 with torch.no_grad():return net.eval()(batch(idx,mode))
def f1(a,b):
 tp=(a&b).sum(0)
 return 2*tp/np.maximum(1,a.sum(0)+b.sum(0))
def threshold(mode):
 pred=outputs(val,mode)
 scores,ids=pred[:,:k].softmax(1).max(1)
 cut=next((c/100 for c in range(60,96,5) if int((scores>=c/100).sum())>=15 and float((ids[scores>=c/100]==y[val][scores>=c/100]).float().mean())>=.9),.95)
 p=pred[:,k:].sigmoid().numpy()
 grid=np.arange(.25,.81,.05)
 best=np.argmax([f1(p>=t,z[val].numpy().astype(bool)) for t in grid],0)
 return dict(confidence=cut,parts=grid[best].round(2).tolist())
modes=['front','four']
if path.exists():
 net,ck=load()
 assert ck['train']==[rows[i]['id'] for i in train]
else:
 opt=torch.optim.AdamW(net.parameters(),lr=.002)
 best=float('inf')
 for epoch in range(24):
  net.train()
  for ids in torch.tensor(train)[torch.randperm(len(train))].split(48):
   a=x[ids].clone()
   keep=torch.rand(len(ids),3)>.35
   keep[::3]=False;keep[1::3]=True
   a[:,1:]*=keep[:,:,None,None]
   a*=.85+.25*torch.rand(len(ids),1,1,1)
   a=torch.roll(a,tuple(torch.randint(-1,2,(2,)).tolist()),(-2,-1))
   opt.zero_grad();out=net(a)
   loss=nn.functional.cross_entropy(out[:,:k],y[ids])+2*nn.functional.binary_cross_entropy_with_logits(out[:,k:],z[ids])
   loss.backward();opt.step()
  score=0
  for mode in modes:
   out=outputs(val,mode)
   score+=float(nn.functional.cross_entropy(out[:,:k],y[val])+2*nn.functional.binary_cross_entropy_with_logits(out[:,k:],z[val]))
  if score<best:best=score;state=deepcopy(net.state_dict());chosen=epoch+1
  print(epoch+1,round(score,3),flush=True)
 net.load_state_dict(state)
 ck=dict(model=state,seed=seed,epoch=chosen,classes=classes,parts=parts,train=[rows[i]['id'] for i in train],thresholds={m:threshold(m) for m in modes})
 torch.save(ck,path)
def metrics(idx,mode):
 out=outputs(idx,mode)
 p,ids=out[:,:k].softmax(1).max(1)
 correct=(ids==y[idx]).numpy()
 t=ck['thresholds'][mode]
 keep=p.numpy()>=t['confidence']
 cm=np.zeros((k,k),int);np.add.at(cm,(y[idx].numpy(),ids.numpy()),1)
 gt=z[idx].numpy().astype(bool);pred=out[:,k:].sigmoid().numpy()>=t['parts']
 return dict(n=len(idx),accuracy=float(correct.mean()),macroF1=float((2*cm.diagonal()/np.maximum(1,cm.sum(0)+cm.sum(1))).mean()),confusion=cm.tolist(),support=gt.sum(0).tolist(),partF1=f1(gt,pred).tolist(),partMacroF1=float(f1(gt,pred).mean()),coverage=float(keep.mean()),acceptedAccuracy=float(correct[keep].mean()) if keep.any() else None,unknown=int((~keep).sum()))
report=dict(seed=seed,epoch=ck['epoch'],torch=str(torch.__version__),official=bool(official),counts=Counter(groups.values()),train=len(train),validation=len(val),classes=classes,parts=parts,samples=samples,thresholds=ck['thresholds'],sha256=hashlib.sha256(path.read_bytes()).hexdigest(),validationScores={m:metrics(val,m) for m in modes},reused92={m:metrics(tst,m) for m in modes},officialDisjoint={m:metrics(external,m) for m in modes},pixelIoU=None)
(root/'recognition.json').write_text(json.dumps(report,indent=2))
print(report['reused92'])
