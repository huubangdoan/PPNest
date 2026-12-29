"""Contest mode: one order, from its JSON alone, no stored layouts.
python fresh.py IN.json OUT.json [--time 120] [--procs 8] [--table 8000] [--max-plies 80] [--gap 0] [--edge 0] [--max-sets K] [--mode free|set|one] [--seed 1]
Sizes may have any name or be numbers. --gap: least distance between pieces, --edge: least distance to each
selvage, in mm. --table 0 and --max-plies 0 mean no limit. --mode: free, each
piece may be turned by 180 degrees; set, the pieces of one set all lie the same way; one, nothing is turned."""
import argparse,json,math,os,random,subprocess,sys,tempfile,time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import scan,race
from scan import Z,area
from plans import solve,export
from rules import TABLE,PLIES,to_solver,from_solver
try: from strict import one as faults
except ImportError: faults=None
here=Path(__file__).resolve().parent
def main():
    a=argparse.ArgumentParser();a.add_argument('input');a.add_argument('output');a.add_argument('--time',type=float,default=120);a.add_argument('--procs',type=int,default=os.cpu_count())
    a.add_argument('--max-sets',type=int);a.add_argument('--max-plies',type=int,default=PLIES);a.add_argument('--table',type=float,default=TABLE);a.add_argument('--gap',type=float,default=0);a.add_argument('--edge',type=float,default=0);a.add_argument('--mode',choices=('free','set','one'),default='free');a.add_argument('--seed',type=int,default=1);a.add_argument('--pool');a.add_argument('--steps',action='store_true');z=a.parse_args()
    t0=time.time();left=lambda:t0+z.time-time.time()-(5 if z.gap else 3)-(limit or 0);raw=json.loads(Path(z.input).read_bytes());d,names,back=to_solver(raw,z.gap,z.edge);Z[:]=d['order'];z.table=z.table or math.inf
    many=len(Z)>4;limit=min(2,z.time/20) if many else None;real=sum(d['order'][q['size']]*p['quantity']*area(p['vertices']) for p,q in back.values());o='it';ar={s:sum(p['quantity']*area(p['vertices']) for p in d['pieces'] if p['size']==s) for s in Z}
    scan.D.clear();scan.A.clear();scan.D[o]=d;scan.A[o]=ar;rng=random.Random(z.seed);per=max(1,sum(p['quantity'] for p in d['pieces'] if p['size'] in d['order'])/len(d['order']));K=min(z.max_sets or max(8,min(24 if len(d['order'])>2 else 100,round(100/per))),sum(d['order'].values()));alone=len(d['order'])==1;best={};tries={};every={}
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(z.procs) as ex:
        tmp=Path(tmp);data=tmp/'in.json';data.write_text(json.dumps(d));subprocess.run([here/'bin6',data,'prepare',tmp/'nfp'],check=True)
        pool=Path(z.pool) if z.pool else None;index=pool/'index.json' if pool else None
        if index and index.exists():
            for r,u,f,l in json.loads(index.read_text()): best[o,tuple(r)]=(o,tuple(r),sum(r),u,str(pool/f),l);every[o,tuple(r)]=[best[o,tuple(r)]]
        # These two make bin6 do something else; job sets FRESH itself where it is wanted.
        clean={k:v for k,v in os.environ.items() if k not in('MUTATE','FRESH')}
        def job(r,start,t0_,t1,secs,seed):
            # Best layout of one mix after `secs`; the cheap start counts too.
            src=tmp/f'{seed}.json';env=dict(clean,CLUSTER='1',LOCAL='12',MODE=z.mode,NFP=str(tmp/'nfp'),T0=str(t0_),T1=str(t1),SEED=str(seed));begin=time.time()
            if isinstance(start,tuple) and start[0]=='join':
                x,y=(json.loads(Path(f).read_text())['placements'] for f in start[1:]);src.write_text(json.dumps(race.join(x,y,d['W'],[z.mode!='one' and seed%2==1,z.mode!='one' and seed//2%2==1])))
            elif isinstance(start,tuple): src.write_text(race.relabel(o,start[1],r,random.Random(seed)));env['FRESH']='1'
            elif start: src.write_bytes(Path(start).read_bytes())
            else: subprocess.run([here/'bin1','marker',data,src,'--mode',z.mode,'--ratio',','.join(str(x) for x,s in zip(r,Z) if s in d['order']),'--time',str(min(4,secs/6)),'--threads','1','--workers','1','--seed',str(seed)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
            out=tmp/'out';p=subprocess.run([here/'bin6',data,str(max(.5,secs-(time.time()-begin))),out,src],env=env,capture_output=True,text=True)
            if not start and p.returncode==0 and not (out/src.name).exists():
                # Nothing shorter than the raw start, which Sparrow leaves up to 0.001 mm deep in its neighbours.
                # Never pass that on: pull it apart instead, at the cost of a few hundredths of a millimetre.
                p=subprocess.run([here/'bin6',data,'.3',out,src],env=dict(env,FRESH='1'),capture_output=True,text=True)
            # The start itself comes last. A raw one is only left when nothing could pull it apart; the final check judges it.
            for f in [out/src.name]+([src] if not isinstance(start,tuple) or start[0]=='join' else []):
                if f.exists() and p.returncode==0:
                    L=max(v[0] for q in json.loads(f.read_text())['placements'] for v in q['vertices'])-z.gap;return (o,r,sum(r),100*sum(ar[s]*k for s,k in zip(Z,r))/L/d['W'],str(f),L)
        def keep(rs):
            for r in rs:
                if r and r[5]<=z.table:
                    every.setdefault(r[:2],[]).append(r)
                    if r[:2] not in best or r[5]<best[r[:2]][5]: best[r[:2]]=r
        fits=lambda r:sum(ar[s]*k for s,k in zip(Z,r))/d['W']/.93<=z.table
        ones=[tuple(int(s==t) for t in Z) for s in Z if s in d['order']];seed=iter(range(z.seed*10**4,10**9))
        single=[ex.submit(job,r,None,20,3,min(4,z.time/20),next(seed)) for r in ones]
        near=[r for r in race.ratios(o,K,2) if fits(r)]
        # Two sets only where the cap or the table leaves nothing longer.
        near=[r for r in near if sum(r)>2] or near
        # Different set counts matter more than different seeds: how the parts fill the width depends on them.
        first=[];by={}
        if many:
            # Mixes near the demand no longer add up to it, so take one whole plan on guessed lengths, with few
            # markers of about 88 pieces: spread over many mixes, none gets time enough to beat markers of a single set.
            cols={(o,r):(o,r,sum(r),0,'',sum(ar[s]*k for s,k in zip(Z,r))/d['W']/.89+40) for r in ones+[r for r in near if sum(r)<=max(3,round(88/per))][:3000]};plans=[]
            for _ in range(4):
                s=solve({k:(*v[:5],v[5]*rng.uniform(1,1.02)) for k,v in cols.items()},o,limit)
                if s: plans.append((sum(cols[o,c[0]][5]*n for c,n in s)*(1+.004*len(s)),[c[0] for c,n in sorted(s,key=lambda x:-x[0][1]*x[1]) if sum(c[0])>1]))
            first=min(plans)[1] if plans else [];first+=[first[i%len(first)] for i in range(-len(first)%z.procs)] if first else [];near=[] if first else near
        near=near[:max(200,4*z.procs)]
        for r in near: by.setdefault(sum(r),[]).append(r)
        room=min(z.procs,len(first)+len(near))
        while len(first)<room:
            for k in sorted(by,key=lambda k:(alone and sum(d['order'].values())%k>0,abs(k-88/per))):
                if by[k] and len(first)<z.procs: first.append(by[k].pop(0))
        # More mixes than processes take turns, but never less than 4 s each.
        share=max(1,(left()-4)*.38);first=first[:z.procs*max(1,int(share/4))];t=share/max(1,math.ceil(len(first)/z.procs));keep(f.result() for f in single);keep(f.result() for f in [ex.submit(job,r,None,rng.choice([30,60]),4,t,next(seed)) for r in first])
        if not solve(best,o,limit): raise SystemExit('no plan fits: the table is too short for one set')
        def result(s): return from_solver(export([((c[0],c[1],c[2],json.loads(Path(c[2]).read_text())['placements']),n) for c,n in s],z.max_plies or 10**9),back,z.gap,z.edge)
        for part,share in (('move',.45),('warm',1)):
            t=left()*share;todo=[]
            if t<2: break
            s=solve(best,o,limit);src={}
            if z.steps: Path(f'{z.output}.{part}').write_text(json.dumps(result(s)));print(json.dumps(dict(step=f'{z.output}.{part}')),flush=True)
            if part=='move': hope,src=race.hopeful({k:v for k,v in best.items() if sum(k[1])<=K},o,tries,K);hope={k:v for k,v in hope.items() if v[5]<=z.table};h=[(c,n) for c,n in solve(hope,o,limit) if c[0] in src and hope[o,c[0]][4]==src[c[0]]];todo=[(c[0],src[c[0]] if isinstance(src[c[0]],tuple) else ('m',src[c[0]]),*((4,1.5) if isinstance(src[c[0]],tuple) else (8,2)),c[1]*n) for c,n in h]
            todo+=[(c[0],c[2],3 if part=='warm' else 5,1.2,c[1]*n) for c,n in s if sum(c[0])>1]
            if not todo: todo=[(c[0],c[2],3,1,1) for c,n in s]
            pick=todo[:z.procs]+rng.choices(todo,[x[4] for x in todo],k=max(0,z.procs-len(todo)))
            keep(f.result() for f in [ex.submit(job,*x[:4],t,next(seed)) for x in pick])
        def wrong(d,sol):
            # The same check as strict.py, on what is about to be written.
            if not faults: return []
            f=tmp/'check'/'in.json';(tmp/'check'/'sol').mkdir(parents=True,exist_ok=True);f.write_text(json.dumps(d));(f.parent/'sol'/f.name).write_text(json.dumps(sol))
            return faults((f,f.parent/'sol',z.max_sets,z.max_plies or None,None if z.table==math.inf else z.table,z.gap,z.edge,z.mode))[1]
        while True:
            s=solve(best,o,limit)
            if not s: raise SystemExit('no valid plan left after the final check')
            sol=result(s);bad=wrong(raw,sol)
            if not bad: break
            # Drop the layouts at fault, fall back on the next shortest of the same mix, and plan again.
            print('dropped after the final check:',bad[:2],file=sys.stderr);size=dict(zip(Z,names))
            out=[c for c,n in s if wrong(dict(raw,order={size[t]:k for t,k in zip(Z,c[0]) if k}),result([(c,1)]))]
            if not out: raise SystemExit(f'the plan fails the final check: {bad[:2]}')
            for c in out:
                k=(o,c[0]);every[k]=[r for r in every[k] if r[4]!=c[2]]
                if every[k]: best[k]=min(every[k],key=lambda r:r[5])
                else: del best[k]
        if pool:
            pool.mkdir(parents=True,exist_ok=True);kept=[]
            for x in best.values():
                f='_'.join(map(str,x[1]))+'.json'
                if Path(x[4])!=pool/f: (pool/f).write_bytes(Path(x[4]).read_bytes())
                kept.append((x[1],x[3],f,x[5]))
            index.write_text(json.dumps(kept))
    Path(z.output).write_text(json.dumps(sol));long=[max(v[0] for q in sol['placements'] if q['marker_id']==m['marker_id'] for v in q['vertices']) for m in sol['markers']];f=sum(l*sum(m['spreads']) for l,m in zip(long,sol['markers']))
    print(json.dumps(dict(U=100*real/f/raw['W'],metres=f/1000,seconds=round(time.time()-t0,1),max_sets=max(sum(c[0]) for c,n in s),max_plies=min(z.max_plies or math.inf,max(n for c,n in s)),table_mm=math.ceil(max(long)),sizes=names,markers=[('/'.join(map(str,c[0])),n,round(l,1)) for (c,n),l in zip(s,long)])))
main()
