"""Kiem tra ket qua theo muc 6 cua de, doc lap voi phan giac (chi dung thu vien chuan).
python check.py IN.json OUT.json [--mode free|set|one] [--max-plies N] [--max-sets N] [--table MM] [--gap MM] [--edge MM]"""
import functools,json,math,sys
TOL=0.01
def area(v):return sum(v[i][0]*v[(i+1)%len(v)][1]-v[(i+1)%len(v)][0]*v[i][1] for i in range(len(v)))/2
def inside(p,v):
    r=False;j=len(v)-1
    for i in range(len(v)):
        if (v[i][1]>p[1])!=(v[j][1]>p[1]) and p[0]<(v[j][0]-v[i][0])*(p[1]-v[i][1])/(v[j][1]-v[i][1])+v[i][0]:r=not r
        j=i
    return r
def dist(p,a,b):
    dx,dy=b[0]-a[0],b[1]-a[1];l=dx*dx+dy*dy;t=0 if l==0 else max(0,min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l))
    return math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)
def depth(p,v):return min(dist(p,v[i-1],v[i]) for i in range(len(v))) if inside(p,v) else 0.
def cross(a,b,c):return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
@functools.lru_cache(4096)
def core(v):
    """Mot diem nam sau ben trong hinh: giua doan cat rong nhat tren vai duong ngang."""
    lo,hi=min(p[1] for p in v),max(p[1] for p in v);best=(-1.,v[0])
    for k in range(1,16):
        y=lo+(hi-lo)*(k-.37)/15.26;xs=sorted(a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]) for a,b in zip(v,v[1:]+v[:1]) if (a[1]>y)!=(b[1]>y))
        for a,b in zip(xs[::2],xs[1::2]):best=max(best,(depth(((a+b)/2,y),v),((a+b)/2,y)))
    return best[1]
def overlap(P,Q):
    """Do sau chong lan: dinh, trung diem canh va diem tren cac doan cat nhau nam sau trong hinh kia."""
    # Hai hinh gan trung nhau co moi dinh sat bien hinh kia, nen phai thu them mot diem ben trong.
    m=max(depth(core(tuple(map(tuple,A))),B) for A,B in((P,Q),(Q,P)))
    for A,B in((P,Q),(Q,P)):
        bx=(min(p[0] for p in B),max(p[0] for p in B),min(p[1] for p in B),max(p[1] for p in B))
        for i in range(len(A)):
            a,b=A[i-1],A[i]
            if max(a[0],b[0])<bx[0] or min(a[0],b[0])>bx[1] or max(a[1],b[1])<bx[2] or min(a[1],b[1])>bx[3]:continue
            ts=[0.,1.];dx,dy=b[0]-a[0],b[1]-a[1]
            for j in range(len(B)):
                c,d=B[j-1],B[j];q=dx*(d[1]-c[1])-dy*(d[0]-c[0])
                if abs(q)>1e-12:
                    t=((c[0]-a[0])*(d[1]-c[1])-(c[1]-a[1])*(d[0]-c[0]))/q;u=((c[0]-a[0])*dy-(c[1]-a[1])*dx)/q
                    if -1e-9<=t<=1+1e-9 and -1e-9<=u<=1+1e-9:ts.append(min(1,max(0,t)))
            ts.sort()
            for t in ts+[(x+y)/2 for x,y in zip(ts,ts[1:])]:m=max(m,depth((a[0]+t*dx,a[1]+t*dy),B))
    return m
def near(P,Q,g):
    """Khoang cach hai hinh khong chong nhau, luon dat tai mot dinh; vo cung neu khong dinh nao cach hinh kia duoi g."""
    m=math.inf
    for A,B in((P,Q),(Q,P)):
        x0,x1=min(p[0] for p in B)-g,max(p[0] for p in B)+g;y0,y1=min(p[1] for p in B)-g,max(p[1] for p in B)+g
        for p in A:
            if x0<p[0]<x1 and y0<p[1]<y1:m=min(m,min(dist(p,B[i-1],B[i]) for i in range(len(B))))
    return m
