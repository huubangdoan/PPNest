const viewNames={front:'Mặt trước',back:'Mặt sau',left:'Bên trái',right:'Bên phải'}
const profileNames={Regular:'Tiêu chuẩn',Petite:'Nhỏ nhắn',Compact:'Nhỏ gọn',Tall:'Cao',Mismatch:'Thử độ lệch cỡ',Custom:'Tự nhập'}
const categories={Top:'Áo',Legs:'Quần',Skirt:'Chân váy','Top + skirt':'Đầm hoặc bộ áo và chân váy','Top + legs':'Áo liền quần hoặc bộ áo và quần'}
const partNames={Bodice:'Thân áo',Sleeves:'Tay áo','Sleeve cuffs':'Măng sét',Collar:'Cổ áo',Hood:'Mũ trùm',Waistband:'Cạp',Skirt:'Phần váy','Trouser legs':'Ống quần'}
function localMessage(t){
 const n=String(t).match(/\d+/g)||[]
 if(/^Không thấy rõ/.test(t))return t
 for(const [re,msg] of [
 [/pattern separates/,'Rập tách thành '+n[0]+' nhóm. Có '+n[1]+' mảnh rời. Hãy kiểm tra đường nối giữa các nhóm.'],
 [/Conflicting seam/,'Có '+n[0]+' đường may ngược chiều. Kiểm tra thứ tự cạnh và hướng xoay.'],
 [/paired edges differ/,n[0]+' cặp cạnh chênh lệch chiều dài lớn. Xác nhận phần nhún hoặc sửa đường ráp.'],
 [/No reliable extra/,'Chưa tìm được đường ghép bổ sung đáng tin cậy. Thêm góc chụp hoặc nhập rập đã sửa.'],
 [/No reliable|ambiguous/,'Chưa xác định được đường ráp. Kiểm tra các cạnh cần may và các khoảng mở.'],
 [/overlapping joins|surface has disconnected/,'Mặt vải bị rời hoặc chồng cạnh. Kiểm tra các đường may và góc hẹp.'],
 [/large gaps|uncovered/,'Có khoảng hở lớn. Kiểm tra đường ráp, vị trí và số đo.'],
 [/slipped/,'Trang phục bị trượt. Kiểm tra điểm treo, khoảng mở và số đo.'],
 [/intersects the body/,'Vải xuyên vào cơ thể. Kiểm tra số đo và độ dư.'],
 [/crosses itself/,'Vải xuyên qua nhau. Kiểm tra vị trí và đường ráp.'],
 [/Excessive/,'Vải căng quá mức. Kiểm tra chiều dài các cạnh và số đo.'],
 [/outside the body|outside the fitting|orientation|clustered|placement|coordinates/,'Kiểm tra vị trí, hướng xoay và đơn vị của các mảnh.'],
 [/collapsed|invalid mesh|Unstable|usable faces/,'Không tạo được mặt vải ổn định. Kiểm tra đơn vị và hướng may.'],
 [/20 MP|smaller photos/,'Hãy giảm dung lượng ảnh. Mỗi ảnh tối đa 20 triệu điểm ảnh.'],
 [/contrasting|BytesIO|identify|truncated|image file/,'Dùng ảnh JPEG hoặc PNG rõ nét trên nền trơn tương phản.'],
 [/garment selection/,'Lựa chọn loại trang phục không hợp lệ.'],
 [/front view/,'Vui lòng thêm ảnh mặt trước.'],
 [/GarmentCode JSON/,'Chọn tệp JSON GarmentCode có các mảnh rập và đường may.'],
 [/Waist height/,'Chiều cao eo cần bằng 56–69% chiều cao cơ thể trong mô hình này.'],
 [/rig range|body measurements/,'Kiểm tra số đo cơ thể và đơn vị cm. Giá trị nằm ngoài phạm vi mô hình.'],
 [/allowances|allowance|stitch-line/,'Dùng tọa độ đường may đã trừ phần chừa đường may.'],
 [/open and sewn/,'Một cạnh vừa được đánh dấu để mở vừa có đường may.'],
 [/boundary|outline|dart|zero length/,'Kiểm tra đường bao kín, điểm trùng và đầu ly.'],
 [/endpoint|edge|units|panel|curve|Mesh budget|nodes/,'Kiểm tra số mảnh, đơn vị, cạnh và các điểm nối trong tệp rập.'],
 [/fetch|network/i,'Mất kết nối với máy chủ. Hãy thử lại.']
 ])if(re.test(t))return msg
 return 'Không xử lý được dữ liệu. Kiểm tra ảnh hoặc tệp rập rồi thử lại.'
}
function hintMarkup(h){
 if(!h)return ''
 const low=h.score<h.threshold
 const heading=h.multiple?'Có thể có nhiều hình trong ảnh':low?'Chưa xác định rõ':categories[h.category]
 const parts=Object.entries(h.score<.5?{}:h.parts).sort((a,b)=>b[1]-a[1])
 return '<strong>'+heading+'</strong><p>'+(low?'Gợi ý gần nhất · '+categories[h.category]+' · ':'Điểm mô hình · ')+pct(100*h.score)+' · '+h.views+' góc</p>'+
  (h.multiple?'<p>Hãy tách ảnh ghép, mỗi ô chỉ dùng một góc chụp.</p>':'')+
  (h.unclear?'<p>Nền ảnh chưa đủ rõ. Chụp trọn sản phẩm trên nền trơn, tránh bóng đổ.</p>':'')+
  (low&&h.alternatives?.length?'<p>Khả năng khác · '+categories[h.alternatives[0].category]+' · '+pct(100*h.alternatives[0].score)+'</p>':'')+
  (parts.length?'<div>'+parts.map(([k,v])=>'<span>'+partNames[k]+' '+Math.round(v*100)+'%</span>').join('')+'</div>':'')+
  '<small>'+(h.views===1?'Một ảnh chưa thể xác nhận các phần liền hay tách rời. ':'')+(h.review?'Cần kiểm tra. ':'')+(h.views<4?'Thêm ảnh mặt sau và hai bên. ':'')+'Gợi ý từ ảnh, chưa xác nhận đường may khuất. Điểm chưa hiệu chuẩn.</small>'
}
let pending=0
async function recognizePhotos(){
 const seq=++pending,box=$('hints'),photos={...images}
 box.hidden=!photos.front
 if(box.hidden)return
 box.textContent='Đang nhận diện trang phục…'
 try{
  const payload={}
  for(const [k,v] of Object.entries(photos))payload[k]=v.startsWith('/')?await readFile(await (await fetch(v)).blob()):v
  const h=await api('/recognize',payload)
  if(seq!==pending||step!==1)return
  box.innerHTML=hintMarkup(h)
  status(h.review?'Cần kiểm tra':'Đã nhận diện',h.review)
 }catch(e){if(seq===pending&&step===1){box.textContent=e.message;status('Cần kiểm tra',true)}}
}
function diagnostics(r){
 const f=run?.fit,s=run?.stats,c=r.continuity
 return [r.panels+' mảnh · '+r.seams+' đường ráp · '+r.groups.length+' nhóm',
  'Đơn vị rập · '+r.mm_per_unit+' mm',
  ...r.issues.map(localMessage),
  c&&('Đoạn đã ghép · '+(c.segments-c.unresolved)+' / '+c.segments+'\nKhe lớn nhất · '+c.max_gap_mm+' mm\nCặp tam giác xuyên nhau · '+(c.crossing_pairs??'chưa đo')+'\nNếp gập mạnh · '+c.folded_segments),
  s&&('Độ biến dạng P95 · '+s.strain+'%\nĐỉnh xuyên cơ thể · '+s.inside),
  f&&('Điểm tiếp xúc xuyên cơ thể · '+f.sampleHits+'\nSố đo nhập / đo trên mô hình (cm)\n'+f.target.map((v,i)=>labels[i]+' · '+v+' / '+f.measured[i]).join('\n')),
  data.record&&('Độ trùng rập · '+pct(data.record.pattern11)+'\nĐộ trùng ảnh · '+pct(data.record.visual11))
 ].filter(Boolean).join('\n')
}
function outline(p){
 let all=[...(p.a||[]),...(p.b||[])],r=Math.max(...all.flat().map(Math.abs))*1.07
 const poly=(v,c)=>v?'<polygon fill="'+c+'" points="'+v.join(' ')+'"/>':''
 return '<svg viewBox="'+[-r,-r,2*r,2*r].join(' ')+'"><defs><clipPath id="mask'+p.i+'">'+poly(p.a,'black')+'</clipPath></defs>'+poly(p.a,'#de813e')+poly(p.b,'#6b66b9')+'<g clip-path="url(#mask'+p.i+')">'+poly(p.b,'#2b8374')+'</g></svg>'
}
const $=id=>document.getElementById(id),views=['front','back','left','right'],pct=x=>x==null?'Không có':x.toFixed(1)+'%',sum=(rows,k)=>rows.reduce((a,r)=>a+(r[k]||0),0)
let rows=[],active='',images={},data,revision=0
async function api(url,payload){
 const r=await fetch(url,payload?{method:'POST',body:JSON.stringify(payload)}:{}).catch(()=>{throw Error(localMessage('network'))})
 if(!r.ok){
  throw Error(localMessage((await r.json().catch(()=>({}))).error||''))
 }
 return r.json()
}
function cases(){
 let a=rows.slice(),mode=$('order').value
 if(mode!=='id')a.sort((a,b)=>mode==='best'?b.pattern11-a.pattern11:((b.pattern11-b.pattern10)-(a.pattern11-a.pattern10))*(mode==='gain'?1:-1))
 $('cases').innerHTML=a.map(r=>'<button class="'+(r.id===active?'selected':'')+'" onclick="pick(\''+r.id+'\')">'+r.id.slice(5)+'<span>'+pct(r.pattern10)+' → '+pct(r.pattern11)+'</span></button>').join('')
}
$('order').onchange=cases
function readFile(file){return new Promise((ok,no)=>{let reader=new FileReader();reader.onload=()=>ok(reader.result);reader.onerror=no;reader.readAsDataURL(file)})}
async function contours(){
 const seq=revision
 const charts=await Promise.all(Object.entries(images).map(async ([name,src])=>{
  const img=new Image();img.src=src;await img.decode()
  const canvas=document.createElement('canvas'),f=480/Math.max(img.width,img.height)
  const w=canvas.width=Math.max(1,Math.round(img.width*f)),h=canvas.height=Math.max(1,Math.round(img.height*f))
  const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,w,h)
  const pixels=ctx.getImageData(0,0,w,h).data
  const gray=(x,y)=>{const i=4*(y*w+x);return .299*pixels[i]+.587*pixels[i+1]+.114*pixels[i+2]}
  let border=[]
  for(let x=0;x<w;x++)border.push(gray(x,0),gray(x,h-1))
  for(let y=0;y<h;y++)border.push(gray(0,y),gray(w-1,y))
  border.sort((a,b)=>a-b)
  const bg=border[w+h],mask=new Uint8Array(w*h)
  let l=w,r=-1,t=h,b=-1
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(Math.abs(gray(x,y)-bg)>65){
   mask[y*w+x]=1;l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
  }
  if(b<=t||r<=l)return '<article>Không đo được đường bao</article>'
  const height=b-t+1,width=r-l+1
  let intersection=0,union=0,path='',splitRows=0
  const spans=[]
  for(let y=t;y<=b;y++){
   let first=r,last=l,runs=0,start=-1
   for(let x=l;x<=r;x++){
    const m=mask[y*w+x],opp=mask[y*w+r+l-x]
    intersection+=m&opp;union+=m|opp
    if(m){
     first=Math.min(first,x);last=Math.max(last,x)
     if(start<0)start=x
    }
    if(start>=0&&(!m||x===r)){
     const size=x-start+m
     if(size>=.03*width)runs++
     path+='M'+start+' '+y+'h'+size;start=-1
    }
   }
   if(runs>1)splitRows++
   spans.push(Math.max(0,last-first+1))
  }
  const bands=[.1,.3,.5,.7,.9].map(u=>{
   let i=Math.round((height-1)*u)
   return '<tr><td>'+Math.round(100*u)+'%</td><td>'+pct(spans[i]/height*100)+'</td><td data-ratio="'+spans[i]/height+'">—</td></tr>'
  }).join('')
  return '<article><b>'+viewNames[name]+'</b><svg style="height:270px" viewBox="'+[l-4,t-4,width+8,height+8].join(' ')+'"><path d="'+path+'" fill="none" stroke="#27766d" stroke-width="1.1"/><path stroke="#efa74b" stroke-width="1.4" stroke-dasharray="5 3" d="M'+((r+l+1)/2)+' '+t+'v'+height+'"/>'+[.1,.3,.5,.7,.9].map(u=>'<path d="M'+l+' '+(t+height*u)+'h'+width+'" stroke="#a8e0ca"/>').join('')+'</svg><b>'+pct(100*intersection/union)+' trùng khớp khi lật ảnh</b><p>'+pct(100*splitRows/height)+' số hàng có nhiều vùng tách biệt</p><table style="width:100%"><tr><th>Vị trí từ trên</th><th>Rộng / cao</th><th>cm</th></tr>'+bands+'</table></article>'
 }))
 if(seq!==revision||!$('trace11'))return
 $('trace11').innerHTML=charts.join('')
 const scale=$('scale11')
 scale.oninput=()=>document.querySelectorAll('#trace11 [data-ratio]').forEach(el=>el.textContent=scale.valueAsNumber>0?(scale.valueAsNumber*el.dataset.ratio).toFixed(1):'—')
}

