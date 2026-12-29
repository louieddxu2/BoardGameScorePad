"""Reads a board of hexagonal tiles laid loosely side by side (Cascadia) from one photo.
The grid comes from straight edges only: no artwork, no game. Terrain and tokens are then judged by colour,
with a small table of how often each colour occurs on each terrain (no pictures)."""
import json
import cv2 as cv, numpy as np
F=.75                     # usual phone focal length over the long side
W=1280
def fit(im):
    f=W/max(im.shape[:2]); return cv.resize(im,None,fx=f,fy=f,interpolation=cv.INTER_AREA if f<1 else cv.INTER_CUBIC)
def segments(im):
    """Straight edges as x0 y0 x1 y1 from every colour channel."""
    g=cv.GaussianBlur(im,(0,0),1.2); lab=cv.cvtColor(g,cv.COLOR_BGR2LAB); out=[]
    for c in (lab[...,0],lab[...,1],lab[...,2]):
        s=cv.createLineSegmentDetector(cv.LSD_REFINE_STD).detect(c)[0]
        if s is not None: out.append(s.reshape(-1,4))
    s=np.vstack(out); return s[np.hypot(s[:,2]-s[:,0],s[:,3]-s[:,1])>14]
def rot(v):
    return cv.Rodrigues(np.array([v[0],v[1],0.]))[0]
def rectify(v,w,h,f=F):
    """Homography that turns the picture into one taken from straight above, up to scale."""
    k=f*max(w,h); K=np.array([[k,0,w/2],[0,k,h/2],[0,0,1.]]); return K@rot(v)@np.linalg.inv(K)
def proj(H,p):
    q=np.c_[p,np.ones(len(p))]@H.T; return q[:,:2]/q[:,2:]
def order(S,v,w,h):
    H=rectify(v,w,h); q=np.c_[S.reshape(-1,2),np.ones(2*len(S))]@H.T; z=q[:,2]
    if z.min()<.15: 
        ok=(z.reshape(-1,2)>.15).all(1)
    else: ok=slice(None)
    p=(q[:,:2]/z[:,None]).reshape(-1,2,2)[ok]; d=p[:,1]-p[:,0]; n=np.hypot(*d.T); n0=np.hypot(S[:,2]-S[:,0],S[:,3]-S[:,1]); wt=n0[ok]**1.5
    a=np.arctan2(d[:,1],d[:,0]); T=(n0**1.5).sum()
    H=np.bincount((np.degrees(a)%180/3).astype(int)%60,wt,60); H=(np.roll(H,1)+2*H+np.roll(H,-1))/2; M=H.reshape(3,20)      # three directions 60 degrees apart must all be there
    g=np.cbrt(M[0]*M[1]*M[2]); i=int(g.argmax()); return 3*(g[i]-np.median(g))/T, np.radians(3*i+1.5)

def tilt(S,w,h,top=10):
    """Turn of the camera that brings the edges into three directions 60 degrees apart; several candidates."""
    g=np.radians(np.arange(-60,61,5)); C=[(order(S,(a,b),w,h)[0],a,b) for a in g for b in g if np.hypot(a,b)<=np.radians(62)]
    C.sort(reverse=True); out=[]
    for s,a,b in C[:40]:
        st=np.radians(2.5); best=(s,a,b)
        while st>np.radians(.3):
            n=max(((order(S,(best[1]+i*st,best[2]+j*st),w,h)[0],best[1]+i*st,best[2]+j*st) for i in(-1,0,1) for j in(-1,0,1)))
            if n[0]<=best[0]+1e-6: st/=2
            else: best=n
        if all(np.hypot(best[1]-o[1],best[2]-o[2])>np.radians(4) for o in out): out.append(best)
        if len(out)>=top: break
    return out
