import warp as wp
import numpy as np
from scipy.interpolate import LinearNDInterpolator

@wp.kernel
def fall(p:wp.array(dtype=wp.vec3),prev:wp.array(dtype=wp.vec3),pin:wp.array(dtype=int)):
    i=wp.tid()
    if pin[i]==0:
        v=p[i]
        p[i]=v+.925*(v-prev[i])+wp.vec3(.019,.18,-.048)
        prev[i]=v

@wp.kernel
def touch(p:wp.array(dtype=wp.vec3),height:wp.array2d(dtype=float)):
    i=wp.tid()
    v=p[i]
    x=wp.clamp(int(wp.abs(v[0])),0,179)
    y=wp.clamp(int(v[1])+80,0,449)
    p[i]=wp.vec3(v[0],v[1],wp.max(v[2],height[y,x]+7.))

def tails(p,chart,part,project):
    pts=p[chart.ravel()]
    x,y=np.meshgrid(np.arange(180),np.arange(-80,370))
    h=LinearNDInterpolator(pts[:,:2],pts[:,2],fill_value=0)(x,y)
    from scipy.ndimage import maximum_filter
    h=maximum_filter(h,11)
    W,L=np.max(part['vertices'],0)
    initial=[];links=[];faces=[];rest=[]
    for j in range(29):
        t=j/28
        for i in range(13):
            u=i/12
            w=(48+(W-48)*t)
            rest.append([w*u,L*t])
            initial.append([3+w*u,pts[0,1]+12+L*t,pts[0,2]+28+90*t+6*np.sin(u*11)])
            k=j*13+i
            for a,b,s in [(0,1,.95),(1,0,.95),(1,1,.53),(0,2,.21),(2,0,.21),(1,-1,.53)]:
                if j>=a and 0<=i-b<13:
                    idx=k-a*13-b
                    links.append([k,idx,np.linalg.norm(np.subtract(rest[k],rest[idx])),s])
            if j*i:faces.extend([[k-14,k-13,k],[k-14,k,k-1]])
    def arr(a,t):return wp.array(np.array(a),dtype=t,device='cpu')
    q=arr(initial,wp.vec3);prev=arr(initial,wp.vec3);pin=arr([int(i<13) for i in range(len(initial))],wp.int32)
    e=np.array(links);index=arr(e[:,:2].astype('i'),wp.vec2i);par=arr(e[:,2:],wp.vec2);depth=arr(h,wp.float32)
    for i in range(125):
        wp.launch(fall,len(initial),inputs=[q,prev,pin],device='cpu')
        for _ in range(5):
            wp.launch(project,1,inputs=[q,index,par,pin],device='cpu')
            wp.launch(touch,len(initial),inputs=[q,depth],device='cpu')
    return dict(vertices=q.numpy().round(2).tolist(),faces=faces)
