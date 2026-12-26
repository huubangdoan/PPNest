"""Background search. Spends CPU where cloth can still be saved; every result is one layout in race/.
python race.py MINUTES [--procs 7] [--secs 180] [--k 8] [--table 8000] [--orders a,b]. Safe to stop and start again."""
import argparse,itertools,json,math,os,random,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor,wait,FIRST_COMPLETED
from plans import *
from rules import area_to_save
from join import join
here=Path(__file__).resolve().parent;out=here/'race';(out/'raw').mkdir(parents=True,exist_ok=True);log=open(out/'log.csv','a',buffering=1)
def ratios(o,k,low=3):
    """All mixes with low..k sets, those close to the demand first."""
    q=[D[o]['order'].get(s,0) for s in Z];t=sum(q)
    def splits(n,q):
        if len(q)==1:
            if n<=q[0]: yield n,
            return
        for x in range(min(n,q[0])+1):
            for c in splits(n-x,q[1:]): yield x,*c
    if math.comb(k+len(q),k)<=20000: r={c for n in range(low,k+1) for c in splits(n,q)}
    else:
        # Too many sizes to list every mix: draw sets in proportion to the demand.
        rng=random.Random(0);r=set()
        for n in range(low,k+1):
            for _ in range(1500):
                c=[0]*len(q)
                for i in rng.choices(range(len(q)),q,k=n): c[i]+=1
                if all(a<=b for a,b in zip(c,q)): r.add(tuple(c))
    return sorted(r,key=lambda c:(sum(abs(x/sum(c)-y/t) for x,y in zip(c,q)),c))
def relabel(o,src,r,rng):
    """The layout `src` with some sets changed to other sizes, each piece kept at its place and turn."""
    P={(p['size'],p['id']):p['vertices'] for p in D[o]['pieces']};box=lambda v:[min(p[0] for p in v)+max(p[0] for p in v),min(p[1] for p in v)+max(p[1] for p in v)]
    x=json.loads((W/src).read_text());now=collections.defaultdict(list)
    for p in x['placements']:
        if p['set_id'] not in now[p['size']]: now[p['size']].append(p['set_id'])
    give=[i for s,k in zip(Z,r) for i in rng.sample(now[s],max(0,len(now[s])-k))];rng.shuffle(give)
    want=[s for s,k in zip(Z,r) for _ in range(max(0,k-len(now[s])))];new=dict(zip(give,want));assert len(give)==len(want)
    # Pieces of one id are swapped among the sets of a size at random, so different places are tried.
    for p in x['placements']:
        s=new.get(p['set_id'])
        if not s: continue
        a,b=P[p['size'],p['piece_id']],P[s,p['piece_id']];v=p['vertices'];g=1 if sum((q[0]-v[0][0])*(c[0]-a[0][0])+(q[1]-v[0][1])*(c[1]-a[0][1]) for q,c in zip(v,a))>0 else -1
        m,k=box(v),box(b);p.update(size=s,vertices=[[m[0]/2+g*(c[0]-k[0]/2),m[1]/2+g*(c[1]-k[1]/2)] for c in b])
    low=min(c[0] for p in x['placements'] for c in p['vertices'])
    for p in x['placements']: p['vertices']=[[c[0]-low,c[1]] for c in p['vertices']]
    return json.dumps(x)
def hopeful(best,o,tries,k=8,gain=25):
    """Layouts expected after changing sizes in a good one, a little below their source; with the real ones."""
    # The plan that would be best if a changed mix lost only a little against its source.
    hope=dict(best);src={};kinds=[{(p['id'],p['quantity']) for p in D[o]['pieces'] if p['size']==s} for s in Z]
    for (q,m),b in best.items():
        if q!=o or not 3<=sum(m)<=7: continue
        if b[3]<max(x[3] for y,x in best.items() if y[0]==o)-1.2: continue
        for i,j in itertools.permutations(range(len(Z)),2):
            if kinds[i]!=kinds[j]: continue
            for d in (1,2):
                if m[i]<d: continue
                t=list(m);t[i]-=d;t[j]+=d;t=tuple(t);n=tries.get((o,t,'m'),0)
                if t[j] and not D[o]['order'].get(Z[j]): continue
                u=b[3]-.25*d-.35*n;L=sum(A[o][s]*k for s,k in zip(Z,t))/u*100/D[o]['W']
                if (o,t) not in hope or L<hope[o,t][5]-.5: hope[o,t]=(o,t,sum(t),u,b[4],L);src[t]=b[4]
    good=sorted((b for (q,m),b in best.items() if q==o),key=lambda b:-b[3])[:14]
    for x,y in itertools.combinations_with_replacement(good,2):
        t=tuple(a+b for a,b in zip(x[1],y[1]));q=[D[o]['order'].get(s,0) for s in Z]
        if k and sum(t)>k or any(a>b for a,b in zip(t,q)): continue
        # Two ragged ends become one seam, worth about `gain` millimetres.
        L=x[5]+y[5]-gain+12*tries.get((o,t,'j'),0)
        if (o,t) not in hope or L<hope[o,t][5]-.5: hope[o,t]=(o,t,sum(t),0,('join',x[4],y[4]),L);src[t]=('join',x[4],y[4])
    return hope,src
