"""Formcut V9. Positions and rest distances in mm, y measured downward."""
import numpy as np
from scipy.interpolate import PchipInterpolator
import warp as wp
wp.init()

# Cross-section specification of a headless dress form: y, half-width, depth radius, z offset.
profile=np.array([[-115,47,49,0],[-36,47,49,0],[-5,51,52,0],[7,80,67,0],[25,126,78,-3],[52,172,89,-4],[80,183,96,-4],[116,174,105,-3],[150,162,115,1],[208,156,131,10],[238,152,124,7],[294,137,103,-2],[351,126,95,-5],[400,130,97,-6],[475,149,111,-10],[554,174,123,-11],[610,175,123,-12],[720,154,112,-12]],float)
rings=PchipInterpolator(profile[:,0],profile[:,1:])(np.arange(-115,721)).astype('f')
@wp.kernel
def move(p:wp.array(dtype=wp.vec3),last:wp.array(dtype=wp.vec3),pinned:wp.array(dtype=int)):
    i=wp.tid()
    if pinned[i]==0:
        x=p[i]
        p[i]=x+0.94*(x-last[i])+wp.vec3(0.,0.108,0.)
        last[i]=x

# Sequential Gauss-Seidel distance constraints on CPU, including shear and bending links.
@wp.kernel
def project(p:wp.array(dtype=wp.vec3),edges:wp.array(dtype=wp.vec2i),params:wp.array(dtype=wp.vec2),pinned:wp.array(dtype=int)):
    for k in range(edges.shape[0]):
        i=edges[k][0]
        j=edges[k][1]
        d=p[j]-p[i]
        w=float(1-pinned[i])
        v=float(1-pinned[j])
        correction=d*(params[k][1]*(1.-params[k][0]/wp.max(wp.length(d),0.001))/wp.max(1.,v+w))
        p[i]=p[i]+correction*w
        p[j]=p[j]-correction*v

@wp.kernel
def contact(p:wp.array(dtype=wp.vec3),last:wp.array(dtype=wp.vec3),table:wp.array(dtype=wp.vec3)):
    i=wp.tid()
    q=p[i]
    j=wp.clamp(int(q[1]+115.),0,835)
    r=table[j]
    u=q[0]/(r[0]+4.)
    v=(q[2]-r[2])/(r[1]+4.)
    f=wp.sqrt(u*u+v*v)
    if f<1.0:
        dr=(table[wp.min(j+1,835)]-table[wp.max(j-1,0)])*.5
        gx=u/(r[0]+4.)
        gz=v/(r[1]+4.)
        gy=-gx*u*dr[0]-gz*(v*dr[1]+dr[2])
        grad=wp.vec3(gx,gy,gz)
        fixed=q+grad*(f*(1.-f)/wp.max(wp.dot(grad,grad),1.e-9))
        last[i]=fixed-0.62*(q-last[i])
        p[i]=fixed

# Both arms use the same tapered capsule swept from shoulder to wrist.
axis=np.array([.235,np.sqrt(1-.235**2),0.])
origin=np.array([152.,94.,0.])
@wp.kernel
def arms(p:wp.array(dtype=wp.vec3),prev:wp.array(dtype=wp.vec3),axis:wp.vec3,base:wp.vec3):
    i=wp.tid()
    a=p[i]
    q=wp.vec3(wp.abs(a[0]),a[1],a[2])-base
    t=wp.clamp(wp.dot(q,axis),0.,608.)
    delta=q-axis*t
    dist=wp.length(delta)
    radius=49.-t*0.038
    if dist<radius:
        v=base+axis*t+delta*(radius/wp.max(dist,.001))
        if a[0]<0.:
            v=wp.vec3(-v[0],v[1],v[2])
        prev[i]=v-0.55*(a-prev[i])
        p[i]=v

