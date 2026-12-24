const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert/strict')
const [phase,dir,out]=process.argv.slice(2)
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_BIN,args:['--enable-unsafe-swiftshader']})
 try{
 const p=await browser.newPage({viewport:{width:1376,height:960}}),results=[]
 p.setDefaultTimeout(45000)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 for(const [i,file] of fs.readdirSync(dir).filter(s=>/\.jpe?g$/i.test(s)).sort().entries()){
  const shot=s=>p.screenshot({path:out+'/'+phase+'-'+i+'-'+s+'.jpg',quality:88,fullPage:true})
  await p.goto('http://127.0.0.1:8775/studio')
  await p.waitForFunction(()=>document.querySelector('#profile')?.value)
  const req=p.waitForResponse(r=>r.url().endsWith('/recognize'))
  await p.locator('#photos input').first().setInputFiles(dir+'/'+file)
  const rec=await (await req).json()
  await p.locator('#hints strong').waitFor()
  await shot('hint')
  const click=async s=>{await p.locator(s).click();await p.locator('#busy').waitFor({state:'hidden'})}
  await click('#primary')
  await p.locator('#s2').waitFor()
  const read=()=>p.evaluate(()=>({report:data.review,blocked:data.blocked,visible:!document.querySelector('#camera').hidden,extra:data.draft.evidence.additional_pairs}))
  const entry={rec,review:await read()}
  await shot('review')
  if(await p.locator('[onclick="extraPairs()"]').isVisible()){
   await click('[onclick="extraPairs()"]');entry.suggestion=await read();await shot('suggestion')
  }
  if((await read()).blocked){
   await click('#steps button:nth-child(4)')
   assert.ok(await p.isVisible('#s2'));assert.ok(!await p.isVisible('#camera'));entry.gate='blocked'
  }else{
   await click('#primary');await click('#primary')
   entry.gate=await p.isVisible('#camera')?'preview':'review'
   entry.fit=await p.evaluate(()=>run?.review);await shot('fit')
  }
  results.push(entry);fs.writeFileSync(out+'/'+phase+'.json',JSON.stringify(results,null,2))
  console.log(i,rec.category,rec.score,entry.gate)
 }
 assert.deepEqual(errors,[])
 console.log('PASS')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