def run(o,r,start,t0,t1,secs,seed):
    n=f"{o}-{'_'.join(map(str,r))}-{seed}";src=out/'raw'/f'{n}.json';e=dict(os.environ,CLUSTER='1',LOCAL='12',NFP=str(here/'nfp'/o),T0=str(t0),T1=str(t1),SEED=str(seed));data=W/'data'/f'{o}.json'
    moved=isinstance(start,tuple)
    if moved and start[0]=='join':
        x,y=(json.loads((W/f).read_text())['placements'] for f in start[1:]);src.write_text(json.dumps(join(x,y,D[o]['W'],[seed%2==1,seed//2%2==1])))
    elif moved: src.write_text(relabel(o,start[1],r,random.Random(seed)));e['FRESH']='1'
    elif start: src.write_bytes((W/start).read_bytes())
    else: subprocess.run([here/'bin1','marker',data,src,'--ratio',','.join(str(x) for x,s in zip(r,Z) if D[o]['order'].get(s,0)),'--time','8','--threads','1','--workers','1','--seed',str(seed)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
    p=subprocess.run([here/'bin6',data,str(secs),out,src],env=e,capture_output=True,text=True)
    if p.returncode: return o,r,seed,None,p.stderr[-300:]
    src.unlink();return o,r,seed,float(p.stdout.split()[3]) if (out/f'{n}.json').exists() else 1e9,f"{start[0] if moved else 'warm' if start else 'cold'} {t0}>{t1}"
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('minutes',type=float);a.add_argument('--procs',type=int,default=7);a.add_argument('--secs',type=float,default=180);a.add_argument('--k',type=int,default=8);a.add_argument('--table',type=float,default=TABLE);a.add_argument('--orders');a.add_argument('--cold',type=float,default=.3);a.add_argument('--long',type=float,default=540);a.add_argument('--melt',type=float,default=.3);a.add_argument('--move',type=float,default=.35);z=a.parse_args()
    end=time.time()+z.minutes*60;rng=random.Random(time.time());best=pool(z.k,z.table);names=z.orders.split(',') if z.orders else [o for o in D if o!='dev3-105-pcs']
    tries={}
    def pick():
        w=[]
        for o in names:
            used = fabric(solve(best,o)) * D[o]['W']
            pieces = sum(A[o][t]*n for t,n in D[o]['order'].items())
            w.append(max(area_to_save(used, pieces)/1e6, 4)+3)
        o=rng.choices(names,w)[0];s=solve(best,o);seed=rng.randrange(1,10**7)
        if rng.random()<z.melt:
            c=[(m,n) for m,n in s if 3<=sum(m[0])<=7]
            if c:
                m=rng.choices([m for m,n in c],[m[1]*n for m,n in c])[0][0];b=best[o,m]
                return o,m,('melt',b[4]),rng.choice([12,20,40]),rng.choice([2,3,4.5]),z.long*sum(m)/5,seed
        if rng.random()<z.move:
            hope,src=hopeful(best,o,tries,z.k)
            t=[(c,n) for c,n in solve(hope,o) if c[0] in src and hope[o,c[0]][4]==src[c[0]]]
            if t:
                c=rng.choices(t,[c[1]*n for c,n in t])[0][0];r=c[0];g='j' if isinstance(src[r],tuple) else 'm';tries[o,r,g]=tries.get((o,r,g),0)+1
                if g=='j': return o,r,src[r],*rng.choice([(.5,.2),(1,.4),(2,.7),(4,1.5)]),z.secs*max(1,sum(r)/4),seed
                return o,r,('moved',src[r]),rng.choice([12,25,40]),rng.choice([2,3,4.5]),z.long*sum(r)/5,seed
        if rng.random()<z.cold:
            near=ratios(o,min(z.k,8))
            # Half on mixes already used, half on mixes near the demand, less for those tried often.
            c=[m[0] for m,n in s if sum(m[0])>=3] if rng.random()<.4 else near[:40]
            r=min(rng.sample(c,min(3,len(c))),key=lambda r:tries.get((o,r),0));tries[o,r]=tries.get((o,r),0)+1
            return o,r,None,rng.choice([30,60]),rng.choice([2,3,4]),z.secs*max(1,sum(r)/4),seed
        m=rng.choices([m for m,n in s],[m[1]*n for m,n in s])[0]
        return o,m[0],m[2],*rng.choice([(3,1.5),(8,2.5),(1.5,.7)]),z.secs*max(1,sum(m[0])/4),seed
    with ThreadPoolExecutor(z.procs) as ex:
        jobs=set()
        while jobs or time.time()<end:
            while len(jobs)<z.procs and time.time()<end-z.secs*.5: jobs.add(ex.submit(run,*pick()))
            if not jobs: break
            done,jobs=wait(jobs,return_when=FIRST_COMPLETED)
            for j in done:
                try: o,r,seed,L,how=j.result()
                except Exception as err: print('failed',repr(err)[:300],flush=True);continue
                if L is None: print('failed',o,r,how,flush=True);continue
                u=100*sum(A[o][t]*v for t,v in zip(Z,r))/L/D[o]['W'];old=best.get((o,r));f=out/f"{o}-{'_'.join(map(str,r))}-{seed}.json"
                log.write(f"{int(time.time())},{o},{'/'.join(map(str,r))},{how},{seed},{L:.3f},{u:.3f},{'' if not old else round(old[3],3)}\n")
                if f.exists() and (not z.table or L<=z.table) and (not old or L<old[5]): best[o,r]=(o,r,sum(r),u,str(f.relative_to(W)),L)
                elif f.exists(): f.unlink()