def solve(x,links,pins,form,shoulder,steps=145):
    arr=lambda a,t:wp.array(np.asarray(a),dtype=t,device='cpu')
    p=arr(x,wp.vec3);last=arr(x,wp.vec3);table=arr(form,wp.vec3)
    e=np.array(links)
    edges=arr(e[:,:2].astype('i'),wp.vec2i);params=arr(e[:,2:].astype('f'),wp.vec2)
    fixed=arr(pins,wp.int32)
    def collide():
        wp.launch(contact,len(x),inputs=[p,last,table],device='cpu')
        wp.launch(arms,len(x),inputs=[p,last,wp.vec3(*axis),wp.vec3(*shoulder)],device='cpu')
    for t in range(steps):
        wp.launch(move,len(x),inputs=[p,last,fixed],device='cpu')
        for k in range(9):
            wp.launch(project,1,inputs=[p,edges,params,fixed],device='cpu')
            collide()
    for _ in range(12):collide()
    return p.numpy().copy()

def drape(parts, topology=False):
    items={p['id']:p for p in parts}
    tee=len(items['Front']['vertices'])==103
    def resample(path,n):
        path=np.asarray(path)
        dist=np.r_[0,np.cumsum(np.linalg.norm(np.diff(path,axis=0),axis=1))]
        return np.stack([np.interp(np.linspace(0,dist[-1],n),dist,path[:,k]) for k in (0,1)],1)
    def bodice(name):
        v=np.array(items[name]['vertices'],float)
        if not np.isfinite(v).all():raise ValueError('Invalid panel coordinates')
        if tee:
            v[:,0]-=v[:,0].max()/2
            neckline=resample(np.vstack([v[78:],v[0]]),23)
            return np.vstack([neckline,resample(v[1:26],17),resample(v[25:27],33)[1:],resample([v[26],[0,v[26,1]]],17)[1:]])
        v=v[:88].copy()
        v[:,0]-=v[0,0]
        return v
    raw=bodice('Front')
    H=raw[-1,1];B=raw[39,0]*4;N=raw[22,0]*2
    if not (460<=H<=820 and 750<=B<=1450 and 95<=N<=280):raise ValueError('This form supports length 460–820, bust 750–1450 and neck 95–280 mm.')
    scale=.83 if tee else 1.
    form=rings.copy()
    form[:,[0,1]]*=scale
    shoulder=origin.copy();shoulder[0]*=scale
    rest=[];points=[];counts=[];links=[];fixed=[];faces=[];lines=[];keys={};charts={}
    def vertex(key,position):
        if key in keys:
            k=keys[key];points[k]+=position;counts[k]+=1
            return k
        keys[key]=len(points);points.append(np.array(position,float));counts.append(1);fixed.append(0)
        return len(points)-1
    def grid(ids,uv,flip=False,collar=False):
        for j,i in np.ndindex(ids.shape):
            for a,b,stiff in [(0,1,.94),(1,0,.94),(1,1,.47),(1,-1,.47),(0,2,.12),(2,0,.12)]:
                if j+a<ids.shape[0] and 0<=i+b<ids.shape[1]:
                    length=np.linalg.norm(uv[j,i]-uv[j+a,i+b])
                    links.append([ids[j,i],ids[j+a,i+b],length,stiff])
            if j and i:
                a,b,c,d=ids[j-1,i-1],ids[j-1,i],ids[j,i],ids[j,i-1]
                if topology:
                    block=uv[[j-1,j-1,j,j],[i-1,i,i,i-1]]
                    for order in [[0,1,2],[0,2,3]]:
                        rest.append(block[order[::-1] if flip else order])
                for tri in [[a,b,c],[a,c,d]]:
                    faces.append(tri[::-1] if flip else tri)
    cols=23;neck=8;under=17;rows=52
    for side in [1,-1]:
        for front in [1,-1]:
            v=raw.copy() if front==1 else bodice('Back')
            top=np.vstack((resample(v[:23],neck+1),resample(v[22:24],cols-neck+1)[1:]))
            border=np.vstack((resample(v[23:40],under+1),resample(v[39:72],rows-under+1)[1:]))
            hem=resample(v[71:88][::-1],cols+1)
            ids=np.zeros((rows+1,cols+1),int);uv=np.zeros((*ids.shape,2))
            for j,i in np.ndindex(ids.shape):
                u=i/cols
                if j<=under:
                    t=j/under
                    x=top[i,0]*(1-t)+v[39,0]*u*t+u*(border[j,0]-(1-t)*top[-1,0]-v[39,0]*t)
                    y=top[i,1]*(1-t)+v[39,1]*t+u*(border[j,1]-(1-t)*top[-1,1]-v[39,1]*t)
                else:
                    t=(j-under)/(rows-under)
                    x=border[j,0]*u+t*(hem[i,0]-u*hem[-1,0])
                    y=border[j,1]+(hem[i,1]-hem[-1,1])*t
                uv[j,i]=[x,y]
                # Start with the upper edges over the shoulders and torso around the form.
                alpha=min(1,j/under)
                tx=top[i,0] if i>=neck else N*.5*np.sin(i/neck*np.pi/2)
                tz=0 if i>=neck else 79*np.cos(i/neck*np.pi/2)
                X=(1-alpha)*tx+alpha*(border[j,0]*.74)*np.sin(u*np.pi/2)
                Z=(1-alpha)*tz+alpha*159*np.cos(u*np.pi/2)
                if j<under:Z+=45*np.sin(alpha*np.pi)*(1-.3*u)
                key=(side if i else 0,0 if (j==0 and i>=neck) or (i==cols and j>=under) else front,j,i)
                ids[j,i]=vertex(key,np.array([side*X,y-13,front*Z]))
            charts[side,front]=ids
            grid(ids,uv,side*front<0)
            lines.extend([ids[:under+1,-1],ids[-1],ids[0,neck:]])
            if front==1:lines.append(ids[under:,-1])
            if 'Stand' in items:
                w,h=np.ptp(items['Stand']['vertices'],axis=0)
                depth=h/4
                # Weld the bottom of the collar to the neckline.
                band=np.zeros((5,neck+1),int);bu=np.zeros((*band.shape,2))
                band[0]=ids[0,:neck+1]
                dist=np.r_[0,np.cumsum(np.linalg.norm(np.diff(top[:neck+1],axis=0),axis=1))]
                for j,i in np.ndindex(band.shape):
                    bu[j,i]=[dist[i],j*depth]
                    if j:
                        ang=i/neck*np.pi/2
                        band[j,i]=vertex(('band',side if i else 0,front if i<neck else 0,j,i),np.array([side*(N*.5-j)*np.sin(ang),top[i,1]-13-j*depth,front*79*np.cos(ang)]))
                grid(band,bu,side*front>0,True)
                lines.extend([band[0],band[-1]])
    sleeveStart=len(points)
    if 'Sleeve' in items:
        panel=np.array(items['Sleeve']['vertices'],float)
        panel[:,0]-=panel[0,0]
        peak=50 if tee else 48
        cap=resample(panel[:peak+1],under+1)
        edge=panel[peak:len(panel)//2+1]
        hemY=edge[-1,1]
        if not(120<=hemY<=1050):raise ValueError('Sleeve length outside form range')
        n=max(10,round(hemY/14))
        path=resample(edge,n+1)
        # Each half-cap shares its nodes with the corresponding front/back armhole.
        # Map rows from the curved cap to an evenly spaced opening on the flat piece.
        for side in [1,-1]:
            for front in [1,-1]:
                ids=np.empty((n+1,under+1),int);ids[0]=charts[side,front][:under+1,-1]
                uv=np.empty((*ids.shape,2))
                def wrap(a,t,r):
                    center=shoulder+t*axis
                    radial=np.array([axis[1]*np.cos(a),-axis[0]*np.cos(a),front*np.sin(a)])
                    return (center+radial*r)*[side,1,1]
                for j,i in np.ndindex(ids.shape):
                    u=i/under;a=u*np.pi;v=j/n
                    uv[j,i]=[cap[i,0]*(1-v)+u*(path[j,0]-path[0,0]*(1-v)),cap[i,1]*(1-v)+path[j,1]-path[0,1]*(1-v)]
                    if not j:continue
                    t=uv[j,i,1]-35+30*u
                    ring=wrap(a,t,max(path[j,0]/np.pi,51-.038*t))
                    root=ids[0,i]
                    initial=points[root]/counts[root]
                    ease=min(1.,j/6)
                    key=('arm',side,front if 0<i<under else 0,j,i)
                    ids[j,i]=vertex(key,ring*ease+(initial+axis*[side,1,1]*j*9)*(1-ease))
                grid(ids,uv,side*front>0)
                lines.extend([ids[-1],ids[:,-1]])
                end=ids[-1]
                t0=hemY-20
                for name,fold in [('Cuff',2),('Wrist frill',1)]:
                    if name not in items:continue
                    width,depth=np.ptp(items[name]['vertices'],axis=0);depth/=fold
                    m=max(3,round(depth/9));band=np.empty((m+1,under+1),int);band[0]=end
                    band_uv=np.empty((*band.shape,2))
                    for j,i in np.ndindex(band.shape):
                        u=i/under;t=t0+depth*j/m
                        band_uv[j,i]=[u*width/2,depth*j/m]
                        if j:
                            r=max(width/(2*np.pi),51-.038*t)
                            band[j,i]=vertex((name,side,front if 0<i<under else 0,j,i),wrap(np.pi*u,t,r))
                    grid(band,band_uv,side*front>0)
                    lines.append(band[-1]);end=band[-1];t0+=depth
    x=np.array(points)/np.array(counts)[:,None]
    rng=np.random.default_rng(7);rng.shuffle(links)
    if topology:
        # Rotate the initial sleeve rings into the avatar A-pose. Rest lengths stay fixed.
        sleeve=x[sleeveStart:]
        sign=np.sign(sleeve[:,0]);sleeve[:,0]*=sign
        sleeve[:]-=shoulder
        a=np.deg2rad(36)
        sleeve[:,:2]=sleeve[:,:2]@np.array([[np.cos(a),-np.sin(a)],[np.sin(a),np.cos(a)]])
        sleeve[:]+=np.array([165.,95.,-25.]);sleeve[:,0]*=sign
        x[:,1]=1415-x[:,1]
        return x,links,faces,rest,lines
    p=solve(x,links,fixed,form,shoulder)
    if not np.isfinite(p).all():raise ValueError('Simulation diverged')
    idx=np.array(links);main=idx[idx[:,3]>.9]
    lengths=np.linalg.norm(p[main[:,0].astype(int)]-p[main[:,1].astype(int)],axis=1)
    strain=np.abs(lengths/main[:,2]-1)
    r=form[np.clip((p[:,1]+115).astype(int),0,835)]
    inside=(p[:,0]/r[:,0])**2+((p[:,2]-r[:,2])/r[:,1])**2<1
    q=p.copy();q[:,0]=abs(q[:,0]);q-=shoulder
    t=np.clip(q@axis,0,608)
    inside|=np.linalg.norm(q-t[:,None]*axis,axis=1)<46-.038*t
    center=charts[1,1][:,0]
    from sew.tail import tails
    tie=tails(p,charts[1,1],items["Bow tail"],project) if "Bow tail" in items else None
    return dict(arm=[shoulder.tolist(),axis.tolist()],placket='Placket' in items,panels=list(items),tie=tie,vertices=p.round(3).tolist(),faces=np.array(faces).tolist(),seams=[s.tolist() for s in lines],center=center.tolist(),body=form[::5].tolist(),bow='Bow tail' in items,stats=dict(nodes=len(p),inside=int(inside.sum()),strain=round(float(np.percentile(strain,95)*100),2)),sides=[charts[a,1][under:,-1].tolist() for a in [1,-1]])

def simulate(parts):
    if any(p['id']=='Waistband' for p in parts):
        from .lower import lower
        return lower(parts)
    return drape(parts)
