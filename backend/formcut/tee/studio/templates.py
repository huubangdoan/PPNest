import numpy as np
import pygarment as pyg

def panel(name,pts,qty=1):
    p=pyg.Panel(name)
    p.edges=pyg.EdgeSeqFactory.from_verts(*(np.asarray(pts)/10).tolist(),loop=True)
    v=np.array(p.assembly().pattern['panels'][name]['vertices'])*10
    return dict(id=name,quantity=qty,vertices=(v-v.min(0)).round(3).tolist())

def rect(name,w,h,q=1):
    return panel(name,[[0,0],[w,0],[w,h],[0,h]],q)

def bend(a,b,c):
    u=np.linspace(0,1,17)[:,None]
    return ((1-u)**2*a+2*u*(1-u)*b+u*u*c).tolist()

def lower(kind,d):
    h,waist,hip,rise,opening,band=d
    if not (hip>=waist and hip<waist*2 and 15<=band<=90 and band+50<rise<h-50):
        raise ValueError('Check hip ≥ waist, band height (15–90 mm) and rise or hip depth inside the garment length.')
    h-=band
    rise-=band
    if kind=='skirt':
        if opening<hip*.85:raise ValueError('Use a hem circumference of at least 85% of hip.')
        edge=bend([waist/4,0],[hip/4,rise*.48],[hip/4,rise])+[[opening/4,h]]
        pts=edge+[[-x,y] for x,y in edge[::-1]]
        parts=[panel('Front',pts),panel('Back',pts)]
    else:
        if not hip*.18<opening<hip*.78:raise ValueError('Check circumference of one leg opening.')
        parts=[]
        for back in (False,True):
            k=.26 if back else .24
            w=hip*k
            ext=hip*(.095 if back else .055)
            center=(w+ext)/2
            half=opening*k
            pts=bend([w-waist*k,0],[0,rise*.28],[0,rise*.72])
            pts+=[[0,rise],[center-half,h],[center+half,h]]
            pts+=bend([w+ext,rise],[w,rise],[w,rise*.56])+[[w,0]]
            parts.append(panel('Back leg' if back else 'Front leg',pts,2))
    return parts+[rect('Waistband',waist,band*2)]

def blouse(d,tee):
    h,bust,s,neck,cuff,depth=d
    if not .4*h<s<1.45*h or not 20<depth<110 or depth>s*.35 or not 110<cuff<bust*.45:
        raise ValueError('Check blouse sleeve length, wrist circumference and cuff depth (21–109 mm).')
    mock=tee({'dims':[h,bust/2,h*.45,neck]})
    front,back,sleeve=[np.array(p['vertices']) for p in mock]
    center=front[:,0].max()/2
    # Explicitly split the U-shaped neckline at its midpoint.
    right=front[:27].tolist()+[[center,h]]+front[78:].tolist()
    cap=sleeve[:51].copy()
    if s-depth<=cap[-1,1]:raise ValueError('Increase sleeve length.')
    mid=cap[0,0]
    cap[:,0]-=mid
    long=np.vstack((cap,[cuff/2,s-depth],[-cuff/2,s-depth],cap[:0:-1]*[-1,1]))
    return [panel('Front',right,2),mock[1],panel('Sleeve',long,2),rect('Cuff',cuff,depth*2,2),rect('Placket',h-front[78,1],60,2)]
