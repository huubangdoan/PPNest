from v3 import draft,matches
import itertools,json
opts=dict(fit='fitted',sleeve='bishop',collar='stand',closure='buttons',cuff='buttoned',bow=True,bowTrim=True,wristTrim=True,neckTrim=True,fullness=1.8,neckRatio=1.5,wristRatio=2,bowRatio=1.6)
def make(o):return draft(dict(kind='blouse',dims=[630,980,620,142,192,36],options=o))
if __name__=='__main__':
 p=make(opts)
 print([(m['id'],m['quantity']) for m in p])
 assert len(p)==11
 for m in p:
  assert matches(dict(piece=m,size=False,quantity=False))['total']==11593
 for fit,sleeve,collar,cuff,closure,bow in itertools.product(['regular','fitted','flared'],['bishop','plain'],['stand','none'],['buttoned','none'],['buttons','none'],[True,False]):
  parts=make(dict(opts,fit=fit,sleeve=sleeve,collar=collar,cuff=cuff,closure=closure,bow=bow))
  names=[x['id'] for x in parts]
  assert ('Cuff' in names)==(cuff=='buttoned') and ('Bow tail' in names)==bow and ('Stand' in names)==(collar=='stand')
 print('96 configurations passed')