function showTab(b){
 for(let x of $('tabs').children)x.classList.toggle('selected',x===b)
 const key=b.textContent,r=data.record,d=data.draft,out=$('output')
 if(key==='Đường bao từ ảnh'){
  out.innerHTML='<p>Đo bề rộng ở năm vị trí. Các vùng tách biệt có thể là khoảng hở, nhánh hoặc nền ảnh. Ảnh mặt trước không xác nhận được đường may khuất. Nhập chiều cao thực tương ứng để ước lượng bề rộng trên ảnh. Kết quả chưa tính chiều sâu, độ co giãn và phần chừa đường may.</p><label>Chiều cao trên mặt phẳng ảnh (cm) <input type=number min=1 step=.1 id=scale11 placeholder="Tùy chọn"></label><div class=gallery id=trace11></div>'
  contours().catch(()=>{if($('trace11'))$('trace11').textContent='Không đo được các góc này.'})
  return
 }
 if(key==='Đường may'){
  out.innerHTML='<p>Mảnh rập và cạnh đánh số từ 0 · Điểm ghép chưa hiệu chuẩn</p>'+d.pattern.stitches.map((s,i)=>'<div style="border-top:1px solid #ddd;padding:8px">'+s.slice(0,2).map(x=>esc(x.panel)+' #'+x.edge).join(' ↔ ')+' &nbsp; '+(d.evidence?.seams?.[i]!=null?pct(100*d.evidence.seams[i]):'Có trong tệp')+'</div>').join('')
  return
 }
 let cards=[]
 if(key==='Các mảnh rập'){
  cards=data.paths.map(({name,points})=>{
   let [w,h]=[0,1].map(i=>points.map(p=>p[i])),x=Math.min(...w),y=Math.min(...h),a=Math.max(...w)-x,c=Math.max(...h)-y
   return '<article><svg viewBox="'+[x-6,-y-c-6,a+12,c+12].join(' ')+'"><polygon transform="scale(1 -1)" fill="#c2e6dd" stroke="#176959" vector-effect="non-scaling-stroke" points="'+points.join(' ')+'"/></svg><b>'+esc(name)+'</b><br>'+Math.round(a)+' × '+Math.round(c)+' mm<br>Có mặt / đường biên<br>'+(d.evidence?.panel_and_schema?.[name]?.map(z=>pct(100*z)).join(' / ')||'Có trong tệp')+'</article>'
  })
 }else if(key==='Đối chiếu hình ảnh'){
  cards=views.map((v,i)=>'<article><b>'+viewNames[v]+'</b><img src="'+images[v]+'">'+[data.before,r].map((z,j)=>z.views[i]?'<img src="data:image/png;base64,'+z.views[i].image+'">V'+(10+j)+' · '+pct(z.views[i].score):'<p>Không có mô phỏng</p>').join('')+'</article>')
 }else cards=(key==='Rập V10'?data.before:r).pairs.map((p,i)=>'<article>'+outline({...p,i})+'<b>'+pct(p.score)+'</b><br>'+(p.original||'Mảnh thừa')+'<br>'+(p.draft||'Thiếu mảnh')+'</article>')
 out.innerHTML=(key==='Các mảnh rập'?'<p>Kích thước bao ước lượng · Mỗi mảnh có tỉ lệ hiển thị riêng</p>':'<p><b style="color:#2b8374">Trùng nhau</b> · <b style="color:#ae5d24">Chỉ rập gốc</b> · <b style="color:#6b66b9">Chỉ dự đoán</b></p>')+'<div class=gallery>'+cards.join('')+'</div>'
}
function download(text,type,name){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}
const esc=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
let step=1,title='',profiles={},run=null,source='',running=false
const samples={joined:'Đầm ráp eo',continuous:'Đầm liền',top:'Áo kiểu',skirt:'Chân váy',photo:'Đầm xám'}
const sampleIds={top:'rand_300PM233IZ',skirt:'rand_2C2MCFXST8'}
function warn(message){$('msg').textContent=message}
function busy(message){
 running=!!message;$('busy').hidden=!message;$('progress').textContent=message||''
 $('primary').disabled=running
}
function status(text,issue=false){$('badge').textContent=text;$('badge').className=issue?'warn':''}
function advanced(id){
 if(id)$(id).open=true
 if(!$('drawer').open)$('drawer').showModal()
 if(id)$(id).scrollIntoView({block:'nearest'})
}
$('advanced').onclick=()=>advanced()
$('close').onclick=()=>$('drawer').close()
function setStep(i){
 step=i;warn('')
 for(let j=1;j<=4;j++)$('s'+j).hidden=j!==i
 Array.from($('steps').children).forEach((b,j)=>b.classList.toggle('on',i===j+1))
 $('primary').textContent=i===1?(images.front?'Dự đoán các mảnh rập':'Chọn ảnh mặt trước'):i===2?(data.blocked?'Thêm hoặc thay ảnh':'Chọn số đo cơ thể'):i===3?'Tạo mô phỏng 3D':(run?.vertices?'Chỉnh số đo':'Kiểm tra lại rập')
}
function photoInputs(){
 $('photos').innerHTML=views.map((k,i)=>'<label><input type=file hidden accept="image/jpeg,image/png,image/webp" onchange="changeView(this,\''+k+'\')">'+(images[k]?'<img alt="'+viewNames[k]+'" src="'+images[k]+'">':'<b>+</b>')+viewNames[k]+(i?'':' · bắt buộc')+'</label>').join('')
}
function clearResult(){
 pending++;$('hints').hidden=$('confirmHint').hidden=true
 revision++;busy('');run=null;data=null;$('stage').hidden=$('camera').hidden=$('tools').hidden=true
 $('still').hidden=false;$('caption').textContent='';$('debug').textContent='Chưa kiểm tra đường may.';$('output').textContent='Thêm rập để kiểm tra từng mảnh.';$('tabs').replaceChildren()
 $('fitSummary').replaceChildren();$('fitnote').textContent='';$('fixes').replaceChildren();$('adjust').hidden=true
}
function showPhotos(){
 clearResult();photoInputs();setStep(1);active='';recognizePhotos()
 $('kind11').textContent='Ảnh tham khảo';$('title11').textContent=images.front?'Mặt trước':'Trang phục của bạn'
 status(images.front?'Sẵn sàng':'Đang chờ ảnh')
 $('still').innerHTML=images.front?'<img alt="Ảnh mặt trước" src="'+images.front+'">':'<div id=empty><svg viewBox="0 0 100 100" fill="none" stroke="#69847c" stroke-width="1.3"><path d="M16 85V16H84V85Z" stroke-dasharray="3 3"/><path d="M35 26l-14 9 6 11 7-4v32h32V42l7 4 6-11-14-9-7-2q-8 12-16 0z"/><path d="M36 69h28" stroke-dasharray="2 2"/></svg>Xem trước trang phục<p>Chọn ảnh mặt trước hoặc thử một bộ rập mẫu.</p></div>'
}
$('new').onclick=()=>{images={};showPhotos()}
async function changeView(input,k){
 const file=input.files[0];if(!file)return
 if(!['image/png','image/jpeg','image/webp'].includes(file.type))return warn('Chọn ảnh JPEG, PNG hoặc WebP hợp lệ.')
 const value=await readFile(file)
 images[k]=value;showPhotos()
}
function tileView(){
 $('still').hidden=false;$('stage').hidden=$('camera').hidden=true
 const detached=data.review.detached
 $('still').innerHTML='<div class=tiles>'+data.paths.map(({name,points},i)=>{
 const x=points.map(p=>p[0]),y=points.map(p=>p[1]),a=Math.min(...x),b=Math.max(...y)
 const box=[a-10,-b-10,Math.max(...x)-a+20,b-Math.min(...y)+20]
 return '<div><svg viewBox="'+box.join(' ')+'"><polygon points="'+points.join(' ')+'" transform="scale(1 -1)" stroke="#355b53" vector-effect="non-scaling-stroke" fill="'+(detached.includes(name)?'#efc296':'#95c1b2')+'"/></svg>'+(data.draft?.evidence?.outline&&pieceNames[name]||'Mảnh '+(i+1))+(detached.includes(name)?' · chưa nối':'')+'</div>'
 }).join('')+'</div><section id=similar></section>'
 showSimilar()
 $('caption').textContent='Rập phẳng · Từng mảnh được phóng riêng để dễ quan sát'
}
// Dataset matches are for reference. They never replace the current pattern.
function overlay(mine,theirs){
 const draw=(shapes,style)=>shapes.map(p=>'<polygon points="'+p.join(' ')+'" '+style+' vector-effect="non-scaling-stroke"/>').join('')
 const x=[...mine,...theirs].flat().map(p=>Math.abs(p[0])),r=Math.max(...x)+.04
 return '<svg viewBox="'+[-r,-.04,2*r,1.08].join(' ')+'">'+draw(mine,'fill="#95c1b2"')+draw(theirs,'fill="none" stroke="#b4561f" stroke-width="1.6"')+'</svg>'
}
function similarMarkup(garments){
 const percent=v=>'<b>'+Math.round(v*100)+'%</b>'
 let html='<h3>Rập tương tự trong bộ dữ liệu</h3><p><i class=mine></i>Rập của bạn <i class=theirs></i>Rập trong bộ dữ liệu</p>'
 if(garments?.matches.length)html+='<div class=matches>'+garments.matches.map(m=>'<div><div class=pair>'+m.views.map((v,i)=>overlay(garments.query[i],v)).join('')+'</div>'+percent(m.similarity)+' '+categories[m.category]+(m.parts.includes('Sleeves')?', có tay':m.category==='Skirt'||m.category==='Legs'?'':', không tay')+(m.parts.includes('Collar')?', có cổ':'')+(m.parts.includes('Hood')?', có mũ':'')+'<small>'+esc(m.id)+'</small></div>').join('')+'</div><p>So hình thân trước và thân sau với '+garments.compared+' rập cùng loại, sau khi đưa về cùng chiều cao. Tay và cổ không tính vào phần trăm.</p>'
 else html+='<p>Không tìm thấy rập cùng loại để so sánh.</p>'
 return html
}
async function showSimilar(){
 const shown=data
 if(shown.blocked)return
 $('similar').innerHTML='<p>Đang tìm rập tương tự…</p>'
 try{
  shown.similar??=api('/similar',shown.draft)
  const found=await shown.similar
  if(data===shown&&$('similar'))$('similar').innerHTML=similarMarkup(found)
 }catch{
  shown.similar=undefined
  if(data===shown&&$('similar'))$('similar').innerHTML='<p>Chưa so sánh được với bộ dữ liệu.</p>'
 }
}
function updateCheck(){
 run=null;reviewPanel();tileView();setStep(2);status(data.blocked?'Cần kiểm tra':'Có thể thử đồ',data.blocked)
}
function undoPairs(){data=data.previous;updateCheck()}
async function extraPairs(){
 const seq=revision;busy('Đang tìm cạnh có thể ghép…')
 try{
  const check=data.alternative?await api('/prepare',data.alternative):await api('/supplement',data.draft)
  if(seq!==revision)return
  data={...check,recognition:data.recognition,previous:data,blocked:!!check.review.issues.length}
  updateCheck()
 }catch(e){if(seq===revision)warn(e.message)}finally{if(seq===revision)busy('')}
}
function reviewPanel(){
 const r=run?.review||data.review
 $('confirmHint').hidden=!data.recognition
 $('confirmHint').innerHTML=data.draft.evidence?.structure?.corrected?'<strong>'+categories[data.draft.evidence.structure.category]+'</strong><p>Theo lựa chọn của bạn</p>':hintMarkup(data.recognition)
 adjustPanel()
 $('count').textContent=r.panels+' mảnh · '+r.seams+' đường ráp'+(data.draft.evidence&&Object.keys(images).length<4?' · Thiếu góc chụp. Đường may khuất chỉ là ước lượng.':'')
 $('problems').innerHTML=(r.issues.length&&data.recognition?'<div>Đã đọc được ảnh. Chưa thể dựng 3D vì rập còn lỗi.</div>':'')+r.issues.map(t=>'<div>'+esc(localMessage(t))+'</div>').join('')
 $('fixes').innerHTML=(r.issues.length?'<p>Thử thêm ảnh mặt sau hoặc bên hông. Nếu có tệp rập, hãy nhập lại sau khi sửa đường ráp.</p>':'<p>'+(data.draft.evidence?.sewing?'Mọi đường may đã khớp chiều dài, không còn mảnh rời.'+(data.draft.evidence.sewing.gathered?' Có '+data.draft.evidence.sewing.gathered+' đường cần nhún hoặc cầm vải.':''):'Các mảnh đã nối.')+' Hãy thử trên người mẫu để kiểm tra độ vừa.</p>')+'<button onclick="advanced(\'inspect\')">Xem mảnh rập và đường may</button>'
 const number=name=>data.paths.findIndex(v=>v.name===name)+1
 const pairName=pair=>pair.map(([k,i])=>'mảnh '+number(k)+' cạnh '+i).join(' ↔ ')
 if(r.length.length||r.direction.length)$('problems').innerHTML+='<div>Cạnh đánh số từ 0 · '+[...r.length,...r.direction].map(pairName).join(' · ')+'</div>'
 if(data.alternative)$('fixes').innerHTML+='<button onclick="extraPairs()">Thử đổi cạnh trên cùng hai mảnh</button>'
 else if(data.previous&&data.draft.evidence.reassigned_edges)$('fixes').innerHTML+='<p>Đề xuất đổi cạnh, chưa xác nhận · '+data.draft.evidence.reassigned_edges.map(e=>pairName(e.previous)+' → '+pairName(e.replacement)).join(' · ')+'</p><button onclick="undoPairs()">Hoàn tác gợi ý</button>'
 else if(data.previous)$('fixes').innerHTML+='<p>Đang thử '+data.draft.evidence.additional_pairs+' đường ráp bổ sung. Hãy kiểm tra từng gợi ý trước khi dùng.</p><button onclick="undoPairs()">Hoàn tác gợi ý</button>'
 else if(r.groups.length>1&&!r.length.length&&!r.direction.length&&data.draft.evidence)$('fixes').innerHTML+='<button onclick="extraPairs()">Thử ghép các cạnh còn trống</button>'
 if(data.record)$('fixes').innerHTML+='<button onclick="original()">Mở rập gốc của mẫu</button>'
 $('debug').textContent=diagnostics(r)
 $('tabs').innerHTML=[...(data.record?['Rập V11','Rập V10','Đối chiếu hình ảnh']:[]),'Các mảnh rập','Đường may',...(Object.keys(images).length?['Đường bao từ ảnh']:[])].map(k=>'<button onclick="showTab(this)">'+k+'</button>').join('')
 showTab($('tabs').firstChild)
}
async function loadDraft(get,label,origin,photos={},key=''){
 $('drawer').close();clearResult();images=photos;photoInputs();active=key;title=label;source=origin
 $('kind11').textContent=source;$('title11').textContent=title;$('still').replaceChildren();setStep(1)
 const seq=revision;busy(origin==='Dự đoán từ ảnh'?'Đang phân tích ảnh…':'Đang kiểm tra mảnh rập và đường may…');status('Đang kiểm tra')
 try{
  const result=await get()
  if(seq!==revision)return
  busy('Đang kiểm tra mảnh rập và đường may…')
  const check=await api('/prepare',result.draft)
  if(seq!==revision)return
  data={...result,...check,blocked:!!check.review.issues.length}
  reviewPanel();tileView();setStep(2)
  const uncertain=data.blocked||data.recognition?.review;status(uncertain?'Cần kiểm tra':'Có thể thử đồ',!!uncertain)
 }catch(e){
  if(seq===revision){showPhotos();status('Cần kiểm tra',true);warn('Không đọc được dữ liệu. '+(e instanceof SyntaxError?'Hãy chọn tệp rập JSON hợp lệ.':e.message))}
 }finally{if(seq===revision)busy('')}
}
async function pick(key){
 const photos=key==='photo'?{front:'/example.jpg'}:Object.fromEntries(views.map(v=>[v,'/case/'+key+'/'+v+'.png']))
 return loadDraft(()=>api('/run/'+key),samples[key]||key,'Dự đoán từ ảnh',photos,key)
}
function original(){
 let key=active
 return loadDraft(async()=>({draft:await api('/case/'+key+'/pattern.json')}),title,'Rập gốc',images,key)
}
function sample(k){
 if(k==='photo')return pick(k)
 let id=sampleIds[k],url=id?'/case/'+id+'/pattern.json':'/'+k+'.json'
 return loadDraft(async()=>({draft:await api(url)}),samples[k],id?'Rập gốc trong bộ kiểm tra':'Rập mẫu')
}
document.querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>sample(b.dataset.id))
for(const id of ['pattern','replace'])$(id).onchange=e=>{
 const file=e.target.files[0];if(!file)return
 e.target.value=''
 loadDraft(async()=>({draft:JSON.parse(await file.text())}),file.name,'Rập đã nhập',images)
}
$('patternSave').onclick=()=>download(JSON.stringify(data.draft,null,2),'application/json','pattern.json')
async function predict(choice){
 if(!images.front)return $('photos').querySelector('input').click()
 const input={...images}
 const id=rows.find(r=>views.every(v=>input[v]==='/case/'+r.id+'/'+v+'.png'))?.id
 await loadDraft(async()=>{
  const payload={}
  for(const [k,v] of Object.entries(input))payload[k]=v.startsWith('/')?await readFile(await (await fetch(v)).blob()):v
  if(choice)payload.choice=choice
  const next=await api('/predict',payload)
  if(id){
   const saved=await api('/run/'+id)
   const equal=(a,b)=>typeof a==='number'?Math.abs(a-b)<.001:a&&typeof a==='object'?b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>equal(a[k],b[k])):a===b
   if(equal(next.draft.pattern,saved.draft.pattern))return {...saved,...next}
  }
  return next
 },id||'Trang phục của bạn','Dự đoán từ ảnh',input,id||'')
}
// Corrections re-run the pattern choice. They never edit coordinates by hand.
const pieceNames={front:'Thân trước',back:'Thân sau',sleeve_left:'Tay trái',sleeve_right:'Tay phải'}
const partChoices={Top:['Sleeves','Sleeve cuffs','Collar','Hood','Waistband'],Skirt:['Waistband'],Legs:['Waistband'],'Top + skirt':['Sleeves','Sleeve cuffs','Collar','Hood','Waistband'],'Top + legs':['Sleeves','Sleeve cuffs','Collar','Hood','Waistband']}
const neckNames={round:'Tròn',v:'Chữ V',square:'Vuông'}
function adjustPanel(){
 const s=data.draft.evidence?.structure,box=$('adjust')
 box.hidden=!s||!images.front||!!data.record
 if(box.hidden)return box.replaceChildren()
 const boxes=(cat,on)=>partChoices[cat].map(k=>'<label><input type=checkbox value="'+k+'"'+(on.includes(k)?' checked':'')+'> '+partNames[k]+'</label>').join('')
 box.innerHTML='<b>Nhận diện chưa đúng? Chỉnh tại đây</b><label>Loại trang phục<select id=fixKind>'+Object.entries(categories).map(([k,v])=>'<option value="'+k+'"'+(k===s.category?' selected':'')+'>'+v+'</option>').join('')+'</select></label><div id=fixParts>'+boxes(s.category,s.parts)+'</div><label id=neckRow>Kiểu cổ<select id=fixNeck><option value="">Tự chọn theo ảnh</option>'+Object.entries(neckNames).map(([k,v])=>'<option value="'+k+'"'+(s.corrected&&k===s.neck?' selected':'')+'>'+v+'</option>').join('')+'</select></label>'+(s.unmatched?.length?'<p>Chưa có mẫu đủ lựa chọn này, đã dùng mẫu gần nhất. Chưa đáp ứng · '+s.unmatched.map(k=>partNames[k]||'Kiểu cổ').join(', ')+'</p>':'')+(data.draft.evidence.outline?'<label>Rộng ngang ngực hoặc eo (cm)<input id=fixWidth type=number min=20 max=120 step=.5 value="'+data.draft.evidence.outline.width_cm+'"></label><label>Chiều dài (cm)<input id=fixLength type=number min=20 max=180 step=.5 value="'+data.draft.evidence.outline.length_cm+'"></label><p>Ảnh không cho biết kích thước thật. Đo áo rồi nhập số vào đây.</p>':'')+'<button id=fixRun>Dựng lại rập</button>'
 $('fixKind').onchange=e=>{$('fixParts').innerHTML=boxes(e.target.value,s.parts);neckRow()}
 const neckRow=()=>{const on=k=>$('fixParts').querySelector('[value="'+k+'"]')?.checked;$('neckRow').hidden=!partChoices[$('fixKind').value].includes('Collar')||on('Collar')||on('Hood')}
 $('fixParts').onchange=neckRow;neckRow()
 const measured=k=>{const v=$(k)?.valueAsNumber,o=data.draft.evidence.outline;return v&&v!==(k==='fixWidth'?o.width_cm:o.length_cm)||s.sized&&v?v:null}
 $('fixRun').onclick=()=>predict({width:measured('fixWidth'),length:measured('fixLength'),category:$('fixKind').value,neck:$('neckRow').hidden?null:$('fixNeck').value||null,parts:Object.fromEntries(Array.from($('fixParts').querySelectorAll('input'),x=>[x.value,x.checked]))})
}
let form='',forms={},labels=[]
const savedBodies={}
function changeForm(next){
 if(form)savedBodies[form]={name:$('profile').value,values:Array.from($('fields').querySelectorAll('input'),el=>el.value)}
 form=next
 labels=['Chiều cao','Vòng ngực','Vòng eo','Vòng hông','Dài tay','Cao eo']
 profiles=forms[form]
 $('profile').innerHTML=[...Object.keys(profiles),'Custom'].map(k=>'<option value="'+k+'">'+profileNames[k]+'</option>').join('')
 $('profile').value=savedBodies[form]?.name||'Regular'
 fields(savedBodies[form]?.values)
}
function invalidateFit(){
 if(run){run=null;reviewPanel();$('fitSummary').replaceChildren();$('fitnote').textContent=''}
}
function fields(values){
 invalidateFit()
 const a=values||profiles[$('profile').value]
 if(!a)return
 $('fields').innerHTML=labels.map((l,i)=>'<label>'+l+'<input type=number '+(i===5?'placeholder="Tự động"':'required')+' step=.1 value="'+(a[i]??'')+'"></label>').join('')
}
$('forms').onchange=e=>changeForm(e.target.value)
$('profile').onchange=()=>fields()
$('fields').oninput=()=>{invalidateFit();$('profile').value='Custom'}
function go(i){
 if(running)return
 if(i===1){showPhotos();return}
 if(!data&&i===3){setStep(3);status('Nhập số đo trước khi tải ảnh');$('primary').textContent='Tiếp tục tải ảnh';return}
 if(!data){warn('Trước tiên hãy chọn ảnh hoặc rập.');return}
 if(i===2||data.blocked){tileView();setStep(2);return}
 if(i===4)return fit()
 tileView();setStep(3);status('Chọn số đo')
}
Array.from($('steps').children).forEach((b,i)=>b.onclick=()=>go(i+1))
$('primary').onclick=()=>step===1?predict():step===2?go(data.blocked?1:3):step===3?(data?fit():showPhotos()):go(run?.vertices?3:2)
async function fit(){
 const seq=revision
 const target=Array.from($('fields').querySelectorAll('input')).map(el=>el.valueAsNumber)
 if($('fields').querySelector('label:last-child input').validity.badInput)return warn('Kiểm tra chiều cao eo theo cm.')
 if(Number.isNaN(target[5]))target.pop()
 if(target.length<5||target.some(v=>!isFinite(v)||v<=0)){setStep(3);return warn('Nhập số đo lớn hơn 0 theo cm.')}
 run=null;tileView();setStep(4);$('tools').hidden=true;$('fitSummary').replaceChildren();$('fitnote').textContent='Đang kiểm tra đường may, độ rủ và tiếp xúc với cơ thể.'
 status('Đang kiểm tra');busy('Đang ráp các mảnh…')
 const timer=setTimeout(()=>{if(seq===revision)busy('Đang kiểm tra độ vừa…')},1200)
 try{
  const r=await api('/fit11',{...data.draft,mannequin:form,profile:target})
  if(seq!==revision)return
  run=r;reviewPanel()
  const notes=r.review.warnings||[]
  if(!r.vertices){
   $('fitnote').textContent=r.review.issues.map(localMessage).join(' ')
   status('Cần kiểm tra',true);$('fitSummary').innerHTML='<button onclick="go(3)">Kiểm tra số đo</button>';return
  }
  const room=await import('/room.js')
  if(seq!==revision)return
  $('still').hidden=true;$('stage').hidden=false;room.display(r)
  $('camera').hidden=$('tools').hidden=false
  $('caption').textContent='Kéo để xoay · Cuộn hoặc chụm ngón tay để thu phóng'
  const ok=r.fit.pass&&!data.draft.evidence,basic=r.review.preview_only
  status(basic?'Xem cơ bản':ok?'Sẵn sàng':'Rập ước lượng',!ok&&!basic&&!data.draft.evidence)
  $('fitnote').textContent=basic?'Hình dáng cơ bản, áo được giữ ở vai hoặc eo. Chưa kiểm tra được độ vừa'+(notes.some(t=>/intersects|uncovered|Excessive/.test(t))?', có chỗ có thể chật.':'.'):(r.review.continuity?.crossing_pairs?'Vải xuyên qua nhau. Kiểm tra vị trí và đường may. ':r.review.continuity?.folded_segments?'Kiểm tra nếp gập ở cả hai mặt đường may. ':!r.fit.pass?'Kiểm tra vùng chật và độ căng trước khi dùng. ':data.draft.evidence?'Rập ước lượng từ ảnh. Kiểm tra đường may trước khi cắt. ':'Rập đạt các tiêu chí độ vừa cho số đo này. ')+ 'Đây là mô phỏng.'
  $('fitSummary').innerHTML='<b>'+(form==='male'?'Nam':'Nữ')+' · '+profileNames[$('profile').value]+' · '+target[0]+' cm</b>'+r.fit.ease.map((v,i)=>v==null?'':'<div><span>'+labels[i+1]+' · độ dư</span><b>'+(v>0?'+':'')+v+' cm</b></div>').join('')
 }catch(e){if(seq===revision){run=null;tileView();status('Cần kiểm tra',true);$('fitnote').textContent='Không thể xem trước. '+e.message}}
 finally{clearTimeout(timer);if(seq===revision){setStep(4);busy('')}}
}
async function init(){
 showPhotos()
 const [a,p]=await Promise.all([api('/summary.json'),api('/body-profiles')])
 rows=a;forms=p
 changeForm($('forms').querySelector(':checked').value)
 const ok=a.filter(r=>r.visual11!=null),mean=(a,k)=>pct(sum(a,k)/a.length)
 api('/check-results').then(d=>{
  const checks=Object.values(d)
  $('stats').textContent+='\nKiểm tra hiển thị hiện tại · '+checks.filter(r=>r.ready).length+' / '+checks.length+' mẫu có thể hiển thị trên dáng nữ tiêu chuẩn. Chưa tính các đường ráp gợi ý.'
 }).catch(()=>{})
 $('stats').textContent='Kết quả trước khi kiểm tra đường ráp\nĐộ trùng khớp rập · '+mean(a,'pattern10')+' → '+mean(a,'pattern11')+'\nĐộ trùng khớp hình ảnh · '+mean(ok,'visual10')+' → '+mean(ok,'visual11')+' ('+ok.length+' cặp mô phỏng)\n'+(a.length-ok.length)+' mẫu thiếu mô phỏng · '+mean(a,'visual11')+' nếu tính mẫu thiếu là 0\nF1 đường may dự đoán trực tiếp · '+pct(200*sum(a,'correct')/(sum(a,'actual')+sum(a,'proposed')))
 cases()
 api('/recognition-report').then(r=>{
  const a=r.reused92
  $('pilot').textContent='Nhận diện chỉ dùng đường bao của trang phục. Hình in, màu, nếp gấp và bóng bên trong ảnh bị bỏ qua. Số mẫu đúng nhóm trên 92 mẫu mô phỏng đã dùng trước đây · ảnh trước 85/92, bốn góc 86/92. Tệp tải bên dưới là báo cáo của mô hình cũ.'
 }).catch(()=>$('pilot').textContent='Chưa tải được báo cáo.')
 if(location.pathname==='/editor')return go(3)
 if(['/pink-blouse.html','/green-tee.html'].includes(location.pathname)){
  images={front:location.pathname==='/pink-blouse.html'?'/pink.png':'/green.jpg'}
  return showPhotos()
 }
 const q=new URLSearchParams(location.search),id=q.get('id'),h=location.hash.slice(1)
 if(Object.hasOwn(samples,h))return sample(h)
 if(id&&a.some(r=>r.id===id)){
  if(location.pathname==='/assembly'){active=id;title=id;return original()}
  return pick(id)
 }
 if(['/lab','/dataset','/experiments','/v10'].includes(location.pathname))advanced('bench')
 if(location.pathname==='/assembly'){
  if(q.has('current')){
   const saved=sessionStorage.getItem('formcut10')
   if(saved)return loadDraft(async()=>({draft:JSON.parse(saved)}),'Rập hiện tại','Rập đã nhập')
   return warn('Chọn lại rập để mở tại đây.')
  }
  return sample('continuous')
 }
}
init().catch(e=>warn(e.message))