N=24                      # cells of the folded unit
def templates():
    """Where the edges of each direction fall inside one unit of the pattern (u,v along the two lattice steps)."""
    u=(np.arange(N)+.5)/N; U,V=np.meshgrid(u,u,indexing='ij'); X=np.stack([U+V/2,V*np.sqrt(3)/2],-1)      # pitch 1, tiles at the corners
    T=[]
    for d in range(3):
        n=np.array([np.cos(np.pi/3*d),np.sin(np.pi/3*d)]); t=np.array([-n[1],n[0]]); best=np.zeros((N,N))
        for i in range(-2,3):
            for j in range(-2,3):
                r=X-(np.array([i+j/2,j*np.sqrt(3)/2])+n/2); a=np.abs(r@n); b=np.abs(r@t); best=np.maximum(best,np.exp(-(a/.045)**2/2)*(b<.29))
        T.append(best)
    return np.array(T)
TPL=templates(); TZ=TPL-TPL.mean((1,2),keepdims=True); TF=np.conj(np.fft.fft2(TZ)); TN=np.sqrt((TZ**2).sum())
def view(v,a0,w,h):
    H=rectify(v,w,h); c,s=np.cos(np.pi/2-a0),np.sin(np.pi/2-a0); return np.array([[c,-s,0],[s,c,0],[0,0,1.]])@H      # tile sides face 0, 60 and 120 degrees
def points(S,H,step=4):
    """Points along the edges as seen from above."""
    n=np.hypot(S[:,2]-S[:,0],S[:,3]-S[:,1]); k=np.maximum(2,(n/step).astype(int)); i=np.repeat(np.arange(len(S)),k)
    u=(np.arange(len(i))-np.repeat(np.cumsum(k)-k,k)+.5)/k[i]; p=S[i,:2]+(S[i,2:]-S[i,:2])*u[:,None]
    z=np.c_[S.reshape(-1,2),np.ones(2*len(S))]@H[2]; ok=(z.reshape(-1,2)>.2*abs(np.median(z))).all(1); E=proj(H,S.reshape(-1,2)).reshape(-1,2,2); d=E[:,1]-E[:,0]
    a=np.degrees(np.arctan2(d[:,1],d[:,0]))-90; m=(a+30)%60-30; g=(np.round((a-m)/60).astype(int))%3; ok&=np.abs(m)<8
    q=proj(H,p); j=ok[i]; return q[j],g[i][j],(n[i]/40).clip(0,1.5)[j]
def fold(q,g,wt,p):
    v=q[:,1]*2/np.sqrt(3)/p; u=q[:,0]/p-v/2; iu=(u%1*N).astype(int)%N; iv=(v%1*N).astype(int)%N
    return np.bincount(g*N*N+iu*N+iv,wt,3*N*N).reshape(3,N,N)
