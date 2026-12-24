"""Read contiguous GarmentCodeData batch-00 ZSTD dictionary frames, stock Python 3.14."""
from compression import zstd
from pathlib import Path
import json,re
magic=bytes.fromhex('28b52ffd')
folder=Path('raw6');folder.mkdir(exist_ok=True)
ids=re.findall(rb'rand_[A-Z0-9]{10}',zstd.ZstdDecompressor().decompress(Path('part0').read_bytes()[236:]))
dec=zstd.ZstdDecompressor()
buf=b'';n=0;mesh=None;counts={}
for j in range(68):
 p=Path('part'+str(j))
 if not p.exists() or p.stat().st_size!=8000000:break
 chunk=p.read_bytes()
 if j==0:chunk=chunk[56003:]
 while chunk:
  block=dec.decompress(chunk)
  if block.startswith(bytes.fromhex("03000000801001")):block=b"" if len(block)==1291 else block[7:]
  buf+=block
  chunk=b''
  if dec.eof:
   tail=dec.unused_data
   print('frame end',j,len(tail))
   if magic in tail:
    chunk=tail[tail.index(magic):];dec=zstd.ZstdDecompressor()
  off=0
  while off+4<len(buf):
   size=int.from_bytes(buf[off:off+4],'little')
   if off+4+size>len(buf):break
   val=buf[off+4:off+4+size];off+=4+size
   k=val[:4];counts[k]=counts.get(k,0)+1
   if k==b'ply\n':
    assert mesh is None
    mesh=val
   if k==b'{\n  ':
    assert mesh
    spec=json.loads(val)['pattern']['panels']
    name=folder/ids[n].decode()
    if not name.with_suffix('.ply').exists():
     name.with_suffix('.ply').write_bytes(mesh)
     name.with_suffix('.json').write_bytes(val)
    n+=1;mesh=None
  buf=buf[off:]
print(n,counts,len(buf))
