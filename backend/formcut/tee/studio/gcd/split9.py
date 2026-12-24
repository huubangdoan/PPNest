"""Materialize the actual V6 split without modifying training records or source files."""
from pathlib import Path
import json,hashlib,shutil,csv
from collections import Counter
from model import truth,names
from PIL import Image
root=Path(__file__).resolve().parent
dest=root/'split9'
splits=json.loads((root/'splits6.json').read_text())
prior=json.loads((root/'splits.json').read_text())
report=json.loads((root/'report6.json').read_text())
assert splits['test']==report['test']==prior['test']
assert not (set(prior['train']+prior['validation']) & set(splits['test']))
all_ids=sum(splits.values(),[])
assert len(all_ids)==len(set(all_ids))
assert set(all_ids)=={p.stem for p in (root/'raw6').glob('*.json')}
rows=[];seen={};views=['front','back','left','right']
for group,ids in splits.items():
 for index,gid in enumerate(ids):
  raw=root/'raw6'/gid
  spec=json.loads(raw.with_suffix('.json').read_bytes())
  tags=truth(spec['pattern']['panels']).tolist()
  if group=='test':assert tags==report['actual'][index]
  category=['Other','Top','Skirt','Top + skirt','Legs','Top + legs','Mixed','Mixed'][tags[0]+tags[6]*2+tags[7]*4]
  folder=dest/group/gid
  folder.mkdir(exist_ok=True,parents=True)
  paths={'pattern.json':raw.with_suffix('.json'),'mesh.ply':raw.with_suffix('.ply')}
  paths.update({name+'.png':root/'views6'/f'{gid}-{j}.png' for j,name in enumerate(views)})
  for name,source in paths.items():
   target=folder/name
   if not target.exists():shutil.copyfile(source,target)
   assert target.read_bytes()==source.read_bytes(),target
   if name.endswith('.png'):
    with Image.open(target) as image:image.verify()
    if group=='test':assert target.read_bytes()==(root/'views'/source.name).read_bytes()
  for key,buf in [('pattern',json.dumps(spec['pattern'],sort_keys=True).encode()),('mesh',(folder/'mesh.ply').read_bytes()),('views',b''.join((folder/(v+'.png')).read_bytes() for v in views))]:
   digest=(key,hashlib.sha256(buf).digest())
   assert seen.setdefault(digest,group)==group,(gid,key,seen[digest])
  rows.append(dict(split=group,id=gid,category=category,folder=group+'/'+gid,**dict(zip(names,tags))))
 print(group,len(ids),Counter(row['category'] for row in rows if row['split']==group),flush=True)
with (dest/'manifest.csv').open('w',newline='') as f:
 writer=csv.DictWriter(f,fieldnames=rows[0]);writer.writeheader();writer.writerows(rows)
(dest/'splits.json').write_text(json.dumps(splits,indent=1))
print('Verified',len(rows),'garments,',4*len(rows),'images')
