from cnn import *
from model import names,truth
import copy,random,hashlib
torch.manual_seed(1606)
rng=np.random.default_rng(1606)
old=json.loads((root/'splits.json').read_text())
new=[];seen=set()
for p in sorted((root/'raw6').glob('*.json')):
    digest=hashlib.sha256(p.read_bytes()).hexdigest()
    if digest in seen:continue
    seen.add(digest)
    if p.stem not in sum(old.values(),[]):new.append(p.stem)
rng.shuffle(new)
splits={k:v.copy() for k,v in old.items()}
splits['train']+=new[len(new)//8:]
splits['validation']+=new[:len(new)//8]
ids=sum(splits.values(),[])
assert len(ids)==len(set(ids)) and len(new)>100
(root/'splits6.json').write_text(json.dumps(splits,indent=1))
X=[];Y=[]
for id in ids:
    imgs=[]
    for i in range(4):
        im=np.array(Image.open(root/'views6'/f'{id}-{i}.png'))
        imgs.append(pack(im,im<190))
    X.append(imgs)
    Y.append(truth(json.loads((root/'raw6'/f'{id}.json').read_text())['pattern']['panels']))
X=normalize(X);Y=torch.tensor(np.array(Y),dtype=torch.float32)
n=len(splits['train']);v=n+len(splits['validation'])
print(n,v,len(ids),flush=True)
net=Net()
opt=torch.optim.AdamW(net.parameters(),lr=.002,weight_decay=.005)
loss=nn.BCEWithLogitsLoss()
best=1e9
@torch.no_grad()
def evaluate(x):
    net.eval()
    return torch.cat([net(batch) for batch in x.split(48)])
for epoch in range(32):
    net.train()
    if epoch==22:opt.param_groups[0]['lr']=.0006
    for ix in torch.randperm(n).split(32):
        x=X[ix]
        if rng.random()<.48:x=x[:,rng.choice(4,size=int(rng.choice([1,2])),replace=False)]
        if rng.random()<.5:x=x.flip(-1)
        x=torch.roll(x,tuple(rng.integers(-1,2,2)),(-2,-1))
        x[:,:,1]*=torch.rand(len(ix),1,1,1)*.6+.7
        opt.zero_grad()
        err=loss(net(x),Y[ix]);err.backward();opt.step()
    out=torch.cat([evaluate(X[n:v]),evaluate(X[n:v,:1])])
    yv=Y[n:v].repeat(2,1)
    val=loss(out,yv).item()
    if val<best:
        chosen=epoch;state=copy.deepcopy(net.state_dict());best=val;probs=out.sigmoid().numpy()
    if epoch%4==0:print(epoch,val,flush=True)
net.load_state_dict(state);torch.save(state,root/'v6.pt')
def f1(p,y):
 return 2*(p*y).sum(0)/np.maximum(1,(p+y).sum(0))
ts=np.arange(.15,.81,.05)
th=ts[np.argmax([f1(probs>=t,yv.numpy())-.06*abs(t-.5) for t in ts],0)].round(2)
prev=json.loads((root/'report.json').read_text())
y=Y[v:].numpy().astype(int)
assert prev['actual']==y.tolist() and prev['test']==ids[v:]
def metric(p,y):
 tp=int((p*y).sum());fp=int((p*(1-y)).sum());fn=int(((1-p)*y).sum())
 return dict(accuracy=float((p==y).mean()),support=int(y.sum()),tp=tp,fp=fp,fn=fn,f1=2*tp/max(1,2*tp+fp+fn))
def report(k):
 scores=evaluate(X[v:,:k]).sigmoid().numpy()
 p=scores>=th
 return dict(overall=metric(p,y),parts=[metric(p[:,i],y[:,i]) for i in range(8)],scores=scores.tolist(),exact=float((p==y).all(1).mean()),macro=float(f1(p,y).mean()))
r=dict(names=names,sizes={k:len(val) for k,val in splits.items()},epoch=chosen,actual=y.tolist(),test=ids[v:],threshold=th.tolist(),front=report(1),multi=report(4),baseline=prev)
zero=X[v:].clone();zero[:,:,1]=0
no_detail=evaluate(zero).sigmoid().numpy()>=th
r["masked_detail"]=metric(no_detail,y)
print("No interior channel",r["masked_detail"])
r['random']=random.Random(606).sample(range(len(y)),5);r['example']=r['random'][0]
(root/'report6.json').write_text(json.dumps(r,indent=1))
print(r['sizes'],chosen,r['multi']['overall'],r['front']['overall'])
