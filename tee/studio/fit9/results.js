function compareMarkup(report){
 const {before,after,history}=report
 const pct=v=>v.toFixed(1)+'%'
 const config=d=>Object.fromEntries(({
 tee:['Length','Flat chest','Sleeve length','Neck width'],
 blouse:['Length','Bust','Sleeve length','Neck width','Wrist','Cuff'],
 trousers:['Length','Waist','Hip','Rise','Leg opening','Band'],
 shorts:['Length','Waist','Hip','Rise','Leg opening','Band'],
 skirt:['Length','Waist','Hip','Hip depth','Hem','Band']
 })[d.kind].map((n,i)=>[n,d.dims[i]+' mm']).concat(d.kind==='blouse'?[['Fit',d.options.fit],['Fullness',d.options.fullness+'×']]:[]))
 const a=config(before.config),b=config(after.config)
 const changes=Object.keys(a).filter(k=>a[k]!==b[k]).map(k=>'<span>'+k+' <b>'+a[k]+' → '+b[k]+'</b></span>').join('')
 return '<div class=metric9><div><small>Silhouette overlap · IoU</small><h2>'+pct(before.score)+' → '+pct(after.score)+'</h2></div><strong>+'+(after.score-before.score).toFixed(1)+' points</strong><span>'+history.length+' simulations</span></div>'+
 '<div class=changes9>'+(changes||'The starting pattern scored best.')+'</div>'+
 '<div class=legend9><span>● Shared</span><span>● Reference only</span><span>● Simulation only</span></div>'+
 '<div class=views9>'+after.views.map((v,i)=>'<div><b>'+v.view+'</b><div class=pair9>'+[before.views[i],v].map((u,j)=>'<div><img alt="'+u.view+' silhouette comparison" src="data:image/png;base64,'+u.image+'"><div>'+(j?'After':'Before')+' · '+pct(u.score)+'</div></div>').join('')+'</div></div>').join('')+'</div>'+
 '<details><summary>Optimization history · '+history.filter(s=>s.accepted).length+' retained</summary><table><thead><tr><th>Trial</th><th>Overlap</th><th>Best</th><th>p95 strain</th><th>Draft changes from start</th></tr></thead><tbody>'+history.map(s=>{
 const c=config(s.config)
 return '<tr class="'+(s.accepted?'good9':'')+'"><td>'+s.step+'</td><td>'+pct(s.score)+'</td><td>'+pct(s.best)+'</td><td>'+pct(s.stats.strain)+'</td><td>'+Object.keys(a).filter(k=>c[k]!==a[k]).map(k=>k+' '+c[k]).join(', ')+'</td></tr>'
 }).join('')+'</tbody></table></details>'
}
