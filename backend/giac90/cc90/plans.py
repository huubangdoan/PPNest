"""Exact MILP over every single-layer layout found so far. python plans.py OUT [--k K] [--table 8000] [--plies 80]; 0 = no cap."""
import argparse,json,sys
sys.path[:0]=[str(__import__('pathlib').Path(__file__).resolve().parent.parent/'pack/solver')]
from scan import *
import numpy as np
from master import plan,export
from rules import TABLE,PLIES,TARGET_UTILIZATION,area_to_save
def pool(k=0,table=0):
    here=Path(__file__).resolve().parent
    fs=[p for d in W.iterdir() if d.is_dir() and d.name not in('data','best','check88','git88','cc90') for p in (d.glob('*/*.json') if d.name=='pool' else d.glob('*.json'))]
    fs+=[p for p in here.glob('**/*.json') if not {'cutplan','solver','venv','raw','out'}&set(p.relative_to(here).parts[:-1])]
    best={}
    for r in scan(fs):
        if (not k or r[2]<=k) and (not table or r[5]<=table) and (r[:2] not in best or r[5]<best[r[:2]][5]): best[r[:2]]=r
    return best
def solve(best,o,limit=None):
    q=[D[o]['order'].get(s,0) for s in Z]
    c=[(r[1],r[5],r[4]) for r in best.values() if r[0]==o and all(a<=b for a,b in zip(r[1],q))]
    return plan(c,q,limit=limit)
def fabric(s): return sum(c[1]*n for c,n in s)
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('out');a.add_argument('--k',type=int,default=0);a.add_argument('--table',type=float,default=TABLE);a.add_argument('--plies',type=int,default=PLIES);z=a.parse_args()
    out=Path(z.out);out.mkdir(parents=True,exist_ok=True);best=pool(z.k,z.table);S=C=0
    for o in sorted(D):
        s=solve(best,o);q=D[o]['order'];ar=sum(A[o][t]*q.get(t,0) for t in Z);f=fabric(s)*D[o]['W'];S+=ar;C+=f
        (out/f'{o}.json').write_text(json.dumps(export([((c[0],c[1],c[2],json.loads((W/c[2]).read_text())['placements']),n) for c,n in s],z.plies or 10**9)))
        print(f'{o:18s} {100*ar/f:.3f}',*[f"{'/'.join(map(str,c[0]))}x{n}@{100*sum(A[o][t]*v for t,v in zip(Z,c[0]))/c[1]/D[o]['W']:.2f}[{'/'.join(c[2].split('/')[:-1])}]" for c,n in s])
    print(f'U gop {100*S/C:.4f}  vai {C/1e6:.2f} m2  thieu toi {TARGET_UTILIZATION:.0%}: {area_to_save(C,S)/1e6:.2f} m2')