def lattice(q,g,wt,lo,hi):
    """Best size and position of the hexagon pattern under the edges."""
    out=[]
    for p in lo*1.012**np.arange(int(np.log(hi/lo)/np.log(1.012))+1):
        A=fold(q,g,wt,p); A=A-A.mean((1,2),keepdims=True); c=np.fft.ifft2(np.fft.fft2(A)*TF).real.sum(0); i=int(c.argmax()); out.append((c.flat[i]/TN/np.sqrt((A**2).sum()),p,i//N,i%N))
    s,p,i,j=max(out); u,v=(i)/N,(j)/N
    return s,p,np.array([u+v/2,v*np.sqrt(3)/2])*p,out
def start(im):
    h,w=im.shape[:2]; S=segments(im); best=None
    for s,a,b in tilt(S,w,h):
        s,a0=order(S,(a,b),w,h); H=view((a,b),a0,w,h); q,g,wt=points(S,H)
        r=proj(H,np.array([[w/2,h/2],[w/2+1,h/2],[w/2,h/2+1]])); sc=np.sqrt(abs(np.linalg.det(r[1:]-r[0])))      # size of a pixel in the middle
        L=lattice(q,g,wt,W*sc/26,W*sc/5)
        if best is None or L[0]*s**.5>best['score']: best=dict(score=L[0]*s**.5,fit=L[0],order=s,H=H,p=L[1],o=L[2],q=q,g=g,wt=wt,v=(a,b),S=S)
    return best
HEX=np.array([[np.cos(np.pi/6+np.pi/3*k),np.sin(np.pi/6+np.pi/3*k)] for k in range(6)])/np.sqrt(3)
def centre(i,j,p): return np.stack([(np.asarray(i)+np.asarray(j)/2)*p,np.asarray(j)*np.sqrt(3)/2*p],-1)
B=.01; M=.2; NB=int(round(2*M/B))+1; TB=8                      # bin of the sideways offset, how far to look, bins along a side
SH=np.arange(-14,15)*B; SX,SY=np.meshgrid(SH,SH,indexing='ij'); SX,SY=SX.ravel(),SY.ravel()
DIR=np.array([[np.cos(np.pi/3*k),np.sin(np.pi/3*k)] for k in range(6)]); TAN=np.stack([-DIR[:,1],DIR[:,0]],1)
KER=np.exp(-(np.arange(-3,4)/1.5)**2/2)
def sides(q,g,wt,c,p):
    """How much of each side is backed by a straight edge, for every sideways offset."""
    r=(q-c)/p; o=np.zeros((6,NB)); near=(np.abs(r)<.8).all(1); r=r[near]; gg=g[near]; w=wt[near]
    for k in range(6):
        m=gg==k%3; a=r[m]@DIR[k]-.5; b=r[m]@TAN[k]; j=(np.abs(a)<M-B)&(np.abs(b)<.27)
        h=np.zeros((NB,TB)); np.add.at(h,(np.round((a[j]+M)/B).astype(int),((b[j]+.27)/.54*TB).astype(int).clip(0,TB-1)),w[m][j])
        h=np.stack([np.convolve(x,KER,'same') for x in h.T],1); o[k]=np.minimum(1,h*p/PX/14).mean(1)
    return o
PX=1.
def place(q,g,wt,c,p,pull=1.5):
    """Best small shift of one tile and the support of its six sides there."""
    o=sides(q,g,wt,c,p); ix=np.round((SX[:,None]*DIR[:,0]+SY[:,None]*DIR[:,1]+M)/B).astype(int).clip(0,NB-1); e=o[np.arange(6),ix]
    v=e.sum(1)-pull*(SX**2+SY**2)/.14**2*.5; i=int(v.argmax()); return c+np.array([SX[i],SY[i]])*p,e[i]
STEP=[(1,0),(0,1),(-1,1),(-1,0),(0,-1),(1,-1)]          # neighbours in the order of the sides
def grow(b,w,h):
    """Follow the tiles outwards from the clearest one; every tile keeps its own small shift."""
    global PX
    q,g,wt,p,o=b['q'],b['g'],b['wt'],b['p'],b['o']; Hi=np.linalg.inv(b['H']); r=proj(b['H'],np.array([[w/2,h/2],[w/2+1,h/2],[w/2,h/2+1]])); PX=np.sqrt(abs(np.linalg.det(r[1:]-r[0])))
    inside=lambda c:(lambda z:bool((z>=-4).all() and (z<=[w+4,h+4]).all()))(proj(Hi,c+HEX*p*.97)) if ((np.c_[c+HEX*p,np.ones(6)]@Hi[2])>0).all() else False
    mid=np.array([w/2,h/2]); base=np.round((proj(b['H'],mid[None])[0]-o)/p*[1,2/np.sqrt(3)]); S0=[]
    lim=proj(b['H'],np.array([[0,h],[w,h],[w/2,h/3],[w/2,h/2]])); 
    for j in range(-14,15) if 'seed' not in b else ():
        for i in range(-14,15):
            v=base[1]+j; c=centre(base[0]-np.floor(v/2)+i,v,p)+o
            if inside(c):
                c2,e=place(q,g,wt,c,p); S0.append((np.sort(e)[1:].sum()*np.exp(-(np.hypot(*(proj(Hi,c[None])[0]-mid))/max(w,h)/.5)**2),tuple(c2),e))
    if 'seed' in b: k=b['seed']; c2,e=place(q,g,wt,centre(k[0],k[1],p),p); T={k:(c2,e)}
    elif not S0: return {}
    else: s,c,e=max(S0,key=lambda t:t[0]); T={(0,0):(np.array(c),e)}
    tried={}
    for it in range(12):
        C={}
        for (i,j) in T:
            for d in STEP:
                n=(i+d[0],j+d[1])
                if n not in T: C.setdefault(n,[]).append(T[(i,j)][0]+centre(d[0],d[1],p))
        new={}
        for n,L in C.items():
            c=np.mean(L,0)
            if not inside(c): tried[n]=(c,np.zeros(6),False); continue
            c2,e=place(q,g,wt,c,p); tried[n]=(c2,e,True)
            free=[k for k,d in enumerate(STEP) if (n[0]+d[0],n[1]+d[1]) not in T]      # sides not shared with a tile we already have
            f=np.sort(e[free])[::-1] if free else np.zeros(1)
            if e.sum()>2.6 and (not free or f[:3].mean()>.38): new[n]=(c2,e)
        if not new: break
        T.update(new)
    b['tried']={k:v for k,v in tried.items() if k not in T}
    return T
def better(b,T,w,h):
    """The same board with the view taken from its own tiles instead of from an assumed lens."""
    if len(T)<9: return b,T
    n=np.array(list(T)); c=np.array([t[0] for t in T.values()]); e=np.array([t[1].sum() for t in T.values()]); Hi=np.linalg.inv(b['H']); m=centre(n[:,0],n[:,1],1.)
    if np.linalg.svd(m-m.mean(0))[1][1]<1.7: return b,T
    A,ok=cv.findHomography(m,proj(Hi,c),cv.RANSAC,W*.012)
    if A is None or ok.sum()<.7*len(n): return b,T
    H=np.linalg.inv(A); z=(np.c_[proj(Hi,c),np.ones(len(c))]@H[2]).mean(); H=H/z; q,g,wt=points(b['S'],H); k=max(T,key=lambda t:T[t][1].sum())
    return dict(b,H=H,q=q,g=g,wt=wt,p=1.,o=np.zeros(2),seed=k),T

Q=96                      # pixels per tile in the flattened pictures
def patch(im,Hi,c,p,m=1.3):
    """One tile seen from above, in a square m tiles wide."""
    n=int(Q*m); s=p/Q; A=Hi@np.array([[s,0,c[0]-n/2*s],[0,s,c[1]-n/2*s],[0,0,1.]]); return cv.warpPerspective(im,A,(n,n),flags=cv.INTER_LINEAR|cv.WARP_INVERSE_MAP,borderMode=cv.BORDER_REPLICATE)
def find(im):
    h,w=im.shape[:2]; b=start(im); T=grow(b,w,h); b,T0=better(b,T,w,h)
    if 'seed' in b: T=grow(b,w,h)
    return b,T

# ---- what lies along the six sides of a tile: one terrain, or two with three sides each
NP=int(Q*1.3); yy,xx=np.mgrid[:NP,:NP]; R=np.stack([(xx-NP/2+.5)/Q,(yy-NP/2+.5)/Q],-1)
SEC=np.array([((R@DIR[k])>.31)&((R@DIR[k])<.455)&(np.abs(R@TAN[k])<.2) for k in range(6)]); RING=SEC.any(0); WHO=np.array([m[RING] for m in SEC]).astype(np.float32); WHO/=WHO.sum(1,keepdims=True)
OUT=np.array([((R@DIR[k])>.56)&((R@DIR[k])<.63)&(np.abs(R@TAN[k])<.2) for k in range(6)])      # just beyond each side
HYP=np.array([((t,)*6) for t in range(5)]+[tuple(a if (s-k)%6<3 else b for s in range(6)) for a in range(5) for b in range(a+1,5) for k in range(6)])      # mountain, forest, prairie, wetland, river
def lab(p,s=0): return cv.cvtColor((cv.GaussianBlur(p,(0,0),s) if s else p).astype(np.float32)/255,cv.COLOR_BGR2LAB)
def colour(l,g=(1.,0,0)):
    return ((l[...,0]*g[0]*.08).astype(int).clip(0,7)*20+((l[...,1]+g[1]+70)/7).astype(int).clip(0,19))*20+((l[...,2]+g[2]+70)/8).astype(int).clip(0,19)
MODEL=None
def load(raw):
    global MODEL; MODEL=np.frombuffer(raw.to_bytes() if hasattr(raw,'to_bytes') else bytes(raw),np.uint8).reshape(5,3200).astype(np.float32)/32-4
def decide(v):
    """v: cells x sides x terrains -> best arrangement, how well it fits, how far ahead of the next."""
    s=v[:,np.arange(6)[None],HYP].sum(2)-np.r_[np.zeros(5),np.full(60,.5)]; o=np.sort(s,1)[:,::-1]; return HYP[s.argmax(1)],o[:,0]/6,o[:,0]-o[:,1]
def terrain(L,g): return np.einsum('sp,tnp->nst',WHO,MODEL[:,colour(L,g)])
def light(L):
    """Brightness and tint of this photo: those under which its tiles look most like terrain."""
    L=L[:,::3]; W=WHO[:,::3]/WHO[:,::3].sum(1)[:,None]; f=lambda g: decide(np.einsum('sp,tnp->nst',W,MODEL[:,colour(L,g)]))[1].mean()
    return max((f((g,a,b)),(g,a,b)) for g in(.8,1.,1.25) for a in(-6,0,6) for b in(-10,0,10))[1]
def key(l): k=((l+[0,75,75])/[4.6,5,5]).astype(int).clip(0,[21,29,29]); return (k[...,0]*30+k[...,1])*30+k[...,2]
def common(k,least):
    """Which colours occur often enough among these."""
    h=np.bincount(k.ravel(),minlength=19800).reshape(22,30,30)/max(1,k.size); h=cv.GaussianBlur(h,(3,3),0); return (h+np.roll(h,1,0)*.5+np.roll(h,-1,0)*.5>least).ravel()
def tableness(L,free):
    """Share of each cell that has the colours of the places which clearly hold nothing."""
    f=np.flatnonzero(free)
    if not len(f): return np.zeros(len(L))
    m=np.median(L,1); d=np.linalg.norm(m[f][:,None]-m[f][None],axis=2); f=f[d[(d<12).sum(1).argmax()]<15]
    k=key(L); return common(k[f],.004)[k].mean(1)

# ---- tokens: an even disc of a known size that differs from what surrounds it
RAD=(.265,.285,.305); NS=12; PRO=np.array([[30,7,3],[66,3,35],[63,33,48],[56,58,10],[71,-2,-25]],float)      # bear, elk, fox, salmon, hawk
def ker(r0,r1,sec=None,Q=Q):
    n=int(r1*Q)+2; y,x=np.mgrid[-n:n+1,-n:n+1]; d=np.hypot(x,y)/Q; m=(d>=r0)&(d<=r1)
    if sec is not None: m&=((np.degrees(np.arctan2(y,x))%360)//(360/NS)==sec)
    return m.astype(np.float32)/max(1,m.sum())
KR,KH=[[(ker(.58*r,.93*r,None,q),[ker(r+.015,r+.06,s,q) for s in range(NS)]) for r in RAD] for q in (Q,Q/2)]      # full and half size
def disc(p,reach=.3,taken=()):
    """The best disc whose middle is within reach of the middle of the tile and not on a token already found."""
    n=p.shape[0]//2; r=int(reach*Q/2)*2; GX,GY=np.meshgrid(n+np.arange(-r,r+1,2),n+np.arange(-r,r+1,2)); m=np.hypot(GX-n,GY-n)<reach*Q
    for t in taken: m&=np.hypot(GX-n-t[0]*Q,GY-n-t[1]*Q)>.5*Q
    if not m.any(): return None
    GX,GY=GX[m],GY[m]; l=lab(p,.8); f=lambda im,k: cv.filter2D(im,-1,k,borderType=cv.BORDER_REPLICATE)[GY,GX]; best=None; sq=(l**2).sum(-1)
    for r,(k,S) in zip(RAD,KR):
        m=f(l,k); v=np.maximum(f(sq,k)-(m**2).sum(-1),0)**.5; o=np.sort(np.stack([np.linalg.norm(f(l,s)-m,axis=1) for s in S]),0)
        s=np.minimum(o[2],25)*.6+np.minimum(o[NS//2],40)*.4-1.3*v; i=int(s.argmax())
        if best is None or s[i]>best[0]: best=(float(s[i]),((GX[i]-n)/Q,(GY[i]-n)/Q),r,m[i])
    return best
def alike(p,cols,reach=.3,taken=()):
    """The disc with the largest share of a colour that tokens of this photo are known to have, and little of it around.
    A share does not mind a line, a glare or a hand over part of the token."""
    l=cv.resize(lab(p,.8),None,fx=.5,fy=.5,interpolation=cv.INTER_AREA); q=Q/2; n=l.shape[0]//2; r=int(reach*q); GX,GY=np.meshgrid(n+np.arange(-r,r+1),n+np.arange(-r,r+1)); m=np.hypot(GX-n,GY-n)<reach*q
    for t in taken: m&=np.hypot(GX-n-t[0]*q,GY-n-t[1]*q)>.5*q
    if not m.any(): return None
    GX,GY=GX[m],GY[m]; best=None
    for c in cols:
        d=np.linalg.norm((l-c)*[.5,1,1],axis=-1)
        for tol in (8,14):      # the narrow one tells a blue token from a blue river
            M=(d<tol).astype(np.float32); f=lambda k: cv.filter2D(M,-1,k,borderType=cv.BORDER_REPLICATE)[GY,GX]
            for r,(k,S) in zip(RAD,KH):
                i=f(k)
                if i.max()<=SHARE: continue      # the surroundings can only take away
                o=np.sort(np.stack([f(s) for s in S]),0); s=i-.5*o[5]-.5*o[8]; i=int(s.argmax())
                if best is None or s[i]>best[0]: best=(float(s[i]),((GX[i]-n)/q,(GY[i]-n)/q),r,c)
    return best
def animals(C):
    """Kinds of all tokens of one photo, with one brightness and one tint shared by them."""
    b=None; W=np.array([.045,.075,.06])
    for g in (.75,.85,1.,1.15,1.3):
        for da in (-8,0,8):
            for db in (-12,-6,0,6,12):
                d=(((C[:,None]*[g,1,1]+[0,da,db]-PRO)*W)**2).sum(-1); c=np.minimum(d.min(1),4).mean()+((np.log(g)/.25)**2+(da/8)**2+(db/9)**2)*.12
                if b is None or c<b[0]: b=(c,d)
    o=np.sort(b[1],1); return b[1].argmin(1),o[:,1]-o[:,0]

EMPTY=.45; TOKEN=6.3; FAR=7.; SHARE=.72
def near(n): return [(n[0]+d[0],n[1]+d[1]) for d in STEP]
def cells(im,b,T):
    """Drops places that only show the table and adds tiles whose edges were too weak."""
    h,w=im.shape[:2]; Hi=np.linalg.inv(b['H']); C={n:t for n,t in T.items()}; C.update({n:t for n,t in b['tried'].items() if t[2]}); P={}; g=None
    for rnd in range(4):
        for n in C:
            if n not in P: p=patch(im,Hi,C[n][0],b['p']); P[n]=(p,lab(p)[RING])
        N=list(C); L=np.stack([P[n][1] for n in N]); e=np.array([C[n][1].sum() for n in N]); t=tableness(L,np.array([n not in T for n in N])); old=np.array([n in T for n in N])
        if g is None: g=light(L[old&(t<EMPTY)] if (old&(t<EMPTY)).any() else L)
        H,v,m=decide(terrain(L,g)); ok=(t<EMPTY)&np.where(old,v>-.6,(v>.2)&(m>.3)&(e>1.5))
        K={n for n,x in zip(N,ok) if x}; bare=common(key(L[~ok]),.002)
        for n in [n for n in K if n not in T]:      # a tile found by its colours alone must end where the table begins
            f=[s for s,q in enumerate(near(n)) if q not in K]; l=key(lab(P[n][0],.8))
            if f and (np.mean(C[n][1][f])<.1 or min(bare[l[OUT[s]]].mean() for s in f)<.5): K.remove(n)
        new={n:C[n] for n in K if n not in T}
        if not new: break
        T={**{n:t for n,t in T.items() if n in K},**new}
        for n in new:
            for q,d in zip(near(n),STEP):
                if q in C: continue
                c=T[n][0]+centre(d[0],d[1],b['p']); z=proj(Hi,c+HEX*b['p'])
                if (z<0).any() or (z>[w,h]).any(): continue
                c2,s=place(b['q'],b['g'],b['wt'],c,b['p']); C[q]=(c2,s,True)
    left=set(K); best=set()                      # all tiles of one player hang together
    while left:
        s=[left.pop()]; grp=set(s)
        while s:
            for q in near(s.pop()):
                if q in left: left.remove(q); grp.add(q); s.append(q)
        if len(grp)>len(best): best=grp
    I={n:i for i,n in enumerate(N)}; return [(n,C[n][0],H[I[n]],float(v[I[n]]),float(m[I[n]]),P[n][0]) for n in sorted(best)],Hi
def read(im):
    """Every tile: place in the grid, terrain of its six sides, its token, and where that is in the photo (shares of its size)."""
    im=fit(im); h,w=im.shape[:2]; b,T=find(im)
    if len(T)<4: return dict(found=False,tiles=[])
    A,Hi=cells(im,b,T); D=[disc(a[5]) for a in A]; at=[a[1]/b['p'] for a in A]; put={i:at[i]+d[1] for i,d in enumerate(D) if d[0]>TOKEN}; good={i:d[0]-TOKEN>2.5 for i,d in enumerate(D) if d[0]>TOKEN}
    def missed(look,reach):
        """Looks again on the tiles without a token; a token belongs to the tile it lies nearest to."""
        for i in range(len(A)):
            if i in put: continue
            c=at[i]; d=look(patch(im,Hi,A[i][1],b['p'],2.),reach,[t-c for t in put.values() if np.hypot(*(t-c))<1.3])
            if d and min(range(len(A)),key=lambda j:np.hypot(*(at[j]-c-d[1]))+(j in put))==i: D[i]=d; put[i]=c+d[1]; good[i]=True
    if put:      # tokens look alike within one photo: those already found show the colours to look for
        s=list(put); C=np.array([D[i][3] for i in s]); kd=animals(C)[0]; cols=[np.median(C[kd==t],0) for t in np.unique(kd)]
        same=lambda p,reach,taken:(lambda d:d if d and d[0]>SHARE else None)(alike(p,cols,reach,taken))
        missed(same,.3); missed(same,.56)
    missed(lambda p,reach,taken:(lambda d:d if d and d[0]>FAR and (((d[3]-PRO)*[.045,.075,.06])**2).sum(1).min()<1 else None)(disc(p,reach,taken)),.56)      # a token pushed far off the middle of its tile
    on=sorted(put); kind,sure=animals(np.array([D[i][3] for i in on])) if on else ([],[]); K=dict(zip(on,zip(kind,sure))); out=[]
    for i,(n,c,s,v,m,p) in enumerate(A):
        q=proj(Hi,np.vstack([c+HEX*b['p'],c[None],(c+np.array(D[i][1])*b['p'])[None]]))/[w,h]; k=K.get(i)
        out.append(dict(at=[int(n[0]),int(n[1])],sides=''.join('mfpwr'[x] for x in s),token='bexsh'[int(k[0])] if k else '',doubt=bool(m<.6),unsure=bool((k and (not good[i] or k[1]<.35)) or (not k and D[i][0]>TOKEN-2.5)),hex=q[:6].round(5).tolist(),mid=q[7 if k else 6].round(5).tolist()))
    return dict(found=len(out)>=4,tiles=out)
def ask(px,w,h):
    """For the app: a picture as red, green, blue, alpha bytes."""
    a=np.frombuffer(px.to_bytes() if hasattr(px,'to_bytes') else bytes(px),np.uint8).reshape(h,w,4); return json.dumps(read(a[...,2::-1].copy()))
