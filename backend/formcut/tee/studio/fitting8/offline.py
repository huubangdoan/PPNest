"""Bundle the settled green tee example and viewer for local, offline use."""
from pathlib import Path
import json,base64,os
os.chdir(Path(__file__).parent)
imports={}
for path in Path('../sew/package').rglob('*.js'):
    name='three' if path.name.startswith('three.') else 'vendor/'+path.name
    js=path.read_text().replace("'./TextureUtils.js'","'vendor/TextureUtils.js'")
    imports[name]='data:text/javascript;base64,'+base64.b64encode(js.encode()).decode()
layout=Path('../v8.html').read_text().split('type="importmap"')[1].split('</script>',1)[1].split('<script>')[0]
layout=layout.replace('#e5a696','#225f43').replace('<button onclick="fitting.close()">Close</button>','<strong>FORMCUT / 08</strong>')
download=next(l for l in Path('../v8.html').read_text().splitlines() if l.startswith('function download('))
html="""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Green long-sleeve tee · Formcut</title>
<style>body{background:#ede8e1;font:15px system-ui}dialog{color:#283937;border:none;border-radius:18px}dialog::backdrop{background:#dedad5}.row{display:flex;align-items:center}.between{justify-content:space-between}h2{margin:0;font:30px Georgia}.pad{padding:16px 20px}button{border:1px solid #ced4d2;border-radius:8px;background:white;cursor:pointer;color:inherit}button:hover{background:#ebeae6}.primary{background:#24564c;color:white}.primary:hover{background:#387467}small{display:block;margin-top:7px;color:#655c55}</style>"""
html+='<!--'+Path('../sew/package/LICENSE').read_text()+'--><script type=importmap>'+json.dumps(dict(imports=imports))+'</script>'+layout
html+='<script>'+download+';fitting.showModal();fitting.oncancel=e=>e.preventDefault();wait3.textContent="Loading the fitting room… Please use a modern browser with WebGL enabled."</script>'
html+='<script type=module>'+Path('view.js').read_text().replace('/3d/','vendor/')+"\nel('loaded3').hidden=false;display("+Path('/tmp/8green.json').read_text()+");el('wait3').hidden=true</script>"
Path('green-tee.html').write_text(html)
