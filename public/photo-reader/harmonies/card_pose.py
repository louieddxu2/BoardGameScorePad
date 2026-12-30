"""pose.py: 1. every card, by its straight edges, starting from anything that looks like a spot or a cube; 2. its column: what lies on each place (cube / bare spot / nothing)."""
import numpy as np,cv2
from card_table import run,S
try: import kernels     # the browser's own loops, see kernels.js
except ImportError: kernels=None
OPT=dict(board=1,turn=2.,sparse=2,first=4,low=.4,few=12)
PITCH,DX,DY,CW,CH=.78,.33,.35,2.9,5.0
def hue(f): return cv2.cvtColor(f.astype('f4')/255,cv2.COLOR_BGR2HSV)
def amber(f): h=hue(f); return ((h[...,0]>8)&(h[...,0]<36)&(h[...,1]>.55)&(h[...,2]>.2)&(h[...,2]<.85)).astype('f4')
PALE=np.array([190,210,226.])     # colour of the board's bare cells in daylight; the photo is brought to it
def daylight(f,j,cells):
    """the brightest bare cells tell the colour of the light, if two of them agree"""
    g=(cells-j['lo'])*S; r=int(.2*S); m=sorted((np.median(f[int(y)-r:int(y)+r,int(x)-r:int(x)+r].reshape(-1,3),0) for x,y in g),key=lambda c:-c.min())[:2]
    return np.clip(f*np.clip(PALE/m[0],.6,1.7),0,255).astype('u1') if m[1].min()>90 and (abs(m[1]/m[0]-1)<.08).all() else f
