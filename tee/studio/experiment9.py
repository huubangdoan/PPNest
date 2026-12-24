import json
import v8
from fit9.compare import *
for name,path in FILES.items():
 refs=targets([(Path(path).read_bytes(),'Multiple views')])
 def progress(r):print(name,r['step'],r['score'],r['best'],r['stats'],flush=True)
 result=optimize(v8.draft,preset(name),refs,progress)
 result['name']=name
 (ROOT/(name+'.json')).write_text(json.dumps(result))
 print(result['after']['config'],flush=True)
