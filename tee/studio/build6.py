s=open('v5.py').read().replace('from vision import','from vision6 import').replace('from modular import','from modular6 import').replace('from gcd.model import infer','from gcd.cnn import recognize as infer\nfrom verify6 import verify').replace('8769','8770').replace('v5.html','v6.html').replace('gcd/report.json','gcd/report6.json').replace('gcd/lab.html','gcd/lab6.html')
s=s.replace("  elif self.path=='/sample.png'", """  elif self.path=='/pink.png':self.reply(Path('pink.png').read_bytes(),'image/png')
  elif self.path=='/sample.png'""").replace('    if self.path=="/recognize"', '''    if self.path=="/verify":return self.reply(verify(json.loads(raw)))
    if self.path=="/recognize"''')
open('v6.py','w').write(s)
s=open('v5.html').read().replace('V5','V6').replace('Neural model ·','CNN ·').replace("+' silhouettes. Scores","+' views. Scores").replace("plain:'Straight'","plain:'Straight',none:'Sleeveless'")
s=s.replace(" const o=options"," const o=options\n if(o.sleeve==='none'){o.cuff='none';o.wristTrim=false}")
s=s.replace(" modules.innerHTML=selectDefs.map"," modules.innerHTML=selectDefs.filter(([k])=>k!=='cuff'||o.sleeve!=='none').map")
s=s.replace('let extra=pieces.length-3','let core=pieces[2]?.id==="Sleeve"?3:2,extra=pieces.length-core').replace('pieces.slice(0,3)','pieces.slice(0,core)').replace('pieces.slice(3)','pieces.slice(core)').replace('drawCell(p,j+3','drawCell(p,j+core').replace('if(v===s)return','if(s?.id==="Sleeve"&&v===s)return')
s=s.replace('id=scanCurrent>Analyze reference</button>', '''id=scanCurrent>Analyze reference</button><button class=plain onclick="pinkExample()">Pink blouse</button><button class=plain onclick="switchTo('blouse',true)">Victorian preset</button>''')
s=s.replace(' id=gather></p>',' id=gather></p><button class="wide" style="margin-top:12px" onclick="warpCheck()">Run Warp panel check</button>')
s=s.replace('<dialog id=large>', '''<dialog id=warpDialog><h2>Warp · pinned cloth test</h2><p>Each flat panel hangs from its upper edge under a small downward and outward load. The table shows 95th percentile spring strain and maximum movement after 180 steps.</p><div id=warpResults></div><p>Diagnostic only. Loads are illustrative. This does not verify seams, body fit or the photo match.</p><button onclick="warpDialog.close()">Close</button></dialog><dialog id=large>''')
s=s.replace('id=review>', 'id=review>').replace('<p>Separate silhouette rules','''<div id=blouseControls><label><input type=checkbox id=bare> Sleeveless construction</label><label><input type=checkbox id=tie> Include neck bow (manual)</label></div><p>Separate silhouette rules''')
s=s.replace(" predicted.value=win||''",""" if(results.some(r=>r.sleeveless)&&!results.some(r=>r.kind==='trousers'))win='blouse'
 suggested.textContent=win?types[win][0]+' suggested':'Manual selection needed'
 predicted.value=win||''
 bare.checked=results.some(r=>r.sleeveless)||(scores5?.some(x=>x.name==='Sleeves'&&!x.present)&&win==='blouse')
 tie.checked=false""")
s=s.replace('function guessLength(){','function guessLength(){blouseControls.hidden=predicted.value!=="blouse";')
s=s.replace(' applyDetected(k,d,proposed)', ''' if(k==='blouse'){
  proposed.bow=tie.checked
  if(bare.checked){proposed.sleeve='none';proposed.cuff='none';proposed.wristTrim=false}
 }
 applyDetected(k,d,proposed)''')
s=s.replace("switchTo('blouse',true)\n</script>", """async function warpCheck(){
 if(!pieces.length)return
 warpResults.textContent='Running Warp on CPU…';warpDialog.showModal()
 try{const rows=await call('verify',pieces)
 warpResults.innerHTML=rows.map(r=>'<div class="row between line" style="padding:8px"><strong>'+r.name+'</strong><span>'+r.stretch+'% · '+r.shift+' mm</span></div>').join('')}
 catch(e){warpResults.textContent=e.message}
}
async function pinkExample(){
 switchTo('blouse',true,{...victorian,sleeve:'none',cuff:'none',neckTrim:false,wristTrim:false,bowTrim:false})
 photo.src='/pink.png';filename.textContent='Pink tie blouse'
 help.textContent='Editable example. Analyze reference to test the CNN. Bow is a manual option.'
}
pinkExample()
</script>""")
s=s.replace(' editor(modular)',' editor(modular)').replace('function renderModules(){','''function renderModules(){
 inputs.slice(2).forEach((v,i)=>v.closest('label').hidden=i!==1&&options.sleeve==='none')''')
open('v6.html','w').write(s)
