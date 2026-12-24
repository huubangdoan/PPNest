"""Formcut V7. Positions and rest distances in mm, y measured downward."""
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

def solve(x,links,pins,steps=190):
    arr=lambda a,t:wp.array(np.asarray(a),dtype=t,device='cpu')
    p=arr(x,wp.vec3);last=arr(x,wp.vec3);table=arr(rings,wp.vec3)
    e=np.array(links)
    edges=arr(e[:,:2].astype('i'),wp.vec2i);params=arr(e[:,2:].astype('f'),wp.vec2)
    fixed=arr(pins,wp.int32)
    for t in range(steps):
        wp.launch(move,len(x),inputs=[p,last,fixed],device='cpu')
        for k in range(9):
            wp.launch(project,1,inputs=[p,edges,params,fixed],device='cpu')
            wp.launch(contact,len(x),inputs=[p,last,table],device='cpu')
    for _ in range(9):wp.launch(contact,len(x),inputs=[p,last,table],device='cpu')
    return p.numpy().copy()

def drape(parts):
    items={p['id']:p for p in parts}
    if 'Sleeve' in items or 'Front' not in items or 'Back' not in items or 'Placket' not in items:
        raise ValueError('Choose a sleeveless blouse with a button placket for this sewing experiment.')
    raw=np.array(items['Front']['vertices'])
    H=raw[-1,1];B=raw[39,0]*4;N=raw[22,0]*2
    if not (480<=H<=690 and 935<=B<=1150 and 135<=N<=190):raise ValueError('For this form use length 480–690, bust 935–1150 and neck width 135–190 mm.')
    points=[];counts=[];links=[];fixed=[];faces=[];lines=[];keys={};charts={}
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
                for tri in [[a,b,c],[a,c,d]]:
                    faces.append(tri[::-1] if flip else tri)
    cols=23;neck=8;under=17;rows=52
    for side in [1,-1]:
        for front in [1,-1]:
            v=raw.copy() if front==1 else np.array(items['Back']['vertices'])[:88].copy()
            v[:,0]-=v[0,0]
            def resample(path,n):
                dist=np.r_[0,np.cumsum(np.linalg.norm(np.diff(path,axis=0),axis=1))]
                return np.stack([np.interp(np.linspace(0,dist[-1],n),dist,path[:,k]) for k in (0,1)],1)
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
                # Weld the bottom of the collar to the neckline.
                band=np.zeros((5,neck+1),int);bu=np.zeros((*band.shape,2))
                band[0]=ids[0,:neck+1]
                dist=np.r_[0,np.cumsum(np.linalg.norm(np.diff(top[:neck+1],axis=0),axis=1))]
                for j,i in np.ndindex(band.shape):
                    bu[j,i]=[dist[i],j*9.5]
                    if j:
                        ang=i/neck*np.pi/2
                        band[j,i]=vertex(('band',side if i else 0,front if i<neck else 0,j,i),np.array([side*(N*.5-j)*np.sin(ang),top[i,1]-13-j*9.5,front*79*np.cos(ang)]))
                grid(band,bu,side*front>0,True)
                lines.extend([band[0],band[-1]])
    x=np.array(points)/np.array(counts)[:,None]
    rng=np.random.default_rng(7);rng.shuffle(links)
    p=solve(x,links,fixed)
    if not np.isfinite(p).all():raise ValueError('Simulation diverged')
    idx=np.array(links);main=idx[idx[:,3]>.9]
    lengths=np.linalg.norm(p[main[:,0].astype(int)]-p[main[:,1].astype(int)],axis=1)
    strain=np.abs(lengths/main[:,2]-1)
    r=rings[np.clip((p[:,1]+115).astype(int),0,835)]
    inside=(p[:,0]/r[:,0])**2+((p[:,2]-r[:,2])/r[:,1])**2<1
    center=charts[1,1][:,0]
    from sew.tail import tails
    tie=tails(p,charts[1,1],items["Bow tail"],project) if "Bow tail" in items else None
    return dict(tie=tie,vertices=p.round(3).tolist(),faces=np.array(faces).tolist(),seams=[s.tolist() for s in lines],center=center.tolist(),body=rings[::5].tolist(),bow='Bow tail' in items,stats=dict(nodes=len(p),inside=int(inside.sum()),strain=round(float(np.percentile(strain,95)*100),2)),sides=[charts[a,1][under:,-1].tolist() for a in [1,-1]])
if __name__=='__main__':
    import json,time
    start=time.time();data=drape(json.load(open('../pink-draft.json')))
    p=np.array(data['vertices']);print(data['stats'],p.min(0),p.max(0),time.time()-start);print(p[data['center']][::5])
    json.dump(data,open('pink.json','w'))
