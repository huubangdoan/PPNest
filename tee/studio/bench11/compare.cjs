/* Load the same post-solve mesh twice. Use only the main cloth surface, no form or trim. */
const fs=require('fs'),{chromium}=require('playwright')
const out='bench11/evidence/',base='http://127.0.0.1:8775'
;(async()=>{
 const b=await chromium.launch({args:['--enable-unsafe-swiftshader']})
 try{
 const page=await b.newPage({viewport:{width:1360,height:880}})
 const results={}
 for(const name of ['blouse','skirt']){
  const d=JSON.parse(fs.readFileSync('/tmp/formcut-qa/'+name+'.json'))
  let ref=null
  for(const old of [true,false]){
   const module=old?'/3d/view.js':'/room.js',file=old?'fit9/view.js':'bench11/room.js'
   await page.route(base+module,r=>r.fulfill({contentType:'text/javascript',body:fs.readFileSync(file,'utf8')+'\nexport {renderer,scene,cam,'+(old?'garment,mannequin':'fabric,body,thread')+'}'}))
   await page.goto(base+(old?'/editor':'/'))
   await page.waitForSelector(old?'#fitting':'#profile',{state:'attached'})
   const mesh=await page.evaluate(async({old,d,module})=>{
    const el=id=>document.getElementById(id)
    if(old){el('fitting').showModal();el('loaded3').hidden=false}
    else{el('stage').hidden=false;el('still').hidden=true;el('dye').value='#e5a696'}
    const m=await import(module)
    m.display(old?d:m.fromV9(d))
    const surface=old?m.garment.children.find(c=>c.isMesh&&c.geometry.attributes.position.count===d.vertices.length):m.fabric
    if(old){m.mannequin.visible=false;m.garment.children.forEach(c=>c.visible=c===surface)}
    else{m.body.visible=false;m.thread.visible=false}
    m.renderer.setPixelRatio(1);m.renderer.setSize(640,640)
    const cam=m.cam,ys=d.vertices.map(v=>300-v[1]),y=(Math.min(...ys)+Math.max(...ys))/2
    cam.aspect=1;cam.position.set(0,y,Math.max(1950,(Math.max(...ys)-Math.min(...ys))*2.35));cam.lookAt(0,y,0);cam.updateProjectionMatrix()
    m.renderer.setClearColor(0xf4f0eb,1);m.renderer.render(m.scene,cam)
    return {points:Array.from(surface.geometry.attributes.position.array),index:Array.from(surface.geometry.index.array),png:m.renderer.domElement.toDataURL('image/jpeg',.88)}
   },{old,d,module})
   fs.writeFileSync(out+name+(old?'-v9':'-replay')+'.jpg',Buffer.from(mesh.png.split(',')[1],'base64'))
   if(old)ref=mesh
   else{
    const delta=Math.max(...ref.points.map((x,i)=>Math.abs(x-mesh.points[i])))
    const same=JSON.stringify(ref.index)===JSON.stringify(mesh.index)
    if(delta!==0||!same||ref.points.length!==mesh.points.length)throw Error('Mesh changed')
    results[name]={vertices:mesh.points.length/3,triangles:mesh.index.length/3,maxPositionDeltaMm:delta,sameIndices:same}
   }
   await page.unroute(base+module)
  }
 }
 fs.writeFileSync(out+'geometry.json',JSON.stringify(results,null,2));console.log(results)
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
