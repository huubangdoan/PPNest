from vision8 import detect
from fitting8.sleeves import estimate
from PIL import Image
import io
def check(rows,kind,label,style):
 result=estimate(rows);print(len(rows),result)
 assert (result['kind'],result['label'],result['shape'])==(kind,label,style)
for name,k,l,s in [('fitting8/green.jpg','tee','Long','plain'),('sample.png','tee','Short','plain'),('pink.png','blouse','Sleeveless','none'),('victorian.jpg','blouse','Long','bishop')]:
 check(detect(open(name,'rb').read()),k,l,s)
im=Image.open('fitting8/green.jpg')
rows=[]
for j,box in enumerate([(0,85,373,517),(378,0,633,291),(647,0,800,291),(406,293,580,600),(630,293,800,600)]):
 b=io.BytesIO();im.crop(box).save(b,'PNG');rows+=detect(b.getvalue())
check(rows,'tee','Long','plain')
