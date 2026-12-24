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
 if(process.argv.includes('before')){
 await p.route(base+'/',r=>r.fulfill({path:'bench11/previous.html',contentType:'text/html'}))
 await p.route('**/preview11',r=>r.fulfill({path:'/tmp/formcut-qa/before.json',contentType:'application/json'}))
 await p.goto(base+'/#photo')
 await p.getByText('3D fitting room',{exact:true}).click()
 await p.locator('#meshStats').filter({hasText:'nodes'}).waitFor()
 await shot('before-dress')
 return
 }
 await go('/')
 await shot('upload')
 await click('[data-id=photo]');await shot('after-dress')
 await click('#primary');await click('#primary')
 await p.getByText('Rập tách thành',{exact:false}).first().waitFor()
 await shot('live-dress')
 for(let id of ['joined','continuous','skirt','top']){
 await click('#new');await click('[data-id='+id+']')
 await click('#primary');await click('#primary')
 await shot(id)
 if(await p.isVisible('#camera')){
 await click('[data-view="180"]');await shot(id+'-back');await click('#reset')
 }
 }
 await p.setViewportSize({width:390,height:844})
 await shot('mobile')
 await click('#new');await shot('mobile-upload')
 await p.setViewportSize({width:1376,height:840})
 for(let path of ['/lab','/assembly','/studio','/v10','/experiments']){
 await go(path);await wait();console.log(path,await p.title(),await p.locator('nav button').count())
 }
 await p.locator('#drawer').evaluate(d=>d.close())
 await p.locator('#pattern').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{}')})
 await p.locator('#msg').filter({hasText:'Không đọc được'}).waitFor()
 await shot('broken')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
