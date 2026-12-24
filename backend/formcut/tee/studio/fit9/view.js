import * as T from 'three'
import {OrbitControls} from '/3d/OrbitControls.js'
import {GLTFExporter} from '/3d/GLTFExporter.js'
const el=id=>document.getElementById(id)
const host=el('viewport'),dialog=el('fitting'),renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,alpha:true})
renderer.setPixelRatio(Math.min(window.devicePixelRatio,2))
host.append(renderer.domElement)
const scene=new T.Scene(),cam=new T.PerspectiveCamera(30,1,1,8000),controls=new OrbitControls(cam,renderer.domElement)
controls.enableDamping=true;controls.minDistance=500;controls.maxDistance=7000;controls.autoRotateSpeed=2
const mannequin=new T.Group(),garment=new T.Group(),model=new T.Group(),stitch=new T.Group(),tie=new T.Group()
scene.add(model);model.add(mannequin,garment)
scene.add(new T.HemisphereLight(0xfffaff,0xc9bdaf,1.65))
for(const [x,y,z,i] of [[-4,6,4,1.65],[3,2,-4,1.9],[4,1,3,.48]]){
 const light=new T.DirectionalLight(0xfff9f3,i);light.position.set(x,y,z);scene.add(light)
}
const cloth=new T.MeshPhysicalMaterial({color:'#e7aa9c',side:T.DoubleSide,roughness:.46,sheen:.55,sheenColor:0xffded5})
const thread=new T.MeshStandardMaterial({color:0xab7267,roughness:.65})
const linen=new T.MeshStandardMaterial({color:0xded3bf,roughness:.98,side:T.DoubleSide})
const brass=new T.MeshStandardMaterial({color:0xbd935b,metalness:.62,roughness:.36})
const pearl=new T.MeshStandardMaterial({color:0xfff1dc,roughness:.26})
const mesh=(g,m,parent=garment)=>{let a=new T.Mesh(g,m);parent.add(a);return a}
const pt=([x,y,z])=>new T.Vector3(x,300-y,z)
function surface(vertices,faces,material,parent){
 const geom=new T.BufferGeometry().setFromPoints(vertices.map(pt))
 geom.setIndex(faces.flat());geom.computeVertexNormals()
 return mesh(geom,material,parent)
}
function tube(points,r,m,parent){
 const c=new T.CatmullRomCurve3(points.map(pt))
 mesh(new T.TubeGeometry(c,Math.max(points.length*2,20),r,7,false),m,parent)
}
function cylinder(r,h,y,material){
 const a=mesh(new T.CylinderGeometry(r,r,h,72),material,mannequin);a.position.y=300-y
}
function ball(x,y,z,w,h,d,m,parent){
 const a=mesh(new T.SphereGeometry(1,32,18),m,parent)
 a.position.copy(pt([x,y,z]));a.scale.set(w,h,d);return a
}
function clear(group){
 group.traverse(m=>{m.geometry?.dispose();if(m.material&&![cloth,thread,linen,brass,pearl].includes(m.material))m.material.dispose()});group.clear()
}
let centerY=12,range=2050
function build(data){
 clear(mannequin);clear(garment);stitch.clear();tie.clear();garment.add(stitch,tie)
 const ys=data.vertices.map(v=>v[1])
 centerY=300-(Math.min(...ys)+Math.max(...ys))/2
 range=Math.max(1950,(Math.max(...ys)-Math.min(...ys))*2.35)
 if(data.lower){
  const rim=mesh(new T.CylinderGeometry(data.waist/6.3,data.waist/6.3,14,80),linen,mannequin)
  rim.position.y=308;rim.scale.z=.85
 }else{
 let v=[],f=[]
 data.body.forEach(([rx,rz,off],j)=>{
  for(let i=0;i<80;i++){
   let a=i*Math.PI/40,k=80*j+i,b=80*j+(i+1)%80
   v.push([rx*Math.sin(a),5*j-115,rz*Math.cos(a)+off])
   if(j)f.push([k-80,k,b],[k-80,b,b-80])
  }
 })
 surface(v,f,linen,mannequin)
 const [base,axis]=data.arm
 for(const sign of [-1,1]){
  function at(t){return base.map((a,i)=>(a+axis[i]*t)*(i===0?sign:1))}
  const start=pt(at(0)),end=pt(at(608)),dir=end.clone().sub(start).normalize()
  const arm=mesh(new T.CylinderGeometry(46-608*.038,46,608,48),linen,mannequin)
  arm.position.lerpVectors(start,end,.5)
  arm.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir)
  for(let t of [0,608]){let r=46-.038*t;ball(...at(t),r,r,r,linen,mannequin)}
 }
 cylinder(51,9,-117,brass);cylinder(32,9,-125,brass);ball(0,-139,0,18,19,18,brass,mannequin)
 const foot=mesh(new T.CylinderGeometry(1,1,9,80),brass,mannequin);foot.scale.set(156,1,114);foot.position.set(0,-421,-12)
 cylinder(13,425,937,brass);cylinder(155,18,1150,brass)
 }
 const pos=data.vertices.map(p=>p.slice())
 // Mild shading-mesh smoothing along free boundaries. Metrics use the raw simulation.
 for(let k=0;k<3;k++)for(let edge of data.seams){
  let snapshot=edge.map(i=>pos[i].slice())
  for(let j=1;j<edge.length-1;j++)pos[edge[j]]=snapshot[j].map((x,i)=>x*.54+.23*(snapshot[j-1][i]+snapshot[j+1][i]))
 }
 surface(pos,data.faces.map(t=>[t[0],t[2],t[1]]),cloth,garment)
 data.seams.forEach(s=>tube(s.map(i=>pos[i]),.86,thread,stitch))
 let line=data.center.map(i=>pos[i]),strip=[],polys=[]
 if(data.placket){
 line.forEach(([x,y,z],j)=>{
  strip.push([x-13,y,z+2],[x+13,y,z+2])
  if(j){let i=2*j;polys.push([i-2,i,i+1],[i-2,i+1,i-1])}
 })
 surface(strip,polys,cloth,garment)
 for(let side of [-1,1])tube(line.map(([x,y,z])=>[x+side*12,y,z+2.7]),.65,thread,stitch)
 for(let i=5;i<line.length-2;i+=7){
  let [x,y,z]=line[i];ball(x,y,z+4,5.7,5.7,2.9,brass,garment);ball(x,y,z+5.5,4.7,4.7,2.6,pearl,garment)
 }
 }
 if(data.tie){
  let [x0,y0,z0]=line[0]
  for(let sign of [-1,1]){
   const satin=cloth.clone();satin.color.multiplyScalar(.88)
   const tail=data.tie.vertices.map(([x,y,z],k)=>{
    const t=Math.floor(k/13)/28,u=(k%13)/12
    return [sign*(x+4*t*t),y+(u-.5)*(-21)*t*t+3*sign*t,z+7+Math.sin(u*Math.PI*4+.35*t)*5+4*Math.cos(u*Math.PI*2)*t]
   })
   surface(tail,data.tie.faces.map(t=>sign>0?[...t].reverse():t),satin,tie)
   for(let col of [0,12])tube(tail.filter((v,k)=>k%13===col),.95,thread,tie)
   tube(tail.slice(-13),1.1,thread,tie)
   let verts=[],faces=[]
   for(let i=0;i<=44;i++)for(let j=0;j<=12;j++){
    let u=i/44,t=j/12-.5,s=Math.sin(Math.PI*u),k=i*13+j
    verts.push([sign*(9+104*s-22*t*s),y0+16+30*s+t*(22+58*s),z0+43+23*s+22*Math.sin(2*Math.PI*u)+9*Math.sin(t*12)*s])
    if(i*j)faces.push([k-14,k-1,k],[k-14,k,k-13])
   }
   surface(verts,faces,cloth,tie);tube(verts.filter((v,k)=>k%13===12),.96,thread,tie)
  }
  ball(x0,y0+14,z0+52,16,23,20,cloth,tie)
 }
 tie.visible=!!data.tie
 el('meshStats').textContent=data.stats.nodes.toLocaleString()+' cloth nodes · '+(data.lower?'pinned waist · ':data.stats.inside+' inside form · ')+data.stats.strain+'% strain at p95'
}
function resize(){let w=host.clientWidth,h=host.clientHeight;if(!w||!h)return;cam.aspect=w/h;cam.updateProjectionMatrix();renderer.setSize(w,h)}
new ResizeObserver(resize).observe(host)
let animation
function tick(){if(!dialog.open)return;controls.update();renderer.render(scene,cam);animation=requestAnimationFrame(tick)}
function view(angle){
 const a=angle*Math.PI/180,r=Math.max(range,1880/cam.aspect)
 controls.target.set(0,centerY,0);cam.position.set(r*Math.sin(a),centerY+8,r*Math.cos(a));controls.update()
}
function spin(b){controls.autoRotate=b;el('spin').textContent=b?'Pause':'Auto rotate'}
dialog.querySelectorAll('[data-angle]').forEach(b=>b.onclick=()=>{spin(false);view(+b.dataset.angle)})
el('spin').onclick=()=>spin(!controls.autoRotate)
el('manToggle').onchange=e=>mannequin.visible=e.target.checked
el('stitchToggle').onchange=e=>stitch.visible=e.target.checked
function dye(){cloth.color.set(el('dye').value);thread.color.copy(cloth.color).multiplyScalar(.49);tie.traverse(m=>{if(m.material&&m.material!==thread&&m.material!==cloth)m.material.color.copy(cloth.color).multiplyScalar(.84)})}
el('dye').oninput=dye
el('snapshot').onclick=()=>{
 scene.background=new T.Color('#f4f0eb');renderer.render(scene,cam)
 renderer.domElement.toBlob(blob=>window.download(blob,'image/png','garment-view.png'));scene.background=null
}
el('glb').onclick=async()=>{
 const out=new T.Group();out.add(model.clone());out.scale.setScalar(.001)
 const result=await new GLTFExporter().parseAsync(out,{binary:true,onlyVisible:true})
 window.download(result,'model/gltf-binary','formcut-garment.glb')
}
export function display(data){
 el('info8').textContent=(data.lower?'Waist suspension · ':'')+data.panels.filter(x=>!x.includes('frill')||x==='Wrist frill').join('  ·  ')
 build(data);dye();resize();spin(false);view(15);cancelAnimationFrame(animation);tick()
}
