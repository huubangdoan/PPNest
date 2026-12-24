"""Pinned cloth swatch check. Each pattern is meshed separately."""
import numpy as np
from PIL import Image,ImageDraw
import warp as wp
wp.init()
@wp.kernel
def step(p:wp.array(dtype=wp.vec3),last:wp.array(dtype=wp.vec3),rest:wp.array(dtype=wp.vec3),edges:wp.array2d(dtype=int),pins:wp.array(dtype=int),out:wp.array(dtype=wp.vec3)):
    i=wp.tid()
    force=wp.vec3(0.,0.018,0.008)
    for k in range(8):
        j=edges[i,k]
        if j>=0:
            v=p[j]-p[i]
            force+=v*(1.-wp.length(rest[j]-rest[i])/wp.max(0.001,wp.length(v)))
    out[i]=p[i]+.71*(p[i]-last[i])+.14*force
    if pins[i]==1:
        out[i]=rest[i]

def verify(parts):
    coords=[];adj=[];pins=[];groups=[]
    for item in parts:
        v=np.asarray(item['vertices'],float);v-=v.min(0)
        spacing=v.max()/36
        img=Image.new('1',(37,37))
        ImageDraw.Draw(img).polygon(list(map(tuple,np.rint(v/spacing).astype(int))),1)
        cells=np.argwhere(np.asarray(img))
        first=len(coords)
        ids={tuple(a):i+first for i,a in enumerate(cells)}
        for y,x in cells:
            coords.append([x*spacing,y*spacing,0])
            pins.append(int((y-1,x) not in ids))
            adj.append([ids.get((y+i,x+j),-1) for i in [-1,0,1] for j in [-1,0,1] if i or j])
        groups.append((item['id'],first,len(coords)))
    def points():return wp.array(np.array(coords,'f'),dtype=wp.vec3,device='cpu')
    p=points();prev=points();rest=points();out=points()
    edges=wp.array(np.array(adj,'i'),dtype=int,device='cpu')
    locked=wp.array(np.array(pins,'i'),dtype=int,device='cpu')
    for _ in range(180):
        wp.launch(step,len(coords),inputs=[p,prev,rest,edges,locked,out],device='cpu')
        p,prev,out=out,p,prev
    final=p.numpy();initial=rest.numpy()
    i,k=np.where(np.array(adj)>=0);j=np.array(adj)[i,k]
    length=lambda pts:np.linalg.norm(pts[i]-pts[j],axis=1)
    strain=100*np.abs(length(final)/length(initial)-1)
    if not np.isfinite(strain).all():raise ValueError('Simulation unstable')
    result=[]
    for name,a,b in groups:
        result.append(dict(name=name,nodes=b-a,stretch=round(float(np.percentile(strain[(i>=a)&(i<b)],95)),3),shift=round(float(np.linalg.norm(final[a:b]-initial[a:b],axis=1).max()),2)))
    return result

def compare(parts,raw):
    """Wrap a sleeveless front over a cylindrical form, pin its upper rim and relax."""
    import base64,io
    from vision6 import masks
    ref=next(masks(raw),None)
    if ref is None:return None
    observed=ref[0]
    front=parts[0]
    if front['id']!='Front' or any(p['id']=='Sleeve' for p in parts):return None
    v=np.array(front['vertices'])
    if front['quantity']==2:v=np.vstack([v, v[::-1]*[-1,1]])
    v-=v.min(0)
    h=v[:,1].max();w=v[:,0].max();radius=w/2.2
    gap=h/90
    im=Image.new('1',(int(w/gap)+2,92))
    ImageDraw.Draw(im).polygon(list(map(tuple,np.rint(v/gap).astype(int))),1)
    cells=np.argwhere(np.asarray(im))
    ids={tuple(pt):i for i,pt in enumerate(cells)}
    rest=[];wrapped=[];adj=[];pins=[];faces=[]
    for y,x in cells:
        u=x*gap-w/2
        rest.append([u,y*gap,0])
        wrapped.append([radius*np.sin(u/radius),y*gap,radius*np.cos(u/radius)])
        pins.append(int((y-1,x) not in ids))
        adj.append([ids.get((y+i,x+j),-1) for i in [-1,0,1] for j in [-1,0,1] if i or j])
        if (y+1,x+1) in ids and (y+1,x) in ids and (y,x+1) in ids:
            faces.append([ids[(y,x)],ids[(y+1,x)],ids[(y+1,x+1)],ids[(y,x+1)]])
    def vec(pts):return wp.array(np.array(pts,'f'),dtype=wp.vec3,device='cpu')
    p=vec(wrapped);prev=vec(wrapped);out=vec(wrapped);fixed=vec(wrapped)
    edges=wp.array(np.array(adj,'i'),dtype=int,device='cpu')
    locked=wp.array(np.array(pins,'i'),dtype=int,device='cpu')
    for _ in range(180):
        wp.launch(step,len(cells),inputs=[p,prev,fixed,edges,locked,out],device='cpu')
        p,prev,out=out,p,prev
    points=p.numpy()[:,:2].copy()
    points[:,0]-=points[:,0].mean()
    points*=200/np.ptp(points[:,1])
    points[:,0]+=150-(points[:,0].max()+points[:,0].min())/2
    points[:,1]-=points[:,1].min()
    refimg=Image.fromarray(observed).resize((max(1,round(200*observed.shape[1]/observed.shape[0])),200))
    target=Image.new('1',(300,200));target.paste(refimg,((300-refimg.width)//2,0))
    draft=Image.new('1',target.size);pen=ImageDraw.Draw(draft)
    for poly in points[np.array(faces)].reshape(-1,8).tolist():pen.polygon(poly,1)
    a,b=np.asarray(target),np.asarray(draft)
    rgb=np.full((200,300,3),[247,249,250],dtype='uint8')
    rgb[a]=[216,116,61];rgb[b]=[71,153,182];rgb[a&b]=[25,109,95]
    buf=io.BytesIO();Image.fromarray(rgb).save(buf,'PNG')
    return dict(iou=round(float((a&b).sum()/(a|b).sum())*100,1),img=base64.b64encode(buf.getvalue()).decode())
