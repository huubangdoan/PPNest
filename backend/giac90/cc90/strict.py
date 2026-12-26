"""Strict check of a solution folder: contest rules, exact zero overlap, table and ply limits.
python strict.py FOLDER [--table 8000] [--max-plies 80] [--gap 0] [--edge 0] [--max-sets K] [--mode free|set|one] [--jobs 6]
0 means no limit. Exit code 1 on any failure."""
import argparse,json,sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
W=Path(__file__).resolve().parent.parent
sys.path[:0]=[str(W),str(W/'pack/solver')]
from git88.check import check
from audit import audit
from rules import TABLE,PLIES,TARGET_UTILIZATION,area_to_save
def one(a):
    f,folder,sets,plies,*more=a;table,gap,edge,mode=more or (None,0,0,'free');d=json.loads(f.read_bytes());p=Path(folder)/f.name
    if not p.exists():return f.stem,['missing file'],None
    r=check(d,json.loads(p.read_bytes()),plies=plies,sets=sets,table=table,gap=gap,edge=edge,mode=mode);err=list(r['err'] if 'err' in r else r.get('errors',[]))
    if not r['ok'] and not err:err=['check.py: not ok']
    try:info,_=audit(p,d)
    except AssertionError as e:return f.stem,err+[f'audit: {str(e)[-60:]}'],r
    if sets and info['max_sets']>sets:err.append(f"K={info['max_sets']}")
    if plies and info['max_layers']>plies and not any('so lop' in e for e in err):
        o=json.loads(p.read_bytes());m=max(max(x['spreads']) for x in o['markers'])
        if m>plies:err.append(f'H={m}')
    return f.stem,err,info
def run(folder,sets=None,plies=None,jobs=6,table=None,gap=0,edge=0,mode='free'):
    fs=sorted((W/'data').glob('*.json'));extra={p.name for p in Path(folder).glob('*.json')}-{f.name for f in fs}
    with ProcessPoolExecutor(jobs) as ex:rs=list(ex.map(one,[(f,folder,sets,plies,table,gap,edge,mode) for f in fs]))
    return rs,extra
if __name__=='__main__':
    q=argparse.ArgumentParser();q.add_argument('folder');q.add_argument('--max-sets',type=int);q.add_argument('--max-plies',type=int,default=PLIES);q.add_argument('--table',type=float,default=TABLE);q.add_argument('--gap',type=float,default=0);q.add_argument('--edge',type=float,default=0);q.add_argument('--mode',choices=('free','set','one'),default='free');q.add_argument('--jobs',type=int,default=6);z=q.parse_args()
    rs,extra=run(z.folder,z.max_sets,z.max_plies,z.jobs,z.table,z.gap,z.edge,z.mode);bad=bool(extra);A=C=0
    for n,e,i in rs:
        bad|=bool(e)
        if i and 'area_m2' in i:A+=i['area_m2'];C+=i['used_m2']
        print(f"{n:20s}",'OK  ' if not e else 'FAIL',i and round(i.get('U',i.get('eff',0)),4),i and i.get('max_sets'),i and round(i.get('max_L_mm',0)),e[:2])
    if C and all(i and 'area_m2' in i for _,_,i in rs):
        print('U gop',100*A/C,'vai',C,f'can giam toi {TARGET_UTILIZATION:.0%}:',area_to_save(C,A))
    if extra:print('extra files',extra)
    sys.exit(bad)
