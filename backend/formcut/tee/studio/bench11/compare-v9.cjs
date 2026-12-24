const fs=require('fs'),{chromium}=require('playwright')
const [dir,out]=process.argv.slice(2)
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_BIN})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(35000)
 await p.goto('http://127.0.0.1:8773/')
 await p.waitForFunction(()=>typeof autoScan==='function')
 const test=JSON.parse(fs.readFileSync('gcd/split9/splits.json')).test
 const extra=fs.readdirSync(process.env.HOME+'/Downloads').filter(n=>/^(311001slate|white-blouse).*jpg$/.test(n)).sort().map(n=>process.env.HOME+'/Downloads/'+n)
 const sets=[...fs.readdirSync(dir).filter(x=>x.endsWith('.jpg')).sort().map(x=>[dir+'/'+x]),...extra.map(x=>[x]),['fitting8/green.jpg'],['pink.png'],...test.map(k=>['front','back','left','right'].map(v=>'gcd/split9/test/'+k+'/'+v+'.png'))]
 const results={}
 for(const [i,files] of sets.entries()){
  const id=i<7?'photo'+i:test[i-7]
  const r=await p.evaluate(async inputs=>{
   review.close()
   const files=await Promise.all(inputs.map(async x=>(await fetch(x)).blob()))
   await autoScan(files)
   if(!review.open||!predicted.value)return {error:'no automatic suggestion'}
   const info={masks:detected.map(x=>x.features),parts:scores5}
   // Capture exactly what V9 sends to /draft, before the UI mutates its editor.
   let payload
   const previous=applyDetected
   try{applyDetected=(kind,dims,options)=>payload={kind,dims,options};buildDetected()}
   finally{applyDetected=previous;review.close()}
   if(!payload)return {...info,error:'no draft'}
   try{
    const pieces=await call('draft',payload)
    const hit=(await call('search',{piece:pieces[0],quantity:false,size:false})).results[0]
    return {...payload,...info,pieces,firstMatch:hit&&[hit.name,hit.id,hit.score]}
   }catch(e){return {...payload,...info,error:e.message}}
  },files.map(f=>'data:image/'+(f.endsWith('.jpg')?'jpeg':'png')+';base64,'+fs.readFileSync(f).toString('base64')))
  results[id]=r
  fs.writeFileSync(out+'/v9.json',JSON.stringify(results))
  if(i<8||i%10===0)console.log(i,r.kind,r.error,r.pieces?.length)
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
