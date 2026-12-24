s=open('v4.py').read().replace('v4.html','v5.html').replace('8768','8769')
s=s.replace('from vision import detect','from vision import detect\nfrom gcd.model import infer')
s=s.replace('  elif self.path==\'/victorian.jpg\'', '''  elif self.path=='/lab':self.reply(Path('gcd/lab.html').read_bytes(),'text/html; charset=utf-8')
  elif self.path=='/report':self.reply(Path('gcd/report.json').read_bytes())
  elif self.path.startswith('/view/'):
   try:
    _,_,idx,view=self.path.split('/')
    name=json.loads(Path('gcd/report.json').read_text())['test'][int(idx)]
    assert int(view) in range(4)
    self.reply(Path(f'gcd/views/{name}-{int(view)}.png').read_bytes(),'image/png')
   except (AssertionError,ValueError,IndexError):self.send_error(404)
  elif self.path=='/victorian.jpg\'''' )
s=s.replace('    if self.path=="/detect"', '''    if self.path=="/recognize":return self.reply(infer(json.loads(raw)))
    if self.path=="/detect"''')
open('v5.py','w').write(s)
s=open('v4.html').read().replace('V4 · Local workspace','V5 · Local model').replace('Formcut V4','Formcut V5')
s=s.replace('</nav>', '''<a href="/lab" style="font-weight:600;color:#087568;text-decoration:none">Model lab</a></nav>''',1)
s=s.replace('Configure the construction, edit measurements and compare individual panels.', 'Detect components with the multi-view model, then refine your draft.')
s=s.replace('<small id=reason></small>','''<small id=reason></small><section id=neural></section>''')
s=s.replace('</style>','''#neural{border-top:1px solid #d9e3e5;margin-top:14px;padding-top:14px}.nparts{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:12px 0}.np{background:#edf1f5;border-radius:6px;padding:8px;font-size:12px}.np.yes{background:#def4e9;color:#096955}.np b{float:right}#inferred{margin:10px 0;font-size:12px;color:#175b54}#review p{font-size:13px}@media(max-width:470px){header{gap:6px;padding:4px}nav{gap:3px}nav button{padding:1px;font-size:11px}.brand{font-size:14px}.nparts{grid-template-columns:1fr}}</style>''')
s=s.replace('<div id=gallery>', '<div id=inferred></div><div id=gallery>')
s=s.replace('let batch=[]','let scores5=null;let batch=[]')
s=s.replace(' msg.hidden=true;pending=images;', ''' scores5=await call('recognize',results)
 if(token!==autoId)return
 neural.innerHTML=scores5?'<div class="row between"><h2>Component predictions</h2><a href="/lab" target="_blank">Test results ↗</a></div><div class=nparts>'+scores5.map(v=>'<div class="np '+(v.present?'yes':'')+'">'+v.name+'<b>'+(v.present?'Yes':'No')+' · '+(100*v.score).toFixed(0)+'%</b></div>').join('')+'</div><small>Neural model · '+Math.min(results.length,4)+' silhouettes. Scores measure presence, not certainty. Class thresholds vary. Synthetic training only. Bows and frills are outside the label set.</small><label><input type=checkbox id=useModel checked> Use cuff and collar predictions for blouse drafts</label>':'No usable silhouettes for the component model.'
 msg.hidden=true;pending=images;''')
s=s.replace("  proposed={...victorian,fit:'regular'", "  proposed={...victorian,fit:'regular'")
s=s.replace(' }\n applyDetected(k,d,proposed)', '''  if(scores5&&document.getElementById('useModel')?.checked){
    proposed.collar=scores5.find(x=>x.name==='Collar').present?'stand':'none'
    proposed.cuff=scores5.find(x=>x.name==='Sleeve cuffs').present?'buttoned':'none'
  }
 }
 applyDetected(k,d,proposed)''')
s=s.replace('  pairs[k]=pending;', '''  inferred.textContent=scores5?'Model suggests: '+(scores5.filter(x=>x.present).map(x=>x.name).join(', ')||'No components above threshold'):''
  pairs[k]=pending;''')
s=s.replace('function switchTo(k,restore=false,detectedOptions=null){','function switchTo(k,restore=false,detectedOptions=null){inferred.textContent=""')
s=s.replace("function page(b){","function page(b){")
s=s.replace('Shape rules suggest a template.', 'Separate silhouette rules suggest the garment category.')
open('v5.html','w').write(s)
