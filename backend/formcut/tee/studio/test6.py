import sys; sys.path.insert(0,"../../GarmentCode")
import json
from pathlib import Path
from vision6 import detect
from modular6 import draft_blouse
from verify6 import compare,verify
from gcd.cnn import recognize
from PIL import Image
import base64
raw=Path('pink.png').read_bytes()
items=detect(raw)
print([(i['kind'],i.get('sleeveless')) for i in items])
assert len(items)==2 and all(i['kind']=='blouse' for i in items)
o=json.loads(Path('victorian.json').read_text())['options']
o.update(sleeve='none',cuff='none',neckTrim=False,bowTrim=False,wristTrim=False)
p=draft_blouse([630,980,620,142,192,36],o)
Path("pink-draft.json").write_text(json.dumps(p))
print([m['id'] for m in p])
assert not any(m['id'] in ('Sleeve','Cuff') for m in p)
result=compare(p,raw);Path('pink-check.png').write_bytes(base64.b64decode(result.pop('img')))
print(result,verify(p)[:2])
if Path('gcd/v6.pt').exists():
 print(recognize(items))
