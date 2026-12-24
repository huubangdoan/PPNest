import v2 as app
from PIL import Image,ImageDraw
import io
for k,d in [('tee',[700,407,215,184]),('trousers',[1040,800,1020,300,400,40]),('shorts',[470,800,1020,290,560,40]),('skirt',[660,740,990,210,1450,35]),('blouse',[660,1040,590,160,220,55])]:
 def gen(d):return app.draft(dict(kind=k,dims=d))
 a=gen(d)
 for j in range(len(d)):
  b=d.copy();b[j]+=5
  assert gen(b)!=a,(k,j)
 for p in a:
  r=app.matches(dict(piece=p,size=False,quantity=False))
  assert r['total']==11593 and len(r['results'])==30
 print(k,[p['id'] for p in a])
