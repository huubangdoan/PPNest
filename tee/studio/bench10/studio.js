const testID10=new URLSearchParams(location.search).get('id'),blockID10=Number(new URLSearchParams(location.search).get('block')||0)
let case10
async function edit10(){
 if(!/^rand_[A-Z0-9]{10}$/.test(testID10||''))return
 case10=await (await fetch('/case/'+testID10+'/drafts')).json()
 const d=case10.blocks[blockID10]
 switchTo(d.kind,true,d.options)
 base=d.dims.slice()
 await useConfig9(d)
 const images=await Promise.all(camera9.map(async name=>({data:await asURL(await (await fetch('/case/'+testID10+'/'+name.toLowerCase()+'.png')).blob()),angle:name,id:testID10})))
 pairs[kind]=images;photo.src=images[0].data;drawing.hidden=true;photo.hidden=false;scanCurrent.hidden=false;filename.textContent=testID10;views.textContent='4 local views';showPair()
 document.getElementById('evaluate10').hidden=false
 document.getElementById('return10').href='/?id='+testID10
 help.textContent='Edit this block and score the current canvas. Other predicted blocks stay unchanged.'
}
async function evaluate10(){
 const btn=document.getElementById('evaluate10')
 try{
  ready9()
  if(case10.blocks[blockID10].kind!==kind||pairs[kind]?.[0]?.id!==testID10)throw Error('Reopen the corresponding benchmark draft to compare.')
  const blocks=structuredClone(case10.blocks)
  blocks[blockID10]={kind,options:kind==='blouse'?applied:{},dims:values,pieces}
  btn.disabled=true;btn.textContent='Simulating…'
  const r=await call('rescore',{id:testID10,blocks})
  inferred.textContent='Visual similarity '+r.visual.toFixed(1)+'% · Pattern accuracy '+r.pattern.toFixed(1)+'% · '+r.recovered+' of '+r.original+' original cut pieces by count'
 }catch(e){notify(e.message)}finally{btn.disabled=false;btn.textContent='Score current pattern'}
}
edit10().catch(e=>notify(e.message))
