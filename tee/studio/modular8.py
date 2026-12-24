"""Modular blouse draft. All distances are seam-line millimetres."""
import numpy as np
from templates import panel,rect,bend

def length(v):
    return float(np.linalg.norm(np.diff(v,axis=0),axis=1).sum())

def mirror(v):
    return np.asarray(v)[::-1]*[-1,1]

def draft_blouse(d,o):
    h,bust,s,neck,wrist,cuff=d
    if not (350<=h<=1100 and .65*h<bust<2.35*h and 90<=neck<.32*bust
            and 150<s<=1100 and 110<wrist<.45*bust and 18<=cuff<=100):
        raise ValueError('Check body length, bust, neck, sleeve and cuff dimensions for an adult blouse.')
    bishop=o['sleeve'] in ('bishop','puff')
    band=o['collar']=='stand'
    button=o['closure']=='buttons'
    gathered=o['cuff']=='buttoned'
    def ratio(k):
        v=float(o[k])
        if not 1<=v<=3:raise ValueError('Gather ratios must be 1–3.')
        return v
    # Joined side seams and shoulders are shared between bodices.
    a=bust/4
    waist=a*({'fitted':.83,'regular':1,'flared':1.05}[o['fit']])
    hem=a*(1.27 if o['fit']=='flared' else 1.02)
    arm=bend([a*.91,h*.083],[a*.82,h*.27],[a,h*.36])
    side=arm+bend(arm[-1],[waist,h*.52],[waist,h*.7])[1:]+bend([waist,h*.7],[waist,h*.83],[hem,h*.94])[1:]
    half=side+bend(side[-1],[hem*.76,h],[0,h])[1:]
    u=np.linspace(0,np.pi/2,23)
    def opening(drop):
        return np.c_[neck/2*np.sin(u),drop*np.cos(u)]
    front=opening(neck*(.29 if band else .53))
    back=opening(neck*.12)
    def body(name,curve,split):
        right=np.vstack((curve,half))
        outline=right if split else np.vstack((right,mirror(right)[1:-1]))
        return panel(name,outline,2 if split else 1)
    out=[body('Front',front,button),body('Back',back,False)]
    def add(name,w,height,q,target=None):
        part=rect(name,w,height,q)
        if target:part.update(gather_to_mm=round(target,2),ratio=round(w/target,3))
        out.append(part)
    # Solve the cap width against armhole arc length, including cap gathers.
    cap_h=.19*h
    end=s-(cuff if gathered else 0)
    if end<cap_h+50:raise ValueError('Sleeve must extend beyond cap and cuff.')
    cap_ratio=1.19 if bishop else 1
    t=np.linspace(0,1,49)
    def cap(x):return np.c_[x*t,cap_h*(1-np.cos(np.pi*t))/2]
    lo,hi=0,bust
    for _ in range(40):
        x=(lo+hi)/2
        if length(cap(x))<length(arm)*cap_ratio:lo=x
        else:hi=x
    wrist_width=(2.7*x if o['sleeve']=='flare' else wrist)*(ratio('fullness') if bishop else 1)
    edge=bend([x,cap_h],[max(x,wrist_width/2)*1.12 if bishop else x,end*.85],[wrist_width/2,end])
    right=np.vstack((cap(x),edge[1:]))
    sleeve=panel('Sleeve',np.vstack((right,mirror(right)[:-1])),2)
    sleeve.update(cap_mm=round(2*length(cap(x)),2),armhole_mm=round(2*length(arm),2),
                  opening_mm=round(wrist_width,2),gather_to_mm=wrist if gathered else None)
    if o["sleeve"]!="none":out.append(sleeve)
    if gathered and o["sleeve"]!="none":
        add('Cuff',wrist,cuff*2,2)
        if o['wristTrim']:add('Wrist frill',wrist*ratio('wristRatio'),70,2,wrist)
    if button:add('Placket',h-front[0,1],56,2)
    if band:
        n=2*(length(front)+length(back))
        add('Stand',n,38,2)
        if o['neckTrim']:add('Neck frill',n*ratio('neckRatio'),32,1,n)
    if o['bow']:
        w=.19*h
        out.append(panel('Bow tail',[[0,0],[48,0],[w, .34*h],[0,.34*h]],2))
        add('Bow knot',100,62,1)
        if o['bowTrim']:add('Bow frill',w*ratio('bowRatio'),35,2,w)
    return out