KIND=[(.33,.35,2.9,5.0),(.25,.27,2.68,4.65)]     # card in a sleeve, bare card: corner to spot, width, height
def poses(k,seed=.55):
    b,a,L,f,u=run(k); H,W=L.shape; j=k.j; f=daylight(f,j,k.cells); lab=cv2.cvtColor(cv2.GaussianBlur(f,(0,0),.8).astype('f4')/255,cv2.COLOR_BGR2LAB); gx,gy=cv2.Sobel(lab,-1,1,0,ksize=3)/8,cv2.Sobel(lab,-1,0,1,ksize=3)/8; am=amber(f); am=cv2.boxFilter(am,-1,(round(.3*S),)*2)*(cv2.boxFilter(am,-1,(round(1.2*S),)*2)<.9)     # a cube is small and has its card around it: a whole table of that colour is none
    j=k.j; M=np.array(j['M'])@np.diag([u/S,u/S,1.]); wh=k.ph.shape[1::-1]
    ins=cv2.erode(cv2.warpPerspective(np.ones(wh[::-1],'u1'),M,(W,H),flags=cv2.INTER_NEAREST|cv2.WARP_INVERSE_MAP),np.ones((7,7)))>0
    GG=np.concatenate([gx,gy],-1).reshape(-1,6).astype('f4'); fi=ins.ravel(); lim=np.array([W-1,H-1],'f4')
    def hit(P,n,blind=False):
        q=np.rint(P.astype('f4')); c=np.clip(q,0,lim); at=(c[...,1]*W+c[...,0]).astype('i4') if W*H<2**23 else c[...,1].astype('i4')*W+c[...,0].astype('i4'); ok=(q==c).all(-1); ok&=fi.take(at); g=GG.take(at,0); v=g[...,:3]*np.float32(n[0]); v+=g[...,3:]*np.float32(n[1]); h=np.minimum(np.sqrt(np.einsum('...i,...i',v,v))/3.,1); s=ok.mean(1); return np.where(s>.34,(h*ok).sum(1)/np.maximum(ok.sum(1),1)*(.85+.15*s),.8 if blind else 0)
    pk=lambda m,v,q:[(x,y) for y,x in zip(*np.nonzero((m==cv2.dilate(m,np.ones((q,q))))&(m>v)))]
    P=np.array(pk(b,seed,11)+pk(cv2.GaussianBlur(am,(0,0),.08*S)+1e-9*np.arange(am.size,dtype='f8').reshape(am.shape)%1e-4,.5,15),float); q=np.c_[P,np.ones(len(P))]@M.T; q=q[:,:2]/q[:,2:]; P=P[(q>0).all(1)&(q<wh).all(1)]
    if OPT['board']: P=P[np.linalg.norm(P[:,None]-(k.cells-j['lo'])*S,axis=2).min(1)>.6*S]     # what lies on the board belongs to no card
    E=np.maximum(cv2.dilate(b,np.ones((round(.16*S)|1,)*2)),cv2.dilate(am,np.ones((round(.3*S)|1,)*2)).clip(0,.8)); o=np.arange(-.15,.16,.075)*S; ox,oy=[z.ravel() for z in np.meshgrid(o,o)]; out=[]
    if kernels: GG,E8,E=np.ascontiguousarray(GG),np.ascontiguousarray(fi).astype('u1'),np.ascontiguousarray(E,'f4'); maps=(GG.ctypes.data,E8.ctypes.data,E.ctypes.data,W,H); got=np.zeros((300,10)); P=np.ascontiguousarray(P,'f8')
    def ev(q):     # is there a spot or a cube at q
        x,y=np.rint(q[:,0]).astype(int).clip(0,W-1),np.rint(q[:,1]).astype(int).clip(0,H-1); out=(q[:,0]<0)|(q[:,1]<0)|(q[:,0]>=W)|(q[:,1]>=H)|~ins[y,x]; return np.where(out,.5,E[y,x].clip(0,1))
    for kind,(DX,DY,CW,CH) in enumerate(KIND):
      for t in np.arange(-22,23,OPT['turn']):
        if kernels:
            n=kernels.seek(*maps,P.ctypes.data,len(P),got.ctypes.data,float(t),DX,DY,CW,CH,S,PITCH,OPT['first'],OPT['low'])
            out+=[(z[0],z[1],z[2],float(t),z[3],z[4],z[5],z[6],kind,z[7],z[8],z[9]) for z in got[:n].tolist()]; continue
        r=np.array([np.cos(np.deg2rad(t)),np.sin(np.deg2rad(t))]); dn=np.array([-r[1],r[0]]); C=(P[:,None,None]-np.arange(5)[None,:,None,None]*PITCH*S*dn+DX*S*r-DY*S*dn+ox[None,None,:,None]*r+oy[None,None,:,None]*dn).reshape(-1,2); C=np.rint(C).astype('i8')+9000; C=np.unique(C[:,0]*100000+C[:,1]); C=np.c_[C//100000,C%100000]-9000.
        q=C-DX*S*r+DY*S*dn; e0,e1=ev(q),ev(q+PITCH*S*dn); z=(e0>.45)&(e1>.45)&(e0+e1>1.); C,e=C[z],(e0+e1)[z]
        s=lambda A,B:np.arange(A,B,.1)[None,:,None]*S
        if OPT['first'] and len(C): z=hit(C[:,None]-s(.15,CW-.1)[:,::OPT['first']]*r,dn,True)>OPT['low']; C,e=C[z],e[z]      # a few points of the upper edge first
        top=hit(C[:,None]-s(.15,CW-.1)*r,dn,True); z=top>.6; C,top,e=C[z],top[z],e[z]; r1=hit(C[:,None]+s(.15,1.6)*dn,r,True); z=r1>.7; C,top,r1,e=C[z],top[z],r1[z],e[z]
        if not len(C): continue
        r2=hit(C[:,None]+s(1.6,CH-.1)*dn,r); over=hit(C[:,None]+s(.12,.35)*r,dn); high=hit(C[:,None]-s(.12,.35)*dn,r); l1=hit(C[:,None]-CW*S*r+s(.15,1.6)*dn,r,True); v=top+r1+.4*r2+.3*l1-.1*over-.1*high-.002*abs(t)+.4*e
        out+=[(float(v[i]),*C[i],float(t),float(top[i]),float(r1[i]),float(r2[i]),float(l1[i]),kind,float(over[i]),float(high[i]),float(e[i])) for i in np.argsort(-v)[:300]]
    out.sort(reverse=True); K=[]
    A=np.array([z[1:3] for z in out],float).reshape(-1,2); free=np.ones(len(A),bool)
    for i,z in enumerate(out):      # the best at every place
        if free[i]: K.append(z); free&=np.hypot(*(A-A[i]).T)>.35*S
    def full(C,t,kind):     # all edges of the outlines with corners C, together with the column
        DX,DY,CW,CH=KIND[kind]; r=np.array([np.cos(np.deg2rad(t)),np.sin(np.deg2rad(t))]); dn=np.array([-r[1],r[0]]); s=lambda A,B:np.arange(A,B,.1)[None,:,None]*S; q=C-DX*S*r+DY*S*dn; return hit(C[:,None]-s(.15,CW-.1)*r,dn,True)+hit(C[:,None]+s(.15,1.6)*dn,r,True)+.4*hit(C[:,None]+s(1.6,CH-.1)*dn,r)+.3*hit(C[:,None]-CW*S*r+s(.15,1.6)*dn,r,True)+.4*(ev(q)+ev(q+PITCH*S*dn))-.1*hit(C[:,None]+s(.12,.35)*r,dn)-.1*hit(C[:,None]-s(.12,.35)*dn,r)
    G=np.array([(x,y) for x in range(-3,4) for y in range(-3,4)],float); R=[]
    for z in K[:70]:
        if z[0]<2.5: break
        if kernels: kernels.settle(*maps,got.ctypes.data,*map(float,z[1:4]),*KIND[z[8]],S,PITCH); v,x,y,t=got.ravel()[:4].tolist(); R.append((v,x,y,t,*z[4:])); continue
        v,c,t=max(((float(w.max()),tuple(np.array(z[1:3])+G[w.argmax()]),t) for t in z[3]+np.arange(-2,2.1,.5) for w in [full(np.array(z[1:3])+G,t,z[8])]),key=lambda a:a[0]); R.append((v,*c,float(t),*z[4:]))
    R.sort(reverse=True); return R,u,f,b,am,ins
def column(c,t,b,am,kind=0):
    """what lies on the places 0.. of the column of a card with this corner"""
    DX,DY=KIND[kind][:2]; r=np.array([np.cos(np.deg2rad(t)),np.sin(np.deg2rad(t))]); dn=np.array([-r[1],r[0]]); H,W=b.shape; R=[]
    def best(m,p,d): x,y=np.rint(p).astype(int); d=round(d*S); w=m[max(y-d,0):max(y+d+1,0),max(x-d,0):max(x+d+1,0)]; return float(w.max()) if w.size else -1.
    for i in range(5): p=np.array(c)-DX*S*r+DY*S*dn+i*PITCH*S*dn; R.append((round(best(b,p,.12),2),round(best(am,p,.22),2)))
    return R
def spot(c,t,i,b,kind=0):
    """where place i really is: the best fit of the spot's shape near its expected place"""
    DX,DY=KIND[kind][:2]; r=np.array([np.cos(np.deg2rad(t)),np.sin(np.deg2rad(t))]); dn=np.array([-r[1],r[0]]); p=np.array(c)-DX*S*r+DY*S*dn+i*PITCH*S*dn; x,y=np.rint(p).astype(int); d=round(.12*S); w=b[max(y-d,0):y+d+1,max(x-d,0):x+d+1]; 
    if not w.size: return p
    a=np.unravel_index(w.argmax(),w.shape); return np.array([max(x-d,0)+a[1],max(y-d,0)+a[0]],float)

