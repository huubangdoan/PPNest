s=open('lab.html').read().replace('Multi-view recognition','V6 · CNN vs. V5').replace('Synthetic silhouettes','Synthetic renders · same 92 held-out designs').replace('let r=report,a=four?r.multi:r.front','let r=report,a=four?r.multi:r.front,old=four?r.baseline.multi:r.baseline.front')
s=s.replace("['Front only · micro F1',r.front.overall.f1],['Four views · micro F1',r.multi.overall.f1],['Decision accuracy',a.overall.accuracy],['All 8 labels correct',a.exact]","['V5 · micro F1',old.overall.f1],['V6 · micro F1',a.overall.f1],['V5 · all correct',old.exact],['V6 · all correct',a.exact]")
s=s.replace('<th>Predicted</th>','<th>V5</th><th>V6</th>').replace('<th>Score</th>','<th>V6 score</th>').replace("+(p?'Yes':'No')","+(old.scores[index][i]>=r.baseline.threshold[i]?'Yes':'No')+'</td><td>'+(p?'Yes':'No')")
s=s.replace('<th>F1</th>','<th>V5 F1</th><th>V6 F1</th>').replace("+pct(v.f1)+","+pct(old.parts[i].f1)+'</td><td>'+pct(v.f1)+")
s=s.replace('<footer>', '''<section class=card style="margin-top:14px"><h2>Five random test designs</h2><p>Seed 606 · correct component decisions out of eight</p><div id=samples style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px"></div></section><footer>''')
s=s.replace(" summary.textContent=right", """ function hits(a,t,j){return a.scores[j].filter((score,i)=>(score>=t[i])===!!r.actual[j][i]).length}
 samples.innerHTML=r.random.map(j=>'<button style="flex:1" onclick="index='+j+';run(all);window.scrollTo(0,0)"><img style="width:115px;display:block;margin:auto" src="/view/'+j+'/0"><br>V5 '+hits(old,r.baseline.threshold,j)+' / 8 · V6 '+hits(a,r.threshold,j)+' / 8</button>').join('')
 summary.textContent='V6 · '+right""")
open('lab6.html','w').write(s)
