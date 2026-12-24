const {chromium}=require('playwright'),fs=require('fs'),assert=require('node:assert/strict')
const out='bench11/evidence/',base='http://127.0.0.1:8775'
;(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_BIN||undefined,args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']})
 try{
 const p=await browser.newPage({viewport:{width:1376,height:880}})
 p.setDefaultTimeout(40000)
 const errors=[],results=[]
 p.on('pageerror',e=>{console.log('Page error',e.message);errors.push(e.message)})
 const shot=async name=>p.screenshot({path:out+'vi-'+name+'.jpg',quality:90,fullPage:true})
 const go=async path=>{await p.goto(base+path);await p.waitForFunction(()=>document.querySelector('#profile')?.value);assert.equal(await p.locator('html').getAttribute('lang'),'vi')}
 const wait=async()=>p.locator('#busy').waitFor({state:'hidden'})
 const click=async q=>{await p.locator(q).click();await wait()}
 const photo=async (n,file)=>{
  const reply=p.waitForResponse(r=>r.url().endsWith('/recognize'))
  await p.locator('#photos input').nth(n).setInputFiles(file)
  const response=await reply
  const r=await response.json()
  await p.waitForFunction(()=>!document.querySelector('#hints').textContent.includes('Đang nhận diện'))
  results.push(r);console.log(n,r.category,r.views,r.error)
  return r
 }
 await go('/studio');await shot('home')
 const white=fs.readdirSync(process.env.HOME+'/Downloads').find(x=>x.startsWith('white-blouse-')&&x.endsWith('.jpg'))
 const one=await photo(0,process.env.HOME+'/Downloads/'+white)
 assert.equal(one.views,1);assert.ok(one.review);await shot('rgb')
 await click('#primary');await shot('rgb-review')
 await go('/');const single=await photo(0,process.env.HOME+'/Downloads/311001slate-1660259598.jpg')
 await shot('slate');await click('#primary');await shot('slate-review')
 assert.equal(await p.locator('#s2').isVisible(),true)
 assert.equal(await p.locator('#camera').isVisible(),false)
 assert.ok((await p.locator('#confirmHint').textContent()).includes('góc'))
 await go('/')
 const files=['front','back','left','right']
 for(let i=0;i<4;i++){
  const r=await photo(i,'gcd/split9/test/rand_300PM233IZ/'+files[i]+'.png')
  assert.equal(r.views,i+1)
 }
 await shot('four');await click('#primary');await shot('four-review')
 await click('#advanced');await p.locator('#diag summary').click();await shot('checks')
 await p.locator('#close').click()
 await go('/assembly?id=rand_300PM233IZ');await p.locator('#s2').waitFor()
 await click('#primary');await shot('body');await click('#primary')
 await p.locator('#camera').waitFor();await shot('female')
 await click('#steps button:nth-child(3)');await p.locator('input[value=male]').check();await click('#primary')
 await p.locator('#camera').waitFor();await shot('male')
 for(const path of ['/lab','/assembly','/v10','/experiments','/dataset','/review','/editor','/pink-blouse.html','/green-tee.html']){
  await go(path);await wait();console.log(path,await p.title())
 }
 await go('/');await p.setViewportSize({width:390,height:844});await photo(0,process.env.HOME+'/Downloads/'+white)
 await shot('mobile');assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await go('/');await p.locator('#pattern').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{}')})
 await p.locator('#msg').filter({hasText:'Không đọc được'}).waitFor();await shot('broken')
 fs.writeFileSync(out+'vi-results.json',JSON.stringify(results,null,2))
 assert.deepEqual(errors,[]);console.log('PASS')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
