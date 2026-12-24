s=open('v6.py').read().replace('v6.html','v7.html').replace('8770','8771')
s=s.replace('lock=threading.Lock()', '''from sew.drape import drape
from functools import lru_cache
@lru_cache(maxsize=8)
def sewn(raw):
 d=json.loads(raw)
 if d.get("kind")!="blouse" or d["options"]["sleeve"]!="none":raise ValueError("Select the sleeveless blouse")
 return drape(draft(d))
assets={p.name:p for p in Path("sew/package").rglob("*.js")}
assets["view.js"]=Path("sew/view.js")
lock=threading.Lock()''')
s=s.replace("  elif self.path=='/lab'",'''  elif self.path=='/pink-blouse.html':self.reply(Path('sew/pink-blouse.html').read_bytes(),'text/html; charset=utf-8')
  elif self.path.startswith('/3d/') and self.path.split('/')[-1] in assets:self.reply(assets[self.path.split('/')[-1]].read_bytes(),'text/javascript')
  elif self.path=='/lab' ''').replace('    if self.path=="/verify":','    if self.path=="/sew":return self.reply(sewn(raw))\n    if self.path=="/verify":')
open('v7.py','w').write(s)
s=open('v6.html').read().replace('V6','V7').replace('<button onclick="showLook()">Customer preview','<button onclick="fittingRoom()" class=primary>3D fitting room</button><button onclick="showLook()">2D preview').replace('</html>',open('sew/mount.html').read()+'</html>')
open('v7.html','w').write(s)
s=s.replace('let scores5=null;',open('sew/sleeves.js').read()+'\nlet sleeveGuess=null;let scores5=null;')
s=s.replace(" if(results.some(r=>r.sleeveless)&&!results.some(r=>r.kind==='trousers'))win='blouse'", """ sleeveGuess=sleeveEstimate(results)
 if((!win||['tee','blouse'].includes(win))&&sleeveGuess){
  if(sleeveGuess.label!=='Short')win='blouse'
  else if(!win)win='tee'
 }""")
s=s.replace(' bare.checked=results.some(r=>r.sleeveless)||(scores5?.some(x=>x.name===\'Sleeves\'&&!x.present)&&win===\'blouse\')',""" sleeveReadout.textContent=sleeveGuess?'Automatic sleeve estimate · '+sleeveGuess.label+' · '+sleeveGuess.agree+'/'+sleeveGuess.total+' usable views agree':'Sleeve length uncertain · using template defaults'
 sleeveReadout.hidden=!['tee','blouse'].includes(win)""")
s=s.replace('<div id=blouseControls><label><input type=checkbox id=bare> Sleeveless construction</label>', '<p id=sleeveReadout></p><div id=blouseControls>')
s=s.replace("  let long=f.length&&avg('reach')>.86,high=", "  let high=").replace("sleeve:long?'bishop':'plain'","sleeve:'plain',cuff:'none'")
s=s.replace("  if(bare.checked)", """  if(sleeveGuess?.ratio){
   d[2]=bound(h*sleeveGuess.ratio,Math.max(261,.19*h+55),1100)
   if(sleeveGuess.label==='Short'){proposed.cuff='none';d[4]=Math.round(.33*d[1])}
  }
  if(sleeveGuess?.label==='Sleeveless')""")
s=s.replace(' applyDetected(k,d,proposed)',""" if(k==='tee'&&sleeveGuess?.label==='Short')d[2]=bound(h*sleeveGuess.ratio,.2*h,.52*h)
 applyDetected(k,d,proposed)""")
s=s.replace("filename.textContent='Detected · '+types[k][0]", "filename.textContent='Detected · '+types[k][0]+(sleeveGuess&&['tee','blouse'].includes(k)?' · '+sleeveGuess.label:'')")
open('v7.html','w').write(s)
