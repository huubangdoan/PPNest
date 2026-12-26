import json,sys,collections,pickle
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
W=Path(__file__).resolve().parent.parent
# One list shared by every module; fresh.py puts the sizes of its order in it.
Z=['S','M','L','XL']
def area(v): return abs(sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(v,v[1:]+v[:1])))/2
D={f.stem:json.loads(f.read_text()) for f in (W/'data').glob('*.json')}
A={o:{s:sum(p['quantity']*area(p['vertices']) for p in d['pieces'] if p['size']==s) for s in Z} for o,d in D.items()}
def one(p):
    n=p.parent.name if p.parent.parent.name=='pool' else next((o for o in D if p.name.startswith(o+'-')),None)
    if n not in D: return
    try:
        r=json.loads(p.read_text())
        if len(r['markers'])!=1: return
        c=collections.Counter({x['set_id']:x['size'] for x in r['placements']}.values()); L=max(v[0] for x in r['placements'] for v in x['vertices'])
        t=tuple(c[s] for s in Z); return n,t,sum(t),100*sum(A[n][s]*k for s,k in zip(Z,t))/L/D[n]['W'],str(p.relative_to(W)),L
    except Exception: return
def scan(files,j=6):
    with ProcessPoolExecutor(j) as ex: return [x for x in ex.map(one,files,chunksize=8) if x]
if __name__=='__main__':
    fs=[p for d in W.iterdir() if d.is_dir() and d.name not in('data','best','check88','git88','cc90') for p in (d.glob('*/*.json') if d.name=='pool' else d.glob('*.json'))]
    R=scan(fs); print(len(fs),len(R)); best={}
    for r in R:
        k=(r[0],r[2])
        if k not in best or r[3]>best[k][3]: best[k]=r
    for o in sorted(D): print(o,*[f"K{k}:{best[o,k][3]:.2f}({'/'.join(map(str,best[o,k][1]))} {best[o,k][4].split('/')[0]})" for k in range(1,17) if (o,k) in best])
