"""Rebuild frozen pre-repair examples from saved pieces for the renderer regression only."""
from pathlib import Path
import json
from fit9.drape import simulate
from form11 import preview
out=Path('/tmp/formcut-qa')
out.mkdir(exist_ok=True)
read=lambda path:json.loads(Path(path).read_text())
for name,block in [('blouse',read('fit9/pink-after.json')),('skirt',read('bench10/drafts/rand_4D67COCM29.json')['blocks'][1])]:
 result=simulate(block['pieces'])
 (out/(name+'.json')).write_text(json.dumps(result))
 print(name,result['stats'])
(out/'before.json').write_text(json.dumps(preview(read('bench11/patterns/photo.json'))))
