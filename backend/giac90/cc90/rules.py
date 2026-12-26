"""Contest limits, and the step between an order as typed in and the solver.
Sizes may have any name or be numbers. `gap` is the least distance between two pieces, `edge` the least
distance from a piece to each selvage, both in mm. The solver sees outlines grown by gap/2."""
TABLE,PLIES=8000,80
TARGET_UTILIZATION = 0.91

def area_to_save(used_area, piece_area):
    return max(0.0, used_area - piece_area / TARGET_UTILIZATION)

SPARE=.0005 # mm added around each grown outline; the offset itself falls a few 1e-6 mm short
WORDS=['XXXS','XXS','XS','S','M','L','XL','XXL','XXXL','XXXXL']
def order_of(size):
    """Numbers by value, then letter sizes from small to large, then other names."""
    s=str(size).strip().upper();n=s[:-2].isdigit() and s.endswith('XL') and 'X'*int(s[:-2])+'L' if len(s)<5 else None
    try: return 0,float(s.replace(',','.')),s
    except ValueError: pass
    return (1,WORDS.index(n or s),s) if (n or s) in WORDS else (2,0,s)
def grown(v,by):
    from shapely.geometry import Polygon
    p=Polygon(v).buffer(by+SPARE,join_style='mitre',mitre_limit=1.2)
    # Corners reach at most 1.2 times the offset: close to round, with few extra points.
    # A slot narrower than the gap closes; nothing fits inside it anyway.
    return [list(c) for c in p.exterior.coords[:-1]]
def to_solver(d,gap=0,edge=0):
    """The order in the solver's terms: sizes s000, s001..., pieces p0, p1..., grown outlines."""
    if gap<0 or edge<0: raise SystemExit('gap and edge must not be negative')
    want={str(s):n for s,n in d['order'].items() if n>0};names=sorted(want,key=order_of);code={s:f's{i:03d}' for i,s in enumerate(names)}
    if not names: raise SystemExit('empty order')
    ps=[p for p in d['pieces'] if str(p['size']) in code and p['quantity']>0];ids={};W=d['W']-2*edge+(gap+2*SPARE if gap else 0);out=[]
    for s in names:
        if not any(str(p['size'])==s for p in ps): raise SystemExit(f'size {s} is ordered but has no pieces')
    for p in ps:
        y=[c[1] for c in p['vertices']]
        if max(y)-min(y)>d['W']-2*edge+1e-6: raise SystemExit(f"piece {p['id']} of size {p['size']} is wider than the cloth between the margins")
        out.append(dict(id=ids.setdefault(str(p['id']),f'p{len(ids)}'),size=code[str(p['size'])],quantity=p['quantity'],vertices=grown(p['vertices'],gap/2) if gap else p['vertices']))
    return dict(W=W,order={code[s]:want[s] for s in names},pieces=out),names,{(q['size'],q['id']):(p,q) for p,q in zip(ps,out)}
def from_solver(sol,back,gap=0,edge=0):
    """The solution with the names and outlines of the order as typed in, each marker starting at x = 0."""
    out=[];left={};up=edge-(gap/2+SPARE if gap else 0)
    for q in sol['placements']:
        raw,sent=back[q['size'],q['piece_id']];v=q['vertices'];p=sent['vertices'];o=raw['vertices']
        g=1 if sum((a[0]-v[0][0])*(b[0]-p[0][0])+(a[1]-v[0][1])*(b[1]-p[0][1]) for a,b in zip(v,p))>0 else -1
        if gap: x,y=(sum(a[i]-g*b[i] for a,b in zip(v,p))/len(p) for i in (0,1));v=[[x+g*a,y+g*b] for a,b in o]
        left[q['marker_id']]=min(left.get(q['marker_id'],1e18),min(c[0] for c in v));out.append(dict(q,size=raw['size'],piece_id=raw['id'],vertices=v))
    for q in out:
        # One shift for the whole marker, so that the distances between pieces stay as they are.
        q['vertices']=[[round(c[0]-left[q['marker_id']],6),round(c[1]+up,6)] for c in q['vertices']]
    return dict(sol,placements=out)
