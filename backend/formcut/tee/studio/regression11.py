"""Repeat the assembly audit without changing the frozen V11 image benchmark."""
from quality11 import generate,supplement
from pathlib import Path
import json
from multiprocessing import get_context
base=Path('bench11')
def run(path):
 try:
  d=json.loads(path.read_text())
  r=generate(d)
  repair=None
  if len(r['review']['groups'])>1 and not (r['review']['direction'] or r['review']['length']):
   try:
    candidate=supplement(d)
    proposed=generate(candidate)
    repair=dict(eligible='vertices' in proposed,added=candidate['evidence']['additional_pairs'],issues=proposed['review']['issues'])
   except ValueError:pass
  return str(path),dict(ready='vertices' in r,repair=repair,issues=r['review']['issues'],groups=len(r['review']['groups']),stats=r.get('stats'),fit=r.get('fit'))
 except Exception as e:return str(path),dict(ready=False,issues=[str(e)])
if __name__=='__main__':
 paths=sorted((base/'patterns').glob('rand*.json'))
 assert len(paths)==92
 with get_context('fork').Pool(4) as pool:
  out=dict(pool.imap(run,paths))
 print('Render eligible',sum(r['ready'] for r in out.values()))
 (base/'assembly-checks.json').write_text(json.dumps(out,indent=1))
