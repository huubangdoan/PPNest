import base64,json
from pathlib import Path
here=Path(__file__).parent
html='''<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Formcut V9 · Multi-view comparison</title><style>body{background:#f0f3f1;max-width:990px;margin:36px auto;padding:0 14px}article{background:white;border-radius:16px;padding:24px;margin:20px 0}h1{font-size:34px;letter-spacing:-1.2px;margin:8px 0}small{color:#4c645f}article>img{max-height:175px;width:100%;object-fit:contain;margin:8px 0}'''+(here/'results.css').read_text()+'''</style><body class=match9><b>FORMCUT &nbsp; / &nbsp; 09</b><h1>Matching patterns to reference views</h1>
<p>Each trial sews a revised draft in Warp. The colored overlays compare projections of the simulated cloth with segmented reference silhouettes at equal height. An overlap of 100% means identical masks. Front, back and available profile groups have equal weight.</p><script>'''+(here/'results.js').read_text()+'</script>'
for key,name,path in [('green','Green long-sleeve T-shirt','fitting8/green.jpg'),('pink','Pink tie blouse','pink.png'),('victorian','Victorian blouse · line drawing','victorian.jpg')]:
 d=(here/(key+'.json')).read_text()
 img=base64.b64encode((here.parent/path).read_bytes()).decode()
 mime='png' if path.endswith('png') else 'jpeg'
 html+=f'<article><h2>{name}</h2><img alt="Original reference" src="data:image/{mime};base64,{img}"><div id="{key}"></div></article><script>document.getElementById("{key}").innerHTML=compareMarkup({d})</script>'
html+='''<p>Body length stays fixed. The camera and form stay fixed for every trial of a garment. Initial patterns use the V8 green shirt dimensions and the two blouse presets. View directions are estimates. Side directions are chosen at baseline. The overlays include the sewn cloth and bow tails. Buttons, bow loops and neck and bow frills are excluded. Scores describe these reference images only. Pose, line drawing conventions, segmentation and hidden details can all affect them. No measured sewing patterns were available for verification.</p></body>'''
(here/'results.html').write_text(html)
