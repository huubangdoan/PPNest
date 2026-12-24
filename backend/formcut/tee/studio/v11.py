from product11 import analyze,predict
from v10 import V10,ThreadingHTTPServer,lock,ids
from predict11 import flat,root,views
from pathlib import Path
from PIL import Image
from io import BytesIO
import json,base64,os

pages=Path(__file__).resolve().parents[4]/'frontend/formcut'

def result(d):
 return dict(draft=d,paths=[dict(name=k,points=v.round(2).tolist()) for k,v in flat(d)])
class Studio(V10):
 def do_GET(self):
  path=self.path.split('?')[0]
  if path in ['/','/studio','/lab','/assembly','/v10','/experiments','/dataset','/review']:return self.reply((pages/'index.html').read_bytes(),'text/html; charset=utf-8')
  if path in ['/editor','/pink-blouse.html','/green-tee.html']:
   return self.reply((pages/'index.html').read_bytes(),'text/html; charset=utf-8')
  if path=='/recognition-report':return self.reply((root/'recognition.json').read_bytes())
  if path in ['/work.js','/room.js','/work.css']:
   return self.reply((pages/path[1:]).read_bytes(),'text/css' if path.endswith('css') else 'text/javascript')
  if path=='/check-results':return self.reply((root/'assembly-checks.json').read_bytes())
  if path=='/body-profiles':
   from size10 import forms
   return self.reply(forms)
  if path=='/examples':
   from size10 import profiles
   return self.reply(profiles)
  if path in ['/results.csv','/summary.json']:
   return self.reply((root/('index.json' if path.endswith('json') else 'results.csv')).read_bytes(),'application/json' if path.endswith('json') else 'text/csv')
  if path=='/example.jpg' and os.getenv('FORMCUT_EXAMPLE'):
   return self.reply(Path(os.environ['FORMCUT_EXAMPLE']).read_bytes(),'image/jpeg')
  if path.startswith('/run/'):
   gid=path[5:]
   if gid not in ids|{'photo'}:return self.send_error(404)
   f=root/'patterns'/f'{gid}.json'
   if not f.exists():return self.send_error(404)
   files=[Path(os.getenv('FORMCUT_EXAMPLE',''))] if gid=='photo' else [Path('gcd/split9/test')/gid/(v+'.png') for v in views]
   data=result(json.loads(f.read_text()))
   if all(x.is_file() for x in files):
    with lock:
     prepared,hints=analyze([Image.open(x) for x in files]+[None]*(4-len(files)))
     # The sample photo uses the live predictor. Benchmark cases keep their saved drafts.
     if gid=='photo':data=result(predict(prepared,hints)[0])
     data['recognition']=hints
   if gid in ids:
    data['record']=json.loads((root/'records'/f'{gid}.json').read_text())
    data['before']=json.loads((Path('bench10/records')/f'{gid}.json').read_text())
   return self.reply(data)
  return super().do_GET()
 def do_POST(self):
  if self.path not in ['/recognize','/predict','/preview11','/prepare','/supplement','/stitch','/fit11','/similar']:return super().do_POST()
  try:
   n=int(self.headers['Content-Length'])
   if not 0<n<=36000000:raise ValueError('Use smaller photos')
   body=json.loads(self.rfile.read(n))
   with lock:
    if self.path=='/similar':
     from similar11 import similar
     return self.reply(similar(body))
    if self.path in ['/preview11','/fit11','/stitch','/prepare','/supplement']:
     from quality11 import inspect,generate
     if self.path in ['/prepare','/supplement']:
      if self.path=='/supplement':
       from quality11 import supplement
       body=supplement(body)
      _,review=inspect(body)
      return self.reply(dict(**result(body),review=review))
     out=generate(body)
     return self.reply(out)
    images=[]
    for v in views:
     if not body.get(v):images.append(None);continue
     im=Image.open(BytesIO(base64.b64decode(body[v].split(',')[1],validate=True)))
     if im.width*im.height>20000000:raise ValueError('Maximum 20 MP per image')
     images.append(im)
    if images[0] is None:raise ValueError('Include a front view')
    prepared,hints=analyze(images)
    if self.path=='/recognize':return self.reply(hints)
    from structure11 import check_choice
    draft,alternative=predict(prepared,hints,check_choice(body.get('choice')))
    return self.reply(dict(**result(draft),recognition=hints,alternative=alternative))
  except Exception as exc:return self.reply(dict(error=str(exc)),code=400)
if __name__=='__main__':
 from threading import Thread
 from similar11 import garments
 Thread(target=garments,daemon=True).start()
 ThreadingHTTPServer(('127.0.0.1',int(os.getenv('FORMCUT_PORT','8775'))),Studio).serve_forever()
