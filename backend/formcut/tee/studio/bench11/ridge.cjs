const {chromium}=require('playwright'),fs=require('fs')
const out='bench11/evidence/',base='http://127.0.0.1:8775'
;(async()=>{
 const browser=await chromium.launch({args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']})
 try{
 const p=await browser.newPage({viewport:{width:1376,height:840}})
 p.setDefaultTimeout(22000)
 p.on('pageerror',e=>console.log('Page error',e.message))
 const shot=async name=>{for(let i=0;i<3;i++){try{await p.screenshot({path:out+name+'.jpg',quality:86});break}catch(e){if(i===2)throw e}};console.log(name,await p.locator('#badge').allTextContents())}
 const wait=async()=>p.locator('#busy').waitFor({state:'hidden'})
 const click=async q=>{await p.locator(q).click();await wait()}
 const go=async path=>{await p.goto(base+path);await p.waitForFunction(()=>document.querySelector('#profile')?.value)}
 const phase=process.argv[2]||'after'
 await p.route('**/room.js', async route=>{
  const response=await route.fetch()
  await route.fulfill({response,body:await response.text()+`
  window.hemView=()=>{
   spin(false)
   controls.target.set(160,578,0)
   cam.position.set(160+900*Math.sin(Math.PI/15),584,900*Math.cos(Math.PI/15))
   controls.update();dirty=true
  }`})
 })
 await go('/#joined');await p.locator('#s2').waitFor();await click('#primary')
 for(const sex of ['female','male']){
  await p.locator('input[value='+sex+']').check()
  await click('#primary')
  await p.locator('#camera').waitFor()
  const mesh=await p.evaluate(()=>({vertices:run.vertices,faces:run.faces,seams:run.seams,stats:run.stats,fit:run.fit,review:run.review}))
  fs.writeFileSync('/tmp/hem-'+phase+'-'+sex+'.json',JSON.stringify(mesh))
  await p.evaluate(()=>window.hemView())
  await p.waitForTimeout(500)
  await p.locator('#stage').screenshot({path:out+'hem-'+phase+'-'+sex+'.jpg',quality:96})
  await click('#steps button:nth-child(3)')
 }
 console.log('PASS')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
