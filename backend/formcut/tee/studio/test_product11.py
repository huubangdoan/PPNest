"""Regression tests for product photos without access to personal images."""
import unittest,json
from pathlib import Path
from copy import deepcopy
import numpy as np
from PIL import Image
from product11 import prepare
from quality11 import supplement,inspect
from predict11 import pack,forward,decode,load,root,dataset
from assembly10 import graph

class Product(unittest.TestCase):
 def test_all_views(self):
  from product11 import clean
  for gid in json.loads((dataset/'splits.json').read_text())['test']:
   images=[Image.open(dataset/'test'/gid/(v+'.png')) for v in ('front','back','left','right')]
   # Every image uses one outline path, so allow only boundary-pixel changes.
   self.assertLess(np.abs(pack(images)-pack(clean(images)[0])).mean(),.01,gid)
 def test_isolation(self):
  a=np.full((140,100,3),255,'uint8')
  a[10:120,30:80]=[210,210,250]
  a[35:60,45:55]=255
  a[1:4,2:5]=0
  out,flags=prepare(Image.fromarray(a))
  mask=np.asarray(out)<190
  self.assertTrue(flags.get('isolated'))
  self.assertFalse(mask[2,3] or mask[40,47])
  self.assertTrue(mask[36,34])
  a[:,0:25]=255;a[40:100,2:25]=0
  self.assertTrue(prepare(Image.fromarray(a))[1]['multiple'])
 def test_print_and_folds(self):
  a=np.full((200,200,3),255,'uint8')
  a[20:180,40:160]=20;a[60:64,80:90]=255;a[80:120,70:130]=[240,60,60]
  m=np.asarray(prepare(Image.fromarray(a))[0])<190
  self.assertTrue(m[20:180,40:160].all())
  a[:]=255;a[20:180,40:160]=225;a[20:180,50:160:12]=130
  m=np.asarray(prepare(Image.fromarray(a))[0])<190
  self.assertTrue(m[22:178,42:158].all())
 def test_structure(self):
  from product11 import predict,analyze
  gid=json.loads((dataset/'splits.json').read_text())['validation'][0]
  p,h=analyze([Image.open(dataset/'validation'/gid/'front.png'),None,None,None])
  for neck in ('round','v','square'):
   d,_=predict(p,h,dict(category='Top',parts={'Sleeves':True,'Collar':False,'Hood':False},neck=neck))
   self.assertEqual(d['evidence']['structure']['neck'],neck)
   self.assertEqual(d['evidence']['structure']['unmatched'],[])
  for sleeves in (True,False):
   d,_=predict(p,h,dict(category='Top',parts={'Sleeves':sleeves,'Hood':False}))
   names=d['pattern']['panels']
   self.assertEqual(any('sleeve' in k for k in names),sleeves)
   self.assertFalse(any('skirt_' in k and 'cuff' not in k for k in names))
   used=[(x['panel'],x['edge']) for s in d['pattern']['stitches'] for x in s[:2]]
   self.assertEqual(len(used),len(set(used)))
   self.assertTrue(all(k in names for k,_ in used))
 def test_interior_is_ignored(self):
  from product11 import analyze,predict
  rng=np.random.default_rng(3);out=[]
  for fill in (lambda n:np.full((n,3),30),lambda n:rng.integers(0,170,(n,3)),lambda n:np.tile([200,40,60],(n,1))):
   a=np.full((300,300,3),255,'uint8')
   m=np.zeros((300,300),bool);m[60:260,90:210]=True;m[60:120,40:260]=True;m[60:75,130:170]=False
   a[m]=fill(m.sum());p,h=analyze([Image.fromarray(a),None,None,None]);d,_=predict(p,h)
   out.append((np.asarray(p[0]).tobytes(),h,d))
  self.assertEqual(out[0],out[1]);self.assertEqual(out[0],out[2])
 def test_every_seam_closes(self):
  from product11 import analyze,predict
  from sew11 import lengths,ends
  for gid in json.loads((dataset/'splits.json').read_text())['validation'][:12]:
   p,h=analyze([Image.open(dataset/'validation'/gid/'front.png'),None,None,None]);d,_=predict(p,h)
   self.assertTrue(d['evidence']['sewing']['checked'],gid)
   self.assertFalse(inspect(d)[1]['issues'],gid)
   L=lengths(d['pattern']['panels']);rows=d['pattern']['stitches']
   uneven=sum(abs(L[a]-L[b])>.1 for a,b in map(ends,rows))
   self.assertLessEqual(uneven,d['evidence']['sewing']['gathered'],gid)
   sewn={e for s in rows for e in ends(s)}
   for k,q in d['pattern']['panels'].items():
    for i,e in enumerate(q['edges']):self.assertNotEqual((k,i) in sewn,bool(e.get('opening')))
 def test_symmetric_outline_gets_pairs(self):
  from product11 import analyze,predict
  from structure11 import paired
  a=np.full((300,300,3),255,'uint8');a[50:260,95:205]=40
  for i in range(70):a[50+i//2:115+i//3,95-i]=40;a[50+i//2:115+i//3,204+i]=40
  p,h=analyze([Image.fromarray(a),None,None,None])
  self.assertGreater(h['symmetry'],.95)
  for choice in (None,dict(category='Top',parts={'Sleeves':True})):
   self.assertTrue(paired(predict(p,h,choice)[0]['pattern']['panels']))
 def test_tee_is_cut_from_its_outline(self):
  from product11 import analyze,predict
  from assembly10 import edges
  a=np.full((420,400,3),255,'uint8');y,x=np.mgrid[:420,:400];c=abs(x-199.5)
  # Body 200 px wide, 300 px tall, with sloping short sleeves and a shallow neck.
  body=(c<=100)&(y>=50+.28*c)&(y<350);sleeve=(c>85)&(c<175)&(y>=50+.28*c+.35*(c-85).clip(0))&(y<175-.0*c)
  m=(body|sleeve)&~((c<34)&(y<66-c*.2));a[m]=20
  p,h=analyze([Image.fromarray(a),None,None,None]);choice=dict(category='Top',parts={'Sleeves':True},neck=None)
  d,_=predict(p,h,choice);q=d['pattern']['panels']
  self.assertEqual(set(q),{'front','back','sleeve_left','sleeve_right'})
  size=lambda k:np.ptp(np.vstack(edges(q[k],1)),axis=0)
  self.assertAlmostEqual(size('front')[0]/size('front')[1],200/300,delta=.03)
  self.assertFalse(inspect(d)[1]['issues'])
  # Real measurements override the assumed size.
  d,_=predict(p,h,dict(choice,width=48,length=66));q=d['pattern']['panels']
  self.assertAlmostEqual(size('front')[0],48,delta=1);self.assertAlmostEqual(size('front')[1],66,delta=1)
 def test_locked_edges(self):
  d=json.loads(Path('bench10/joined.json').read_text());original=deepcopy(d)
  _,_,links,_,_=graph(d)
  d['pattern']['stitches'].pop()
  for name,i in links[-1][:2]:d['pattern']['panels'][name]['edges'][i]['opening']=True
  before=deepcopy(d)
  try:trial=supplement(d)
  except ValueError:trial=d
  self.assertEqual(d,before)
  self.assertEqual(graph(trial)[2][:len(links)-1],links[:-1])
  self.assertEqual(trial['pattern']['panels'],before['pattern']['panels'])
  self.assertFalse(inspect(original)[1]['issues'])
 def test_options(self):
  rows=json.loads((root/'product-checks.json').read_text())
  count=0
  for gid,r in rows.items():
   if not r['proposed']:continue
   code=forward(load('test',gid)[None])[0]
   th=json.loads((root/'thresholds.json').read_text())
   d=decode(code,*th);alt=decode(code,*th,correspondence=True)
   self.assertEqual(d['pattern']['panels'],alt['pattern']['panels'])
   self.assertEqual(d['properties'],alt['properties'])
   self.assertEqual(len(graph(d)[2]),len(graph(alt)[2]))
   for e in alt['evidence'].get('reassigned_edges',[]):
    self.assertEqual(sorted(a[0] for a in e['previous']),sorted(a[0] for a in e['replacement']))
    count+=1
  self.assertGreater(count,0)

if __name__=='__main__':unittest.main()
