"""Verify the saved CPU pilot and collect smoke tests, without training."""
import csv,json,hashlib
from pathlib import Path
from collections import Counter
import numpy as np
import torch
from PIL import Image
from recognition11 import root,load,recognize

torch.set_num_threads(2)
_,ck=load()
d=json.loads((root/'recognition.json').read_text())
assert hashlib.sha256((root/'recognition.pt').read_bytes()).hexdigest()==d['sha256']
ds=Path('gcd/split9')
rows=list(csv.DictReader((ds/'manifest.csv').open()))
official={p.split('/')[-1]:k for k,v in json.loads((root/'official-subset.json').read_text()).items() for p in v}
train=set(ck['train'])
assert len(train)==d['train'] and all(official[x]=='training' for x in train)
def signature(r):
 p=json.loads((ds/r['folder']/'pattern.json').read_text())['pattern']['panels']
 return tuple(sorted(len(x['edges']) for x in p.values()))
reserved={signature(r) for r in rows if r['split']=='test' or official.get(r['id'])=='test' or r['split']=='validation' and official.get(r['id']) in ['training','validation']}
assert all(r['split']=='train' and signature(r) not in reserved for r in rows if r['id'] in train)
def single(im):return recognize([im,None,None,None])
photos={'pink':'pink.png','green':'fitting8/green.jpg','white':next(Path.home().glob('Downloads/white-blouse-*.jpg'),None),'slate':Path.home()/'Downloads/311001slate-1660259598.jpg'}
result={k:single(Image.open(p).convert('RGB')) for k,p in photos.items() if p and Path(p).exists()}
for k,im in [('blank',Image.new('RGB',(128,128),'white')),('noise',Image.fromarray(np.random.default_rng(77).integers(0,255,(128,128,3),dtype=np.uint8)))]:
 try:
  r=single(im);assert r['review'] and r['score']<r['threshold'];result[k]=r
 except ValueError as e:result[k]=dict(rejected=str(e))
stats=dict(official=Counter(official.values()),excluded_unmapped=len(rows)-len(official),train=Counter(r['category'] for r in rows if r['id'] in train),part_counts={name:sum(int(r[name]) for r in rows if r['id'] in train) for name in ck['parts']},smoke=result)
(root/'evidence'/'recognition-audit.json').write_text(json.dumps(stats,indent=2,ensure_ascii=False))
print(stats['train'],stats['part_counts'],list(result))
