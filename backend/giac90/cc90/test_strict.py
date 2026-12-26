"""Mutation tests: the strict check must reject each broken plan. python test_strict.py"""
import copy,json,tempfile
from pathlib import Path
from strict import one,W
def verdict(d,o,k=8,h=80,mode='free'):
    with tempfile.TemporaryDirectory() as t:
        t=Path(t);(t/'in').mkdir();f=t/'in'/'x.json';f.write_text(json.dumps(d));(t/'x.json').write_text(json.dumps(o));return one((f,t,k,h,None,0,0,mode))[1]
hexa=[[0,0],[50,-10],[100,0],[100,40],[50,50],[0,40]]
d=dict(W=200,order={'S':20},pieces=[dict(id='R',size='S',quantity=1,vertices=hexa)])
def put(i,x,y,g=1): return dict(marker_id=1,set_id=i,size='S',piece_id='R',vertices=[[x+g*a,y+g*b] for a,b in hexa])
def plan(*p,spreads=(10,)): return dict(markers=[dict(marker_id=1,spreads=list(spreads))],placements=list(p))
ok=plan(put(1,0,10),put(2,100,10))
assert verdict(d,ok)==[],verdict(d,ok)
bad={'turned copy on top of the first':plan(put(1,0,10),put(2,100,50,-1)),'overlap 0.02 mm':plan(put(1,0,10),put(2,99.98,10)),'out of the cloth':plan(put(1,0,9),put(2,100,10)),
 'wrong total':plan(put(1,0,10)),'too many plies':(dict(d,order={'S':180}),plan(put(1,0,10),put(2,100,10),spreads=(90,))),'mirrored':plan(put(1,0,10),dict(put(2,0,0),vertices=[[200-a,10+b] for a,b in hexa]))}
for n,o in bad.items():
    e=verdict(*(o if isinstance(o,tuple) else (d,o)));assert e,n;print('rejected',n,'->',e[0][:60])
many=dict(d,order={'S':9});e=verdict(many,plan(*[put(i+1,100*i,10) for i in range(9)],spreads=(1,)));assert e;print('rejected 9 sets ->',e[0])
assert verdict(many,plan(*[put(i+1,100*i,10) for i in range(9)],spreads=(1,)),None,None)==[]
# 80 plies is the limit of one spread; a marker may be spread several times.
for spreads,fine in (([80,80,40],True),([50,40],True),([80],True),([81],False),([80,81],False)):
    e=verdict(dict(d,order={'S':2*sum(spreads)}),plan(put(1,0,10),put(2,100,10),spreads=spreads));assert (e==[])==fine,(spreads,e);print('spreads',spreads,'accepted' if fine else 'rejected -> '+e[0])
from master import export
m=export([(((2,),200,'',[put(1,0,10),put(2,100,10)]),200)],80);assert m['markers']==[dict(marker_id=1,spreads=[80,80,40])] and len(m['placements'])==2,m['markers'];print('export keeps one marker for 200 plies')
# git88/check.py alone, which has no Shapely behind it.
from git88.check import check
sq=[[0,0],[100,0],[100,100],[0,100]];ell=[[0,0],[100,0],[100,30],[30,30],[30,80],[0,80]];nan=float('nan')
def alone(v,polys,sets=None,qty=1,extra=(),mode='free'):
    sets=sets or range(1,len(polys)+1);d=dict(W=300,order={'S':len(set(sets))},pieces=[dict(id='R',size='S',quantity=qty,vertices=v)])
    return check(d,dict(markers=[dict(marker_id=1,spreads=[1]),*extra],placements=[dict(marker_id=1,set_id=i,size='S',piece_id='R',vertices=p) for i,p in zip(sets,polys)]),mode=mode)
at=lambda v,x,y,g=1:[[x+g*a,y+g*b] for a,b in v];turned=at(ell,200,80,-1)
wrong={'square on a square, 0.005 mm off':alone(sq,[sq,at(sq,.005,0)]),'L on an L, 0.005 mm off':alone(ell,[ell,at(ell,.005,.005)]),'square turned onto itself':alone(sq,[sq,at(sq,100,100,-1)]),
 'marker without pieces':alone(sq,[sq],extra=[dict(marker_id=2,spreads=[50])]),'one NaN corner':alone(sq,[[[nan,0],*sq[1:]]]),'all NaN':alone(sq,[[[nan,nan]]*4]),'infinite corner':alone(sq,[[[float('inf'),0],*sq[1:]]]),
 'turned square in mode one':alone(sq,[sq,at(sq,200,100,-1)],mode='one'),'turned set in mode one':alone(ell,[ell,turned],mode='one'),'mixed set in mode set':alone(ell,[ell,turned],sets=[1,1],qty=2,mode='set')}
for n,r in wrong.items(): print('check.py',n,'-> NOT REJECTED' if r['ok'] else '-> '+r['err'][0][:60])
assert not any(r['ok'] for r in wrong.values())
right={'touching squares':alone(sq,[sq,at(sq,100,0)]),'L in the notch of an L':alone(ell,[ell,at(ell,130,110,-1)]),'overlap within 0.01 mm':alone(sq,[sq,at(sq,99.995,0)]),'turned set in mode set':alone(ell,[ell,turned],mode='set'),'mixed set in mode free':alone(ell,[ell,turned],sets=[1,1],qty=2)}
for n,r in right.items(): assert r['ok'],(n,r['err'])
print('check.py accepts',', '.join(right))
# strict.py passes the mode on.
d2=dict(W=300,order={'S':2},pieces=[dict(id='R',size='S',quantity=1,vertices=ell)]);o2=dict(markers=[dict(marker_id=1,spreads=[1])],placements=[dict(marker_id=1,set_id=i+1,size='S',piece_id='R',vertices=v) for i,v in enumerate((ell,turned))])
assert verdict(d2,o2,mode='set')==[] and verdict(d2,o2,mode='one');print('strict.py tells mode one from mode set')
print('all good')
