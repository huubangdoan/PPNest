from v9 import Handler,ThreadingHTTPServer,lock,draft
from pathlib import Path
import json,base64
from score10 import assess
from functools import lru_cache
root=Path('bench10')
ids={r['id'] for r in json.loads((root/'index.json').read_text())}
files={'/blind.json':'bench10/blind.json','/profiles.json':'bench10/profiles.json','/':'v10.html','/metrics.csv':'bench10/metrics.csv','/index.json':'bench10/index.json','/assembly':'bench10/assembly.html','/avatar.js':'bench10/avatar.js','/studio':'v10studio.html','/continuous.json':'bench10/continuous.json','/joined.json':'bench10/joined.json'}
@lru_cache(maxsize=4)
def sewn10(raw):
 from assembly10 import assemble,avatar
 from size10 import morph,profiles
 d=json.loads(raw)
 if 'pieces' in d and 'pattern' not in d:
  from assembly10 import workspace
  if draft(d)!=d['pieces']:raise ValueError('Unsupported or edited workspace schema. Supply GarmentCode seam lines.')
  return workspace(d)
 result=assemble(d);result['avatar']=morph(avatar(),d.get('profile',profiles['Regular']))[0]
 return result
class V10(Handler):
 def do_GET(self):
  path=self.path.split('?')[0]
  if path in files:
   f=Path(files[path])
   return self.reply(f.read_bytes(),{'.html':'text/html; charset=utf-8','.js':'text/javascript','.csv':'text/csv','.json':'application/json'}[f.suffix])
  if path.startswith('/case/'):
   _,_,gid,file=path.split('/') if path.count('/')==3 else ['']*4
   if gid not in ids:return self.send_error(404)
   if file in ['front.png','back.png','left.png','right.png','pattern.json']:
    return self.reply((Path('gcd/split9/test')/gid/file).read_bytes(),'image/png' if file.endswith('png') else 'application/json')
   if file in ['drafts','records']:return self.reply((root/file/(gid+'.json')).read_bytes())
   return self.send_error(404)
  if path=='/avatar':
   from assembly10 import avatar
   return self.reply(avatar())
  return super().do_GET()
 def do_POST(self):
  if self.path not in ['/stitch','/rescore','/audit']:return super().do_POST()
  try:
   n=int(self.headers['Content-Length'])
   if n>2000000:raise ValueError('Pattern exceeds 2 MB')
   raw=self.rfile.read(n)
   with lock:
    if self.path=='/stitch':return self.reply(sewn10(raw))
    d=json.loads(raw)
    if self.path=='/audit':
     from assembly10 import audit
     return self.reply(audit(d))
    gid=d['id']
    if gid not in ids:raise ValueError('Unknown test ID')
    from reconstruct10 import visual,views
    from PIL import Image
    folder=Path('gcd/split9/test')/gid
    if 'blocks' in d:
     blocks=d['blocks']
     if not 1<=len(blocks)<=4:raise ValueError('Invalid block count')
     for b in blocks:
      if draft(b)!=b['pieces']:raise ValueError('Apply your measurements first.')
    else:
     from reconstruct10 import reconstruct
     blocks,_=reconstruct([Image.open(folder/(v+'.png')) for v in views])
    scores=visual(blocks,[Image.open(folder/(v+'.png')) for v in views])
    return self.reply(dict(views=scores,visual=sum(s['score'] for s in scores)/4,**assess(gid,dict(blocks=blocks))))
  except Exception as e:self.reply({'error':str(e)},code=400)
if __name__=='__main__':ThreadingHTTPServer(('127.0.0.1',8774),V10).serve_forever()
