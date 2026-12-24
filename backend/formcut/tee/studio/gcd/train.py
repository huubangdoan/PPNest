from model import *
import json,random,hashlib
from scipy.special import expit
paths=sorted((root/'raw').glob('*.json'))
X=[];Y=[];ids=[];seen=set()
for p in paths:
    files=[root/'views'/f'{p.stem}-{j}.png' for j in range(4)]
    if not all(f.exists() for f in files):continue
    key=hashlib.sha256(p.read_bytes()).hexdigest()
    if key in seen:continue
    seen.add(key)
    X.append([read_view(f) for f in files]);Y.append(truth(json.loads(p.read_bytes())['pattern']['panels']))
    ids.append(p.stem)
X=np.array(X);Y=np.array(Y)
rng=np.random.default_rng(2026)
tr,va,te=np.split(rng.permutation(len(Y)),[int(.7*len(Y)),int(.82*len(Y))])
assert len(tr)>45
splits={k:[ids[i] for i in a] for k,a in zip(['train','validation','test'],[tr,va,te])}
(root/'splits.json').write_text(json.dumps(splits,indent=1))
# Vary the visible subset during training, keeping all views of a design in one split.
groups=[[0,1,2,3],[0],[1],[2],[3],[0,1],[0,2],[1,3],[0,1,2,3]]
A=np.concatenate([aggregate(X[tr][:,g]) for g in groups])
B=np.tile(Y[tr],(len(groups),1))
mu=A.mean(0);sd=np.maximum(A.std(0),.18)
A=np.clip((A-mu)/sd,-3,3)
D=A.shape[1];hidden=64
params=[rng.normal(0,.035,(D,hidden)),np.zeros(hidden),rng.normal(0,.1,(hidden,len(names))),np.zeros(len(names))]
M=[0]*4;V=[0]*4;step=0
best=1e9
for epoch in range(65):
    for batch in np.array_split(rng.permutation(len(A)),max(1,len(A)//64)):
        x=A[batch];y=B[batch];w,b,v,c=params
        z=np.tanh(x@w+b);drop=(rng.random(z.shape)>.2)/.8
        err=(expit((z*drop)@v+c)-y)/len(y)
        dz=(err@v.T)*drop*(1-z*z)
        step+=1
        for j,g in enumerate([x.T@dz+.002*w,dz.sum(0),(z*drop).T@err+.002*v,err.sum(0)]):
            M[j]=.9*M[j]+.1*g;V[j]=.999*V[j]+.001*g*g
            params[j]-=.002*M[j]/(1-.9**step)/(np.sqrt(V[j]/(1-.999**step))+1e-8)
    state=dict(mu=mu,sd=sd,w=w,b=b,v=v,c=c)
    prob=np.concatenate([predict(X[va],state),predict(X[va,:1],state)])
    yval=np.tile(Y[va],(2,1))
    loss=-np.mean(yval*np.log(prob+1e-9)+(1-yval)*np.log(1-prob+1e-9))
    if loss<best:
        best=loss;weights={k:a.copy() for k,a in state.items()};chosen=epoch
def stats(p,y):
    tp=(p*y).sum(0);fp=(p*(1-y)).sum(0);fn=((1-p)*y).sum(0)
    return 2*tp/np.maximum(1,2*tp+fp+fn)
# Fix decisions before testing.
probs=np.concatenate([predict(X[va],weights),predict(X[va,:1],weights)])
ts=np.arange(.2,.71,.05)
threshold=ts[np.argmax([stats(probs>=t,yval)-.06*abs(t-.5) for t in ts],0)].round(2)
weights['threshold']=threshold
np.savez(root/'weights.npz',**weights)
def evaluate(k):
    scores=predict(X[te,:k],weights)
    y=Y[te];p=scores>=threshold
    def metrics(p,y):
        return dict(accuracy=float((p==y).mean()),support=int(y.sum()),tp=int((p*y).sum()),fp=int((p*(1-y)).sum()),fn=int(((1-p)*y).sum()),f1=float(stats(p.flatten(),y.flatten())))
    return dict(parts=[metrics(p[:,i],y[:,i]) for i in range(len(names))],overall=metrics(p,y),exact=float((p==y).all(1).mean()),macro=float(stats(p,y).mean()),scores=scores.round(4).tolist())
report=dict(names=names,threshold=threshold.tolist(),sizes={k:len(a) for k,a in splits.items()},epoch=chosen,test=splits['test'],actual=Y[te].tolist(),front=evaluate(1),multi=evaluate(4),example=random.Random(2026).randrange(len(te)))
(root/'report.json').write_text(json.dumps(report,indent=1))
print(report['sizes'],chosen,report['example'],report['front']['overall'],report['multi']['overall'])
for n,r in zip(names,report['multi']['parts']):print(n,r)
