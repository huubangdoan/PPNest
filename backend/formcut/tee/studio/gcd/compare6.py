import json,numpy as np
from PIL import Image,ImageDraw,ImageFont
r=json.load(open('report6.json'))
b=r['baseline']
print(r['sizes'],r['epoch'])
for k in ['front','multi']:
 for model in (b,r):
  print(k,model[k]['overall'],model[k]['exact'],model[k]['macro'])
for n,old,new in zip(r['names'],b['multi']['parts'],r['multi']['parts']):
 print(n,round(old['f1'],3),round(new['f1'],3),new['tp'],new['fp'],new['fn'])
im=Image.new('RGB',(1220,320),'white');d=ImageDraw.Draw(im)
def hit(model,i):
 return (np.array(model['multi']['scores'][i])>=model['threshold'])==np.array(r['actual'][i])
for j,i in enumerate(r['random']):
 id=r['test'][i];p=Image.open('views6/'+id+'-0.png')
 im.paste(p,(244*j,0))
 print(id,hit(b,i).sum(),hit(r,i).sum(),np.array(r['names'])[~hit(r,i)])
 d.text((j*244+42,255),f"V5  {hit(b,i).sum()}/8    V6  {hit(r,i).sum()}/8",fill='#126f64',font=ImageFont.truetype('DejaVuSans-Bold.ttf',18))
 d.text((j*244+52,286),id,fill='#365066',font=ImageFont.truetype('DejaVuSans.ttf',14))
im.save('examples6.png')
