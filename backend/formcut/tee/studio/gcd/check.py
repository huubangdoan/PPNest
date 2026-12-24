from model import *
import json
r=json.loads((root/'report.json').read_text())
i=r['example']
print('Random held-out design',r['test'][i])
for k in ['front','multi']:
 print(k,'macro',r[k]['macro'],'exact',r[k]['exact'])
 print([names[j] for j in range(8) if r[k]['scores'][i][j]>=r['threshold'][j]])
print('truth',[names[j] for j in range(8) if r['actual'][i][j]])
print('labels',list(json.loads((root/'raw'/(r['test'][i]+'.json')).read_bytes())['pattern']['panels']))
splits=json.loads((root/'splits.json').read_text())
assert len(set(sum(splits.values(),[])))==sum(r['sizes'].values())
img=Image.new('RGB',(960,240),'white')
for j in range(4):
 im=Image.open(root/'views'/f"{r['test'][i]}-{j}.png")
 img.paste(im,(240*j,0))
img.save(root/'example.png')
print(r['threshold'])
