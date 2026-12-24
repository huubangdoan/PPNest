// Use the wider views to reduce interference from side profiles.
function sleeveEstimate(results){
 const width=Math.max(...results.map(r=>r.features.aspect))
 const votes=results.filter(r=>r.features.aspect>=width*.79).map(r=>{
  const f=r.features,rows=r.mask.slice(42)
  const separated=rows.filter(row=>(row.match(/1{3,}/g)||[]).length>=2).length
  const drop=f.low/f.aspect
  if(f.reach>.72 && (separated>=6||f.split>.42||drop<.72&&f.aspect>.78))
   return {label:'Long',ratio:Math.min(1.08,Math.max(.76,f.reach-.04))}
  if(f.reach<.67 && f.mid<.86*f.aspect)
   return {label:'Short',ratio:Math.min(.5,Math.max(.24,Math.hypot(f.reach-.13,(f.aspect-f.mid)*.5)))}
  if(r.sleeveless||f.aspect<.81&&drop>.78&&separated<4)return {label:'Sleeveless',ratio:0}
  return null
 }).filter(Boolean)
 if(!votes.length)return null
 const best=votes.map(v=>votes.filter(w=>w.label===v.label)).sort((a,b)=>b.length-a.length)[0]
 return {label:best[0].label,ratio:best.reduce((a,b)=>a+b.ratio,0)/best.length,agree:best.length,total:votes.length}
}
