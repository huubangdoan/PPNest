from test_v3 import make,opts,matches
import csv,json
p=make(opts)
json.dump(dict(garment='blouse',units='mm',allowance_mm=0,dimensions=dict(length=630,bust=980,sleeve=620,neck=142,wrist=192,cuff=36),options=opts,pieces=p),open('victorian.json','w'),indent=2)
with open('victorian.csv','w') as f:
 w=csv.writer(f);w.writerow(['piece','copies','eligible within scale and quantity','set','candidate','scale','shape score'])
 for m in p:
  a=matches(dict(piece=m,size=True,quantity=True))
  r=a['results'][0] if a['results'] else {}
  row=[m['id'],m['quantity'],a['total'],r.get('name'),r.get('id'),r.get('scale'),r.get('score')]
  print(row);w.writerow(row)
print(sum(m['quantity'] for m in p),p[2]['cap_mm'],p[2]['armhole_mm'])
