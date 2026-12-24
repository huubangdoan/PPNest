from vision6 import detect
from pathlib import Path
import json,subprocess
cases={'pink.png':'Sleeveless','victorian.jpg':'Long','sample.png':'Short'}
for p in Path('/tmp').glob('codex-clipboard-786*.png'):cases[str(p)]='Short'
script=Path('sew/sleeves.js').read_text()+'\nconsole.log(JSON.stringify(sleeveEstimate(JSON.parse(require("fs").readFileSync(0)))))'
for path,label in cases.items():
 rows=detect(Path(path).read_bytes())
 res=json.loads(subprocess.check_output(['node','-e',script],input=json.dumps(rows).encode()))
 print(path,res)
 assert res['label']==label
