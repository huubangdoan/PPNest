import * as T from 'three'
import {OrbitControls} from './3d/OrbitControls.js'
import {GLTFExporter} from './3d/GLTFExporter.js'
const el=id=>document.getElementById(id),host=el('stage')
const renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true})
renderer.setPixelRatio(Math.min(devicePixelRatio,2));host.append(renderer.domElement)
const scene=new T.Scene(),cam=new T.PerspectiveCamera(30,1,2,12000),controls=new OrbitControls(cam,renderer.domElement)
controls.enableDamping=true;controls.minDistance=400;controls.maxDistance=11000;controls.autoRotateSpeed=1.8
const model=new T.Group()
scene.add(model,new T.HemisphereLight(0xfffaff,0xc9bdaf,1.65))
for(const [x,y,z,i] of [[-4,6,4,1.65],[3,2,-4,1.9],[4,1,3,.48]]){
 const light=new T.DirectionalLight(0xfff9f3,i);light.position.set(x,y,z);scene.add(light)
}
let fabric,thread,high=1000,radius=300,dirty=true
const realGrades=[[.95,.985],[1,1],[1.06,1.015],[1.12,1.03]]
const grades=realGrades.map(grade=>grade.map(share=>1+(share-1)*2))
function mesh(v,f,mat){
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(v.flat(),3))
 g.setIndex(f.flat());g.computeVertexNormals()
 const m=new T.Mesh(g,mat);model.add(m);return m
}
function spin(on){controls.autoRotate=on;el('spin').textContent=on?'Tạm dừng':'Xoay tự động'}
function angle(a){
 spin(false);const t=a*Math.PI/180,k=Math.tan(Math.PI/12)
 const r=Math.max(high/2,radius/cam.aspect)*1.2*grades[3][0]/k+radius*.5
 controls.target.set(0,0,0);cam.position.set(Math.sin(t)*r,r*.05,Math.cos(t)*r);controls.update();dirty=true
}
let cols=4,rows=1
function draw(){
 const w=host.clientWidth/cols,h=host.clientHeight/rows
 renderer.setScissorTest(true)
 grades.forEach(([wide,tall],i)=>{
  const box=[i%cols*w,(rows-1-Math.floor(i/cols))*h,w,h]
  renderer.setViewport(...box);renderer.setScissor(...box)
  model.scale.set(wide,tall,wide);renderer.render(scene,cam)
 })
 model.scale.set(1,1,1)
}
function size(){
 const w=host.clientWidth,h=host.clientHeight
 if(!w||!h)return
 cols=w<620?2:4;rows=4/cols
 renderer.setSize(w,h);cam.aspect=w/cols/(h/rows);cam.updateProjectionMatrix();dirty=true
}
new ResizeObserver(size).observe(host)
controls.addEventListener('change',()=>dirty=true)
renderer.setAnimationLoop(()=>{if(!host.hidden){controls.update();if(dirty){draw();dirty=false}}})
document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>angle(+b.dataset.view))
el('reset').onclick=()=>angle(12)
el('spin').onclick=()=>spin(!controls.autoRotate)
el('stitchToggle').onchange=e=>{thread.visible=e.target.checked;dirty=true}
el('dye').oninput=e=>{fabric.material.color.set(e.target.value);dirty=true}
el('snapshot').onclick=()=>{
 scene.background=new T.Color('#fff');draw()
 renderer.domElement.toBlob(blob=>window.download(blob,'image/png','fit.png'));scene.background=null;dirty=true
}
el('glb').onclick=async()=>{
 const out=new T.Group();out.add(model.clone());out.scale.setScalar(.001)
 window.download(await new GLTFExporter().parseAsync(out,{binary:true,onlyVisible:true}),'model/gltf-binary','fit.glb')
}
// Tube rings sit exactly on the validated polyline, including corners.
class StitchPath extends T.Curve {
 constructor(points){super();this.points=points}
 getPoint(t,out=new T.Vector3()){
  const end=this.points.length-1,x=t*end,i=Math.min(end-1,Math.floor(x))
  return out.lerpVectors(this.points[i],this.points[i+1],x-i)
 }
 getPointAt(t,out){return this.getPoint(t,out)}
 getTangentAt(t,out){return this.getTangent(t,out)}
}
export function display(d){
 model.traverse(m=>{m.geometry?.dispose();m.material?.dispose()});model.clear()
 fabric=mesh(d.vertices,d.faces,new T.MeshPhysicalMaterial({color:el('dye').value,side:T.DoubleSide,roughness:.5,sheen:.56,sheenColor:0xffded5}))
 thread=new T.Group();model.add(thread)
 for(const s of d.seams){
  const vertices=s.map(i=>new T.Vector3(...d.vertices[i]))
  thread.add(new T.Mesh(new T.TubeGeometry(new StitchPath(vertices),s.length-1,1,6,false),new T.MeshStandardMaterial({color:0x324a44})))
 }
 thread.visible=el('stitchToggle').checked
 const ys=d.vertices.map(v=>v[1]),low=Math.min(...ys),top=Math.max(...ys)
 high=top-low;radius=Math.max(...d.vertices.map(v=>Math.hypot(v[0],v[2])))
 for(const part of model.children)part.position.y=-(low+top)/2
 size();angle(12)
}

// V9 output uses mm, positive Y down. Apply its render-only seam smoothing once.
export function fromV9(d){
 const v=d.vertices.map(p=>p.slice())
 for(let i=0;i<3;i++)for(const edge of d.seams){
  const prev=edge.map(j=>v[j])
  for(let j=1;j<edge.length-1;j++)v[edge[j]]=prev[j].map((x,k)=>x*.54+.23*(prev[j-1][k]+prev[j+1][k]))
 }
 return {vertices:v.map(([x,y,z])=>[x,300-y,z]),faces:d.faces.map(([a,b,c])=>[a,c,b]),seams:d.seams}
}
