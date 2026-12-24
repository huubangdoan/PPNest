s=open('v2.html').read().replace('Formcut V2','Formcut V3').replace('Local workspace','V3 · Local workspace').replace('Pattern studio','Construction studio').replace('Choose a garment, adjust its draft and compare its pieces with the AABMT library.','Configure the construction, edit measurements and compare individual panels.')
s=s.replace('</style>','''#modules{padding:12px 16px}.opt{display:flex;justify-content:space-between;align-items:center;gap:8px;color:#435063;margin-bottom:8px;font-size:13px}.opt select{width:59%;padding:6px;border-radius:7px;border:1px solid #d8e2e4;background:white}.checks{display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;margin:14px 0;padding:12px 0;border-block:1px solid #e4ebec}.checks label{display:flex;align-items:center;gap:3px}.checks label:has(:disabled){opacity:.4}input{accent-color:#087568}.slider{display:block;font-size:12px;margin:8px 0}.slider output{float:right;font-weight:bold;color:#087568}.slider input{display:block;width:100%;margin:3px 0;padding:0;height:13px}.board{min-height:440px}.stage{align-self:start}.matches{align-self:start}.legend{gap:6px}.legend button{padding:8px 7px}.ref{cursor:zoom-in;margin:6px auto}.ref:hover{outline:1px solid #91baad}#large{max-width:min(94vw,900px)}#large img{width:100%;max-height:72vh;object-fit:contain}#garments button{padding:6px}.heading{margin-bottom:15px}main{padding-top:18px}.stage .board{height:clamp(420px,37vw,690px);flex:none}.tools{bottom:6px}#buildBar{margin:12px 12px 0}#buildBar button{flex:1}.grid{grid-template-columns:minmax(264px,23%) minmax(395px,1fr) minmax(275px,25%)}@media(max-width:1100px){.grid{grid-template-columns:270px 1fr}}@media(max-width:735px){.stage .board{min-height:310px;height:85vw}.grid{display:flex;flex-direction:column}.grid>section{width:100%}}
</style>''')
s=s.replace('<p class=note>Drop','<p class=note id=help>Drop').replace('<form class=pad id=dims>', '''<div id=buildBar class=tabs><button id=buildTab onclick="editor(true)">Construction</button><button id=measureTab onclick="editor(false)">Measurements</button></div><div id=modules></div><form class=pad id=dims>''')
s=s.replace('<dialog id=filters>', '''<dialog id=large><img id=zoomPhoto alt="Garment reference"><button onclick="large.close()">Close</button></dialog><dialog id=filters>''').replace('id=photo src','id=photo onclick="zoomPhoto.src=this.src;large.showModal()" src')
s=s.replace('<small id=count>4 pieces</small></div>','<small id=count>4 pieces</small></div><p class=note id=gather></p>')
s=s.replace("'#ae4a76'","'#ae4a76','#39736e','#614cac','#af672e','#276890','#8d527f','#937224'").replace("'#ffdfec'","'#ffdfec','#c7e8df','#e2d9fb','#ffe5bf','#cde8f7','#f7d9f2','#f8ecc1'")
s=s.replace('const types=',open('module-ui.js').read()+'\nconst types=').replace('[660,1040,590,160,220,55]','[630,980,620,142,192,36]')
s=s.replace(' uploadNo++;serial++',' clearTimeout(delay);uploadNo++;serial++')
s=s.replace(' update()\n}', ''' const modular=k==='blouse'
 buildBar.hidden=!modular
 help.textContent=modular?'Manual construction preset. Dimensions and gathering are estimates.':'Drop a flat front view on a contrasting background. Set length before uploading.'
 if(modular){
 if(restore)options={...victorian}
 if(!st){photo.src='/victorian.jpg';photo.hidden=false;drawing.hidden=true;filename.textContent='Victorian blouse';views.textContent='Front + back'}
 assume.textContent='Finished measurements in mm. Bust and wrist are circumferences. Sleeve includes cuff, excluding frill. No seam allowances.'
 renderModules()
 }
 editor(modular)
 update()
}''')
s=s.replace("kind==='tee'||kind==='blouse'","kind==='tee'||kind==='blouse'").replace("{kind,dims:d}","{kind,dims:d,options}").replace("{kind,dims:a}","{kind,dims:a,options}")
s=s.replace('values=a;pieces=b;','values=a;applied={...options};let old=pieces[idx]?.id;idx=Math.max(0,b.findIndex(p=>p.id===old));pieces=b;')
s=s.replace('let content=\'\'','gather.textContent=gatherNote();let content=\'\'').replace('}else{\nlet sizes','}else if(kind==="blouse"){content=victorianBoard()}else{\nlet sizes')
s=s.replace('function save(kind)','function save(format)').replace("if(kind==='json')","if(format==='json')").replace("if(kind==='svg')","if(format==='svg')").replace("if(kind==='csv')","if(format==='csv')").replace('garment:kind,dimensions','garment:kind,options:kind==="blouse"?applied:undefined,dimensions')
s=s.replace('function exportsOpen(){','function exportsOpen(){if(kind==="blouse"&&JSON.stringify(options)!==JSON.stringify(applied))return notify("Wait for a valid draft before exporting.");')
s=s.replace("switchTo('tee',true)","switchTo('blouse',true)")
open('v3.html','w').write(s)
