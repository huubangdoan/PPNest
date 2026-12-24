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
 const results=[]
 async function open(id){
  await go(id.startsWith('#')?'/'+id:'/assembly?id='+id)
  await p.locator('#s2').waitFor()
  await click('#primary')
  await p.evaluate(()=>window.originalPattern=JSON.stringify(data.draft.pattern))
 }
 async function tryFit(sex,name){
  await p.locator('input[value='+sex+']').check()
  await click('#primary')
  await p.waitForFunction(()=>run?.fit)
  const r=await p.evaluate(()=>({same:originalPattern===JSON.stringify(data.draft.pattern),fit:run.fit,stats:run.stats,issues:run.review.issues,visible:!!run.vertices}))
  assert.equal(r.same,true);assert.equal(r.fit.mannequin,sex)
  assert.ok(r.fit.collisionDeltaMm<.001)
  assert.ok(r.fit.measured.every((m,i)=>Math.abs(m-r.fit.target[i])<0.1))
  r.name=name;results.push(r)
  console.log(name,r.fit.ease,r.stats.strain,r.issues)
  fs.writeFileSync(out+'forms.json',JSON.stringify(results,null,2))
  await p.waitForTimeout(400)
  await shot(name)
  if(r.visible){await click('[data-view="180"]');await shot(name+'-back')}
  await click('#steps button:nth-child(3)')
 }
 await open('rand_300PM233IZ')
 await tryFit('female','form-female')
 await p.evaluate(()=>window.first=JSON.stringify([run.vertices,run.body]))
 await tryFit('male','form-male')
 await p.locator('#fields input').last().fill('108')
 await tryFit('female','form-return')
 assert.ok(await p.evaluate(()=>first===JSON.stringify([run.vertices,run.body])))
 await p.locator('input[value=male]').check()
 assert.equal(await p.locator('#fields input').last().inputValue(),'108')
 await p.setViewportSize({width:390,height:844});await shot('forms-mobile')
 await p.setViewportSize({width:1376,height:840})
 await tryFit('male','form-custom')
 await open('rand_1LBQ0YSHNA')
 await tryFit('male','form-slip')
 await open('#joined')
 await tryFit('female','form-dress')
 await open('rand_2C2MCFXST8')
 await tryFit('female','form-skirt')
 await go('/#photo');await p.locator('#s2').waitFor();await wait()
 assert.ok(await p.evaluate(()=>data.blocked&&!run&&data.review.detached.length===4))
 await shot('blocked-slate')
 console.log('PASS')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
