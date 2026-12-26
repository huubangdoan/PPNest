"""Lam hong mot ket qua dung theo tung loai loi; bo kiem tra phai bat duoc het."""
import copy,json,sys,os
sys.path.insert(0,os.path.dirname(__file__));from check import check
i=json.load(open(os.environ.get('DATA','../dataset-final')+'/44720.json',encoding='utf-8'));g=json.load(open('ket-qua/44720.json',encoding='utf-8'))
assert check(i,g)['ok']
def bad(name,f,**k):
    o=copy.deepcopy(g);f(o);r=check(i,o,**k);print('BAT DUOC' if not r['ok'] else '!!! BO SOT',name,'|',*r['err'][:1]);return not r['ok']
P='placements'
def shift(o,n,dx,dy):o[P][n]['vertices']=[[x+dx,y+dy] for x,y in o[P][n]['vertices']]
def mirror(o):o[P][0]['vertices']=[[-x+3000,y] for x,y in o[P][0]['vertices']]
def stack(o):
    a=o[P][0]['vertices'];n=1;b=o[P][n]['vertices'];shift(o,n,a[0][0]-b[0][0],a[0][1]-b[0][1])
def dup(o):a=copy.deepcopy(o[P][0]);o[P].append(a)
def swapset(o):
    a=o[P][0];b=next(q for q in o[P] if q['size']!=a['size'] and q['marker_id']==a['marker_id']);a['set_id'],b['set_id']=b['set_id'],a['set_id']
def right(o):
    n=max(range(len(o[P])),key=lambda n:max(v[0] for v in o[P][n]['vertices']) if o[P][n]['marker_id']==1 else -1);return n
ok=[bad('bo mot manh',lambda o:o[P].pop()),bad('trung manh',dup),bad('lap lop',lambda o:o['markers'][0]['spreads'].append(1)),bad('lop le',lambda o:o['markers'][0].update(spreads=[1.5])),
 bad('ra ngoai kho',lambda o:shift(o,0,0,2000)),bad('ra truoc x=0',lambda o:shift(o,0,-20000,0)),bad('lat guong',mirror),bad('chong hinh',stack),bad('doi set_id',swapset),
 bad('doi 1 dinh 0.05',lambda o:o[P][3]['vertices'][0].__setitem__(0,o[P][3]['vertices'][0][0]+.05)),
 bad('ban ngan',lambda o:None,table=5000),bad('it lop',lambda o:None,plies=20),bad('it bo',lambda o:None,sets=3),bad('1 chieu',lambda o:None,mode='one'),bad('moi bo 1 chieu',lambda o:None,mode='set')]
# cham nhau duoc phep; chong 0.005 duoc phep; 0.05 thi khong
def pair(gap):
    q=[[0,0],[100,0],[100,100],[0,100]];I={'W':200,'order':{'M':1},'pieces':[{'id':'a','size':'M','quantity':2,'vertices':q}]}
    return check(I,{'markers':[{'marker_id':1,'spreads':[1]}],'placements':[{'marker_id':1,'set_id':1,'size':'M','piece_id':'a','vertices':[[x+d,y] for x,y in q]} for d in(0,100+gap)]})['ok']
t=(pair(0),pair(-.005),not pair(-.05),not pair(-100));print('cham/dung sai:',t);sys.exit(not(all(ok) and all(t)))