def check(inp,out,mode='free',plies=None,sets=None,table=None,gap=0,edge=0):
    # Ten co va ma chi tiet co the la chu hoac so.
    err=[];W=inp['W'];P={(str(p['size']),str(p['id'])):dict(p,id=str(p['id'])) for p in inp['pieces']};order={str(k):v for k,v in inp['order'].items() if v>0};gap,edge=gap or 0,edge or 0
    out=dict(out,placements=[dict(q,size=str(q['size']),piece_id=str(q['piece_id'])) for q in out['placements']])
    M={m['marker_id']:m['spreads'] for m in out['markers']};by={k:[] for k in M};got={k:0 for k in order};info=[];worst=0.
    if len(M)!=len(out['markers']):err.append('trung marker_id')
    for q in out['placements']:
        if q['marker_id'] not in by:err.append(f"marker la {q['marker_id']}")
        else:by[q['marker_id']].append(q)
    fabric=used=0.
    for k,qs in by.items():
        sp=M[k];n=sum(sp)
        if not sp or any(type(s) is not int or s<=0 for s in sp):err.append(f'marker {k}: so lop sai {sp}')
        if plies and max(sp)>plies:err.append(f'marker {k}: qua so lop')
        if not qs:err.append(f'marker {k}: khong co chi tiet nao')
        S={};polys=[]
        for q in qs:
            key=(q['size'],q['piece_id']);v=q['vertices']
            if key not in P:err.append(f'marker {k}: chi tiet la {key}');continue
            o=P[key]['vertices']
            if len(o)!=len(v):err.append(f'marker {k}: sai so dinh {key}');continue
            if not all(math.isfinite(c) for p in v for c in p):err.append(f'marker {k}: {key} toa do khong huu han');continue
            def dev(s):
                tx=(max(a[0]-s*b[0] for a,b in zip(v,o))+min(a[0]-s*b[0] for a,b in zip(v,o)))/2;ty=(max(a[1]-s*b[1] for a,b in zip(v,o))+min(a[1]-s*b[1] for a,b in zip(v,o)))/2
                return max(max(abs(a[0]-s*b[0]-tx),abs(a[1]-s*b[1]-ty)) for a,b in zip(v,o))
            d0,d1=dev(1),dev(-1);flip=d1<d0
            if min(d0,d1)>TOL:err.append(f'marker {k}: {key} sai hinh/goc {min(d0,d1):.3f}')
            if min(p[0] for p in v)<-TOL or min(p[1] for p in v)<edge-TOL or max(p[1] for p in v)>W-edge+TOL:err.append(f'marker {k}: {key} ra ngoai vai')
            e=S.setdefault(q['set_id'],{'size':set(),'n':{},'f':set()});e['size'].add(q['size']);e['n'][q['piece_id']]=e['n'].get(q['piece_id'],0)+1
            if min(d0,d1)<=TOL and not(d0<=TOL and d1<=TOL):e['f'].add(flip)
            polys.append((min(p[0] for p in v),max(p[0] for p in v),min(p[1] for p in v),max(p[1] for p in v),v,key))
        c={}
        for i,e in S.items():
            if len(e['size'])!=1:err.append(f'marker {k} bo {i}: lan co');continue
            s=next(iter(e['size']));need={p['id']:p['quantity'] for (z,_),p in P.items() if z==s and p['quantity']>0}
            if e['n']!=need:err.append(f'marker {k} bo {i}: thieu/thua chi tiet')
            if (mode=='set' and len(e['f'])>1) or (mode=='one' and True in e['f']):err.append(f'marker {k} bo {i}: sai chieu')
            c[s]=c.get(s,0)+1
        if sets and len(S)>sets:err.append(f'marker {k}: qua so bo')
        for s,x in c.items():got[s]=got.get(s,0)+x*n
        L=max((p[1] for p in polys),default=0.);a=sum(abs(area(p[4])) for p in polys);fabric+=L*n;used+=a*n
        if table and L>table+TOL:err.append(f'marker {k}: dai hon ban')
        polys.sort(key=lambda p:p[0])
        for i,p in enumerate(polys):
            for q in polys[i+1:]:
                if q[0]>=p[1]+gap:break
                if gap and q[2]<p[3]+gap and p[2]<q[3]+gap:
                    g=near(p[4],q[4],gap)
                    if g<gap-TOL:err.append(f'marker {k}: {p[5]} cach {q[5]} {g:.3f}')
                if q[0]<p[1] and q[2]<p[3] and p[2]<q[3]:
                    if p[4]==q[4]:o=99.
                    else:o=overlap(p[4],q[4])
                    worst=max(worst,o)
                    if o>TOL:err.append(f'marker {k}: {p[5]} chong {q[5]} {o:.3f}')
        info.append((k,c,n,L,100*a/(L*W) if L else 0))
    if got!=order:err.append(f'sai don hang {got} != {order}')
    return dict(ok=not err,err=err,eff=100*used/(fabric*W) if fabric else 0,fabric_m=fabric/1000,used=used,area=fabric*W,overlap=worst,markers=info)
if __name__=='__main__':
    a=sys.argv;g=lambda n,t:t(a[a.index(n)+1]) if n in a else None
    r=check(json.load(open(a[1],encoding='utf-8')),json.load(open(a[2],encoding='utf-8')),g('--mode',str) or 'free',g('--max-plies',int),g('--max-sets',int),g('--table',float),g('--gap',float),g('--edge',float))
    for k,c,n,L,e in r['markers']:print(f'  so do {k}: {c} x {n} lop, {L/1000:.3f} m, {e:.2f}%')
    print('HOP LE' if r['ok'] else 'KHONG HOP LE',*r['err'][:8],f"| hieu suat {r['eff']:.3f}% | vai {r['fabric_m']:.2f} m | chong {r['overlap']:.4f} mm");sys.exit(not r['ok'])
