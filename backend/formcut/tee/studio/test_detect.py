from vision import detect
from pathlib import Path
for p in [Path('victorian.jpg'),Path('sample.png'),*Path('/tmp').glob('codex-clipboard-786*.png'),Path('../front.png')]:
 print(p.name,[r['kind'] for r in detect(p.read_bytes())])
