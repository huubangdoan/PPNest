"""Size names, gaps, margins and limits. python test_rules.py [DIR]: without DIR only the conversion is tested,
with DIR contest mode is also run on odd orders (about 40 s) and its files are left there."""
import json,random,subprocess,sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from shapely.geometry import Point,Polygon
from scan import W
from rules import grown,order_of,to_solver,from_solver,area_to_save
assert area_to_save(110, 91) == 10
assert area_to_save(100, 91) == 0
assert area_to_save(100, 92) == 0
sys.path.insert(0,str(W))
from git88.check import check
b=lambda n:json.loads((W/'data'/f'{n}.json').read_text())
assert sorted(['XL','10','S','2XL','9','XS','M','3XL','XXL','Free','9.5'],key=order_of)==['9','9.5','10','XS','S','M','XL','2XL','XXL','3XL','Free'],sorted(['XL','2XL','XXL'],key=order_of)
# The grown outline must hold every point closer than the distance asked for.
for n in ('228','9968','V3207-BLUE'):
    for p in b(n)['pieces']:
        for g in (.5,2.5,10):
            assert Polygon(grown(p['vertices'],g)).contains(Polygon(p['vertices']).buffer(g,quad_segs=32)),(n,p['id'],g)
print('grown outlines hold the gap')
def numbers(n,k,first=28,step=2):
    """Order `n` with `k` numbered sizes, graded from size S; sizes and ids as JSON numbers."""
    d=b(n);ids={};out=[]
    for i in range(k):
        for p in d['pieces']:
            if p['size']=='S': out.append(dict(p,id=ids.setdefault(p['id'],len(ids)+1),size=first+step*i,vertices=[[round(c*(1+.02*i),3) for c in v] for v in p['vertices']]))
    return dict(W=d['W'],order={str(first+step*i):[30,55,80,75,40,25,15,10][i%8] for i in range(k)},pieces=out)
d=numbers('228',3);x,names,back=to_solver(d,3,10);assert names==['28','30','32'] and abs(x['W']-1483.001)<1e-9
# Two pieces laid side by side in the solver's terms come back at exactly the gap, inside the margins.
p,q=x['pieces'][0],x['pieces'][1];lo=lambda v,i:min(c[i] for c in v);hi=lambda v,i:max(c[i] for c in v);put=lambda p,k,X:dict(marker_id=1,set_id=k,size=p['size'],piece_id=p['id'],vertices=[[c[0]-lo(p['vertices'],0)+X,c[1]-lo(p['vertices'],1)] for c in p['vertices']])
a=put(p,1,0);c=put(q,1,hi(a['vertices'],0));r=from_solver(dict(markers=[],placements=[a,c]),back,3,10)['placements'];P,Q=(Polygon(z['vertices']) for z in r)
assert P.distance(Q)>=3 and lo(r[0]['vertices'],0)==0 and 9.9999<P.bounds[1]<10.31 and r[0]['size']==28 and r[0]['piece_id']==1,(P.distance(Q),P.bounds);print('names, gap and margin survive the round trip')
# The checker must notice a smaller gap and a smaller margin.
sq=dict(W=100,order={'7':1},pieces=[dict(id=1,size=7,quantity=2,vertices=[[0,0],[40,0],[40,40],[0,40]])]);at=lambda x,y:dict(marker_id=1,set_id=1,size=7,piece_id=1,vertices=[[x+c,y+e] for c,e in sq['pieces'][0]['vertices']]);sol=lambda *p:dict(markers=[dict(marker_id=1,spreads=[1])],placements=list(p))
assert check(sq,sol(at(0,5),at(42,5)),gap=2,edge=5)['ok'] and check(sq,sol(at(0,0),at(40,0)))['ok']
assert not check(sq,sol(at(0,5),at(41.9,5)),gap=2)['ok'] and not check(sq,sol(at(0,5),at(41.4,46.4)),gap=2.1)['ok'] and not check(sq,sol(at(0,4.9),at(42,5)),edge=5)['ok'] and not check(sq,sol(at(0,5),at(42,5)),table=81)['ok'];print('checker rejects a small gap, a small margin and a long marker')
if len(sys.argv)<2: sys.exit()
S=Path(sys.argv[1]);S.mkdir(parents=True,exist_ok=True)
odd=b('228');odd['pieces']=[p for p in odd['pieces'] if not(p['size']=='XL' and p['id']==odd['pieces'][0]['id'])]
free=b('54304');ren=dict(S='Free',M='3XL',L='XS',XL='Bé 5');free=dict(free,order={ren[s]:n for s,n in free['order'].items()},pieces=[dict(p,size=ren[p['size']]) for p in free['pieces']])
cases={'co-so-6':(numbers('228',6),{}),'co-so-8-ho-3':(numbers('V3207-BLUE',8),dict(gap=3,edge=10)),'ten-la':(free,dict(gap=2)),'thieu-chi-tiet':(odd,dict(edge=15)),'mot-co-so':(numbers('9968',1),dict(gap=1.5,edge=5,table=4000)),'ho-10':(b('IN51'),dict(gap=10,edge=20,plies=50))}
flag=dict(gap='--gap',edge='--edge',table='--table',plies='--max-plies',sets='--max-sets')
def go(n):
    d,l=cases[n];l=dict(dict(table=8000,plies=80),**l);(S/f'{n}.json').write_text(json.dumps(d))
    p=subprocess.run([sys.executable,'fresh.py',S/f'{n}.json',S/f'{n}.out','--time','30','--procs','2',*[str(x) for k,v in l.items() for x in (flag[k],v)]],capture_output=True,text=True)
    if p.returncode: return n,'CRASH',p.stderr.strip()[-600:]
    i=json.loads(p.stdout);r=check(d,json.loads((S/f'{n}.out').read_text()),**l);return n,'OK' if r['ok'] and abs(r['eff']-i['U'])<1e-3 and i['seconds']<=31 else 'FAIL',round(r['eff'],3),round(i['U'],3),i['seconds'],i['table_mm'],i['max_plies'],i['sizes'],i['markers'],r['err'][:3]
with ThreadPoolExecutor(3) as ex: rs=list(ex.map(go,cases))
for r in rs: print(*r)
sys.exit(any(r[1]!='OK' for r in rs))
