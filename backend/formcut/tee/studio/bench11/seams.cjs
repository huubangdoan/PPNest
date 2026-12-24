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
 const assert=require('node:assert/strict')
 const phase=process.argv[2]||'after'
 const results=[]
 await go('/#joined');await p.locator('#s2').waitFor();await click('#primary')
 for(const sex of ['female','male']){
  await p.locator('input[value='+sex+']').check()
  await click('#primary')
  const d=await p.evaluate(()=>({review:run.review,stats:run.stats,fit:run.fit}))
  results.push(d);fs.writeFileSync(out+'joins-'+phase+'.json',JSON.stringify(results,null,2))
  if(!await p.isVisible('#camera'))throw Error(d.review.issues)
  if(phase==='after'){
   const c=d.review.continuity
   assert.equal(c.unresolved,0);assert.equal(c.max_gap_mm,0)
   assert.equal(c.face_groups,1);assert.equal(d.review.multi_face_edges,0)
   assert.equal(c.folded_segments,0)
   assert.equal(d.stats.inside+d.fit.sampleHits,0)
  }
  for(const [a,label] of [[0,'front'],[180,'back']]){
   await click('[data-view="'+a+'"]')
   await p.waitForTimeout(250)
   const box=await p.locator('#stage canvas').boundingBox()
   await p.mouse.move(box.x+box.width/2,box.y+box.height/2)
   await p.mouse.wheel(0,-1600)
   await p.waitForTimeout(450)
   await p.locator('#stage').screenshot({path:out+'join-'+phase+'-'+sex+'-'+label+'.jpg',quality:95})
  }
  await p.locator('#stitchToggle').check()
  await p.waitForTimeout(250)
  await shot('threads-'+phase+'-'+sex)
  await p.locator('#stitchToggle').uncheck()
  await click('#steps button:nth-child(3)')
 }
 console.log('PASS')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
