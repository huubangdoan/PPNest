import * as T from 'three'
import {OrbitControls} from '/3d/OrbitControls.js'
const $=id=>document.getElementById(id),host=$('stage'),scene=new T.Scene(),cam=new T.PerspectiveCamera(32,1,1,15000)
const renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true})
renderer.setPixelRatio(Math.min(devicePixelRatio,1.7));host.append(renderer.domElement)
const ctrl=new OrbitControls(cam,renderer.domElement);ctrl.enableDamping=true;ctrl.autoRotateSpeed=1.6
ctrl.minDistance=450;ctrl.maxDistance=9000
const model=new T.Group();scene.add(model)
scene.add(new T.HemisphereLight(0xfffcf5,0xccccda,1.65))
for(const [x,y,z,i] of [[-3,5,6,2],[4,6,-4,2.5],[3,0,6,.35]]){
 const l=new T.DirectionalLight(0xfff6ec,i);l.position.set(x,y,z);scene.add(l)
}
const floor=new T.Mesh(new T.CylinderGeometry(455,470,20,96),new T.MeshStandardMaterial({color:0xd0c9bd}));floor.position.y=-12;scene.add(floor)
let height=1680,source,seq=0
function angle(deg){dirty=true;
 ctrl.autoRotate=false;$('rotate').textContent='Rotate'
 const a=deg*Math.PI/180,d=Math.max(height*2,2660/cam.aspect)
 cam.position.set(Math.sin(a)*d,height*.52,Math.cos(a)*d);ctrl.target.set(0,height/2,0);ctrl.update()
}
new ResizeObserver(()=>{cam.aspect=host.clientWidth/host.clientHeight;cam.updateProjectionMatrix();renderer.setSize(host.clientWidth,host.clientHeight);angle(0)}).observe(host)
let dirty=true;ctrl.addEventListener('change',()=>dirty=true);renderer.setAnimationLoop(()=>{ctrl.update();if(dirty){renderer.render(scene,cam);dirty=false}})
for(let [k,v] of Object.entries({front:0,side:90,back:180}))$(k).onclick=()=>angle(v)
$('rotate').onclick=()=>{ctrl.autoRotate=!ctrl.autoRotate;$('rotate').textContent=ctrl.autoRotate?'Pause':'Rotate'}
$('save').onclick=()=>{const a=document.createElement('a');a.download='formcut-fit.png';a.href=renderer.domElement.toDataURL();a.click()}
const geom=(v,f)=>{const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(v.flat(),3));g.setIndex(f.flat());g.computeVertexNormals();return g}
function human(a){
 const g=geom(a.points,a.faces)
 const skin=new T.Color('#b37b5d'),base=new T.Color('#303843'),hair=new T.Color('#382622'),lips=new T.Color('#8d4e45')
 const colors=a.points.map(([x,y,z],i)=>{
  const n=a.bones[a.ids[i][3]].name,face=n==='head',h=y*1658/height
  if(face&&(h>1590+.14*z||z<20&&h>1490||Math.abs(x)>65&&h>1520))return hair.toArray()
  if(face&&Math.abs(x)<24&&h>1484&&h<1496&&z>97)return lips.toArray()
  if(face&&Math.abs(Math.abs(x)-32)<21&&h>1559&&h<1567&&z>78)return hair.toArray()
  return (face||n==='neck'||/Hand/.test(n)?skin:base).toArray()
 })
 g.setAttribute('color',new T.Float32BufferAttribute(colors.flat(),3));g.setAttribute('skinIndex',new T.Uint16BufferAttribute(a.ids.flat(),4));g.setAttribute('skinWeight',new T.Float32BufferAttribute(a.weights.flat(),4))
 const body=new T.SkinnedMesh(g,new T.MeshStandardMaterial({vertexColors:true,roughness:.78,side:T.DoubleSide}))
 const bones=a.bones.map(b=>{const bone=new T.Bone();bone.name=b.name;return bone})
 a.bones.forEach(({parent,pos},i)=>{const joint=bones[i];joint.position.fromArray(pos)
 if(parent<0)body.add(joint);else{joint.position.sub(new T.Vector3(...a.bones[parent].pos));bones[parent].add(joint)}})
 body.bind(new T.Skeleton(bones));body.normalizeSkinWeights();model.add(body)
 const bun=new T.Mesh(new T.SphereGeometry(1,28,20),new T.MeshStandardMaterial({color:hair}))
 bun.position.set(0,height*.946,-80);bun.scale.set(55,60,57);model.add(bun)
}
let seams,cloth
function build(data){
 model.traverse(x=>{x.geometry?.dispose();x.material?.dispose();x.skeleton?.dispose()});model.clear()
 height=data.fit.measured[0]*10;human(data.avatar)
 cloth=new T.Mesh(geom(data.vertices,data.faces),new T.MeshPhysicalMaterial({color:$('dye').value,side:T.DoubleSide,sheen:.65,sheenColor:0xabc3c1,roughness:.69}));model.add(cloth)
 seams=new T.Group();model.add(seams);seams.visible=$('lines').checked
 const material=new T.MeshStandardMaterial({color:0x293939})
 for(const s of data.seams){
 const points=s.map(i=>new T.Vector3(...data.vertices[i]))
 if(points.length>=2)seams.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points),Math.max(8,points.length*2),1.1,6,false),material))
 }
 angle(12)
}
$('lines').onchange=()=>{dirty=true;if(seams)seams.visible=$('lines').checked}
$('dye').oninput=()=>{dirty=true;if(cloth)cloth.material.color.set($('dye').value)}
const labels=['Height','Bust','Waist','Hips','Arm length']
const tests=await (await fetch('/profiles.json')).json()
$('tests').innerHTML='<tr><th>Pattern</th><th>Body</th><th>Strain</th><th>Fit</th></tr>'+tests.map(r=>'<tr><td>'+(r.split?'Joined':'Whole')+'</td><td>'+r.profile+'</td><td>'+r.stats.strain+'%</td><td>'+(r.fit.pass?'Pass':'Fail')+'</td></tr>').join('')
function profile(){
 const vals=tests.find(r=>r.profile===$('profile').value).fit.target
 $('inputs').innerHTML=labels.map((l,i)=>'<label>'+l+'<input type=number step=.1 value="'+vals[i]+'"></label>').join('')
}
$('profile').onchange=profile;profile()
async function post(url,body){
 const res=await fetch(url,{method:'POST',body:JSON.stringify(body)}),a=await res.json()
 if(a.error)throw Error(a.error)
 return a
}
async function sew(){
 const ticket=++seq
 $('status').textContent='Meshing the seam lines and solving cloth contact…';$('fit').replaceChildren();$('evidence').textContent='';model.visible=false;dirty=true
 try{
 const d=structuredClone(source);d.profile=[...$('inputs').querySelectorAll('input')].map(v=>Number(v.value))
 let audit
 if($('blind').checked&&d.pattern){
 audit=await post('/audit',d);delete d.pattern.stitches
 for(let p of Object.values(d.pattern.panels)){delete p.translation;delete p.rotation}
 $('evidence').textContent=JSON.stringify(audit,null,2)
 }
 const r=await post('/stitch',d);if(seq!==ticket)return
 build(r);model.visible=true;dirty=true
 const s=r.stats,f=r.fit
 $('status').textContent=d.pieces?s.panels+' canvas pieces · sewn chart preview · decorative trims excluded':s.panels+' panels · '+s.explicit+' supplied seams · '+s.inferred+' inferred · '+s.ambiguous+' uncertain · '+s.placement+' placement'
 $('evidence').textContent=(audit?'Blind recovery · '+audit.correct+' correct of '+audit.suggested+' proposed, '+audit.expected+' supplied\n':'')+r.sourceEdges.map(([a,b])=>a.join(' #')+' ↔ '+b.join(' #')).join('\n')+'\nUncertain links left open · '+JSON.stringify(r.uncertain)
 const predicted=!!d.evidence?.panel_and_schema
 if(predicted)$('status').textContent=s.panels+' predicted panels · '+s.explicit+' predicted stitches · estimated placement · verify open edges before fitting'
 $('fit').className=f.pass&&!predicted?'':'bad'
 $('fit').innerHTML='<b>'+(f.pass?(predicted?'REVIEW':'PASS'):'FAIL')+' · prototype fit screen</b><table><tr><th>cm</th><th>Target</th><th>Body</th><th>Ease</th></tr>'+labels.map((l,i)=>'<tr><td>'+l+'</td><td>'+f.target[i]+'</td><td>'+f.measured[i]+'</td><td>'+(f.ease[i-1]??'—')+'</td></tr>').join('')+'</table><div>p95 strain '+s.strain+'% · '+s.inside+' nodes and '+f.sampleHits+' surface samples inside body</div>'
 }catch(e){$('status').textContent=e.message}
}
async function load(path,label){$('blind').disabled=false;source=await (await fetch(path)).json();$('name10').textContent=label;await sew()}
$('sew').onclick=sew
$('continuous').onclick=()=>load('/continuous.json','Continuous dress')
$('joined').onclick=()=>load('/joined.json','Bodice + skirt')
$('file').onchange=async e=>{try{const f=e.target.files[0];source=JSON.parse(await f.text());$('blind').disabled=!source.pattern;$('name10').textContent=f.name;await sew()}catch(err){$('status').textContent=err.message}}
const id=new URLSearchParams(location.search).get('id')
if(id&&/^rand_[A-Z0-9]{10}$/.test(id))load('/case/'+id+'/pattern.json',id+' · original pattern')
else if(new URLSearchParams(location.search).has('current')){
 source=JSON.parse(sessionStorage.getItem('formcut10'))
 if(source){$('name10').textContent='Current pattern · '+(source.pieces?source.pieces.map(p=>p.id).join(' · '):Object.keys(source.pattern.panels).length+' predicted panels');$('blind').disabled=!source.pattern;sew()}
 else $('status').textContent='Reopen the fitting room from your current draft.'
}else $('continuous').click()
