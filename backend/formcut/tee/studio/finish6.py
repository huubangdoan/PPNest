s=open('v6.py').read().replace('from verify6 import verify','from verify6 import verify,compare\nimport base64').replace('    if self.path=="/verify":return self.reply(verify(json.loads(raw)))','''    if self.path=="/verify":
     request=json.loads(raw);parts=request['pieces']
     photo=request.get('photo')
     overlap=compare(parts,base64.b64decode(photo.split(',')[1])) if photo else None
     return self.reply(dict(rows=verify(parts),overlap=overlap))''')
open('v6.py','w').write(s)
s=open('v6.html').read().replace("try{const rows=await call('verify',pieces)","""try{
 const photoData=kind==='blouse'&&!photo.hidden&&applied.sleeve==='none'?await asURL(await (await fetch(photo.src)).blob()):null
 const {rows,overlap}=await call('verify',{pieces,photo:photoData})""").replace('warpResults.innerHTML=rows.map',"""warpResults.innerHTML=(overlap?'<div style="text-align:center"><img style="max-width:100%" src="data:image/png;base64,'+overlap.img+'"><h3>'+overlap.iou+'% silhouette overlap</h3><small>Green shared · Orange reference only · Blue draft only</small><p>First silhouette vs. front panel on a fixed cylindrical curve. Aligned by height. Trim and collar excluded.</p></div>':'')+rows.map""").replace('id=warpDialog','id=warpDialog style="max-height:90vh;overflow:auto"')
open('v6.html','w').write(s)
