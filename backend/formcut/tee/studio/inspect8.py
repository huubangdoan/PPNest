from vision8 import detect
from fitting8.sleeves import predict
import numpy as np
for path in ['fitting8/green.jpg','pink.png','sample.png','victorian.jpg']:
 rows=detect(open(path,'rb').read())
 print(path,len(rows))
 for row in rows:
  f=row['features'];print(row['kind'],[round(f[k],2) for k in ['aspect','split','top','high','reach']],np.round(predict([row])['scores'],2))
