"""Reads a board of hexagonal tiles laid loosely side by side (Cascadia) from one photo.
The grid comes from straight edges only: no artwork, no game. Terrain and tokens are then judged by colour,
with a small table of how often each colour occurs on each terrain (no pictures)."""
import json
import cv2 as cv, numpy as np
F=LENS=.75                # usual phone focal length over the long side
LONG=(1.5,3.); FEW=7      # longer ones, tried when fewer tiles than this are found
W=1280
def fit(im):
    f=W/max(im.shape[:2]); return cv.resize(im,None,fx=f,fy=f,interpolation=cv.INTER_AREA if f<1 else cv.INTER_CUBIC)
def segments(im):
    """Straight edges as x0 y0 x1 y1 from every colour channel."""
    g=cv.GaussianBlur(im,(0,0),1.2); lab=cv.cvtColor(g,cv.COLOR_BGR2LAB); out=[]
    for c in (lab[...,0],lab[...,1],lab[...,2]):
        s=cv.createLineSegmentDetector(cv.LSD_REFINE_STD).detect(c)[0]
        if s is not None: out.append(s.reshape(-1,4))
    if not out: return np.empty((0,4),np.float32)
    s=np.vstack(out); return s[np.hypot(s[:,2]-s[:,0],s[:,3]-s[:,1])>14]
def rot(v):
    return cv.Rodrigues(np.array([v[0],v[1],0.]))[0]
def rectify(v,w,h):
    """Homography that turns the picture into one taken from straight above, up to scale."""
    k=F*max(w,h); K=np.array([[k,0,w/2],[0,k,h/2],[0,0,1.]]); return K@rot(v)@np.linalg.inv(K)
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

def order_all(S,V,w,h):
    """order() for many views at once"""
    k=F*max(w,h); P=np.c_[(S.reshape(-1,2)-[w/2,h/2])/k,np.ones(2*len(S))].astype(np.float32); R=np.array([rot(v) for v in V],np.float32); q=np.einsum('vij,nj->vin',R,P); z=q[:,2];  z=np.where(np.abs(z)<1e-6,1e-6,z); x=q[:,0]/z; y=q[:,1]/z; ok=(z.reshape(len(V),-1,2)>.15).all(2)
    d=np.arctan2(y[:,1::2]-y[:,::2],x[:,1::2]-x[:,::2]); n=(np.hypot(S[:,2]-S[:,0],S[:,3]-S[:,1])**1.5).astype(np.float32); b=(np.degrees(d)%180/3).astype(int)%60+60*np.arange(len(V))[:,None]
    H=np.bincount(b.ravel(),(ok*n).ravel(),60*len(V)).reshape(-1,60); H=(np.roll(H,1,1)+2*H+np.roll(H,-1,1))/2; g=np.cbrt(H.reshape(-1,3,20).prod(1)); return 3*(g.max(1)-np.median(g,1))/n.sum()
def tilt(S,w,h,top=10,few=400):
    """Turn of the camera that brings the edges into three directions 60 degrees apart; several candidates, from the longest edges."""
    g=np.radians(np.arange(-60,61,5)); V=np.array([(a,b) for a in g for b in g if np.hypot(a,b)<=np.radians(62)]); L=S[np.argsort(-np.hypot(S[:,2]-S[:,0],S[:,3]-S[:,1]))[:few]]; s=order_all(L,V,w,h); i=np.argsort(-s)[:40]; v,s=V[i],s[i]; st=np.full(len(v),np.radians(2.5)); D=np.array([(a,b) for a in(-1,0,1) for b in(-1,0,1)])
    s=order_all(L,v,w,h)
    for _ in range(9):
        c=v[:,None]+D[None]*st[:,None,None]; q=order_all(L,c.reshape(-1,2),w,h).reshape(len(v),9); j=q.argmax(1); up=q.max(1)>s+1e-6; v=np.where(up[:,None],c[np.arange(len(v)),j],v); s=np.where(up,q.max(1),s); st=np.where(up,st,st/2)
    out=[]
    for i in np.argsort(-s):
        if all(np.hypot(*(v[i]-o[1:]))>np.radians(4) for o in out): out.append((s[i],*v[i]))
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
def points(S,H,step=4,lie=None):
    """Points along the edges as seen from above; with lie (middle, turn, tile size) only those that fit this one tile and no upright one."""
    n=np.hypot(S[:,2]-S[:,0],S[:,3]-S[:,1]); k=np.maximum(2,(n/step).astype(int)); i=np.repeat(np.arange(len(S)),k)
    u=(np.arange(len(i))-np.repeat(np.cumsum(k)-k,k)+.5)/k[i]; p=S[i,:2]+(S[i,2:]-S[i,:2])*u[:,None]
    z=np.c_[S.reshape(-1,2),np.ones(2*len(S))]@H[2]; ok=(z.reshape(-1,2)>.2*abs(np.median(z))).all(1); E=proj(H,S.reshape(-1,2)).reshape(-1,2,2); d=E[:,1]-E[:,0]
    a=np.degrees(np.arctan2(d[:,1],d[:,0]))-90; m=(a+30)%60-30; g=(np.round((a-m)/60).astype(int))%3; 
    if lie: c,t,z=lie; v=(m-np.degrees(t)+30)%60-30; g=(np.round((a-np.degrees(t)-v)/60).astype(int))%3; ok&=(np.abs(v)<5)&(np.abs(m)>=8)&(np.hypot(*(E.mean(1)-c).T)<.75*z)
    else: ok&=np.abs(m)<8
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
    if not len(S): return None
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
def leaning(b,c):
    """A tile that was put down carelessly: its own edges say how far it is turned, and nearly all its sides must be there. Gives middle, sides and turn."""
    S,p=b['S'],b['p']; E=proj(b['H'],S.reshape(-1,2)).reshape(-1,2,2); E=(E-c)/p; d=E[:,1]-E[:,0]; n=np.hypot(*d.T)+1e-9; m=(np.degrees(np.arctan2(d[:,1],d[:,0]))-60)%60-30; f=np.abs(E[:,0,0]*d[:,1]-E[:,0,1]*d[:,0])/n
    k=(np.hypot(*E.mean(1).T)<.8)&(np.abs(f-.5)<.2)&(np.abs(m)>=8)&(np.abs(m)<LEAN); x=np.convolve(np.bincount((m[k]+30).astype(int),n[k].clip(0,.6),61),np.ones(5),'same')
    if x.max()<1.5: return None
    t=np.radians(np.average(m[k],weights=n[k]*(np.abs(m[k]+30-x.argmax()-.5)<3.5))); r=turned(t); q,g,wt=points(S,b['H'],lie=(c,t,p)); o,e=place((q-c)@r,g,wt,np.zeros(2),p); return (c+r@o,e,t) if (e>.5).sum()>=5 else None
LEAN=20; WITHIN=.72      # so much of a tile must lie inside the photo: a corner may be cut off
def shown(Hi,c,p,w,h): z=proj(Hi,c+FILL*p); return ((z>=0)&(z<=[w,h])).all(1).mean()>=WITHIN
FILL=np.stack(np.meshgrid(*[np.arange(-.58,.59,.04)]*2),-1).reshape(-1,2); FILL=FILL[np.abs(FILL@DIR.T).max(1)<.5]
def alone(b,c):
    """A tile whose outer sides meet no edge where its neighbours pull it: looked for by its own edges only, turned and moved. Gives middle and turn if nearly all its sides are there."""
    best=(0,)
    for t in np.radians(np.arange(-LEAN,LEAN+1,2.)):
        r=turned(t); q,g,wt=points(b['S'],b['H'],lie=(c,t,1.)); q=(q-c)@r
        for x in (-.24,-.12,0,.12,.24):
            for y in (-.24,-.12,0,.12,.24):
                o,e=place(q,g,wt,np.array([x,y]),1.)
                if e.sum()>best[0]: best=(e.sum(),c+r@o,t,e)
    return best[1:3] if best[0]>4.5 and (best[3]>.5).sum()>4 else None
def grow(b,w,h,T0=None):
    """Follow the tiles outwards from the clearest one, or from T0 (places already known); every tile keeps its own small shift."""
    global PX
    if b is None: return {}
    q,g,wt,p,o=b['q'],b['g'],b['wt'],b['p'],b['o']; Hi=np.linalg.inv(b['H']); r=proj(b['H'],np.array([[w/2,h/2],[w/2+1,h/2],[w/2,h/2+1]])); PX=np.sqrt(abs(np.linalg.det(r[1:]-r[0])))
    inside=lambda c:shown(Hi,c,p,w,h) if ((np.c_[c+HEX*p,np.ones(6)]@Hi[2])>0).all() else False
    mid=np.array([w/2,h/2]); base=np.round((proj(b['H'],mid[None])[0]-o)/p*[1,2/np.sqrt(3)]); S0=[]
    lim=proj(b['H'],np.array([[0,h],[w,h],[w/2,h/3],[w/2,h/2]])); 
    for j in range(-14,15) if 'seed' not in b and not T0 else ():
        for i in range(-14,15):
            v=base[1]+j; c=centre(base[0]-np.floor(v/2)+i,v,p)+o
            if inside(c):
                c2,e=place(q,g,wt,c,p); S0.append((np.sort(e)[1:].sum()*np.exp(-(np.hypot(*(proj(Hi,c[None])[0]-mid))/max(w,h)/.5)**2),tuple(c2),e))
    if T0: T={k:t for k,t in ((k,place(q,g,wt,c,p)) for k,c in T0.items() if inside(c)) if t[1].sum()>1.8}
    elif 'seed' in b: k=b['seed']; c2,e=place(q,g,wt,centre(k[0],k[1],p),p); T={k:(c2,e)}
    elif not S0: return {}
    else: s,c,e=max(S0,key=lambda t:t[0]); T={(0,0):(np.array(c),e)}
    tried={}; b['turned']={}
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
        if not new:
            for n in C:
                z=leaning(b,tried[n][0]) if tried[n][2] and sum((n[0]+d[0],n[1]+d[1]) not in T for d in STEP)>2 else None
                if z: new[n]=z[:2]; b['turned'][n]=z[2]
        if not new: break
        T.update(new)
    b['tried']={k:v for k,v in tried.items() if k not in T}
    return T
def better(b,T,w,h):
    """The same board with the view taken from the sides of its own tiles instead of from an assumed lens."""
    if len(T)<5: return b
    Hi=np.linalg.inv(b['H']); p=b['p']; m,q,t=[],[],[]
    for (i,j),(c,e) in T.items():
        if (i,j) in b['turned']: continue
        o=sides(b['q'],b['g'],b['wt'],c,p); at=NB//2-4+o[:,NB//2-4:NB//2+5].argmax(1)      # where each side really is
        for k in range(6):
            if e[k]>.4: m.append(centre(i,j,1.)+DIR[k]/2); q.append(c+DIR[k]*(.5+at[k]*B-M)*p); t.append((i,j))
    m=np.array(m); n=len(m)
    if n<16 or np.linalg.svd(m-m.mean(0))[1][1]/n**.5<.45: return b
    A,ok=cv.findHomography(m,proj(Hi,np.array(q)),cv.RANSAC,W*.012)
    if A is None or ok.sum()<.7*n: return b
    H=np.linalg.inv(A); f=(np.c_[proj(Hi,np.array(q)),np.ones(n)]@H[2]).mean(); H=H/f; q,g,wt=points(b['S'],H); return dict(b,H=H,q=q,g=g,wt=wt,p=1.,o=np.zeros(2),seed=max(T,key=lambda t:T[t][1].sum()))

Q=96                      # pixels per tile in the flattened pictures
def turned(a): c,s=np.cos(a),np.sin(a); return np.array([[c,-s],[s,c]])
def patch(im,Hi,c,p,m=1.3,turn=0.):
    """One tile seen from above, in a square m tiles wide."""
    n=int(Q*m); s=p/Q; r=turned(turn)*s; A=Hi@np.array([[*r[0],c[0]-n/2*r[0].sum()],[*r[1],c[1]-n/2*r[1].sum()],[0,0,1.]]); return cv.warpPerspective(im,A,(n,n),flags=cv.INTER_LINEAR|cv.WARP_INVERSE_MAP,borderMode=cv.BORDER_REPLICATE)
def beyond(im,Hi,c,turn):
    """The part of a tile that the edge of the photo cuts off."""
    z=proj(Hi,np.asarray(c)+R.reshape(-1,2)@turned(turn).T); return ((z<0)|(z>[im.shape[1]-1,im.shape[0]-1])).any(1).reshape(R.shape[:2])
def find(im,b=None,T0=None):
    """The tiles and the view they are seen in. The first view is only right near its clearest tiles: it is corrected and followed further until nothing is added."""
    h,w=im.shape[:2]; b=b or start(im); T=grow(b,w,h,T0)
    for rnd in range(6):
        b2=better(b,T,w,h)
        if b2 is b: break
        T2=grow(b2,w,h,T0 and {n:centre(*n,1.) for n in T}); more=len(T2)-len(T)
        if more<0 and rnd: break
        b,T=b2,T2
        if more<=0 and rnd: break
    return b,T

HOLD=.15; PULL=.7
def settle(b,c,w,steps,lie=()):
    """Tiles are equal regular hexagons that lie flat, each with its own small shift and turn: one view for the photo and the place of every tile, fitted to all straight edges together.
    b: view and edges, c: middles of the tiles, steps: how far from a side an edge may lie. Gives the view (a tile is 1 wide), the middles and the turns."""
    p=b['p']; H=np.diag([1/p,1/p,1.])@b['H']@np.diag([w,w,1.]); H/=H[2,2]; c=np.array(c,float)/p; c0=c.copy(); n=len(c); turn=np.zeros(n); q,g,wt=b['q'],b['g'],b['wt']; own=np.full(len(g),-1)
    for i,t in lie: z=points(b['S'],b['H'],lie=(c[i]*p,t,p)); q,g,wt,own=np.r_[q,z[0]],np.r_[g,z[1]],np.r_[wt,z[2]],np.r_[own,np.full(len(z[1]),i)]; turn[i]=t
    x=np.c_[proj(np.linalg.inv(H),q/p),np.ones(len(g))]; lay=turn.copy(); pull=np.r_[np.full(8,1e-6),np.tile([.02,.02,.22],n)]
    D=c[None]-c[:,None]; r=np.hypot(D[...,0],D[...,1]); near=np.array([(i,j,int((D[i,j]@DIR.T).argmax())) for i,j in zip(*np.nonzero((r>.7)&(r<1.3)))],int).reshape(-1,3)
    for s in steps:
        X=x@H.T; X=X[:,:2]/X[:,2:]; d=X[None]-c[:,None]; I,J=np.nonzero((np.abs(d)<.75).all(2)); d=d[I,J]; co,si=np.cos(turn[I]),np.sin(turn[I]); e=np.c_[co*d[:,0]+si*d[:,1],co*d[:,1]-si*d[:,0]]
        k=g[J]; f=(e*DIR[k]).sum(1); k=np.where(f<0,k+3,k); r=np.abs(f)-.5; m=(np.abs(r)<3*s)&(np.abs((e*TAN[k]).sum(1))<.29)&((own[J]<0)|(own[J]==I)); I,J,k,r,e,co,si=I[m],J[m],k[m],r[m],e[m],co[m],si[m]
        a=wt[J]*np.exp(-(r/s)**2/2); a/=np.maximum(np.bincount(I*6+k,a,6*n),3)[I*6+k]      # every side counts alike
        N=DIR[k]; T=N[:,0]*e[:,1]-N[:,1]*e[:,0]; N=np.c_[co*N[:,0]-si*N[:,1],si*N[:,0]+co*N[:,1]]; u=x[J]/(x[J]@H[2])[:,None]; V=np.c_[N[:,:1]*u,N[:,1:]*u,-(N*X[J]).sum(1)[:,None]*u[:,:2]]; Y=np.c_[-N,T]
        M=np.diag(pull+1e-7); y=np.r_[np.zeros(8),np.c_[.02*(c0-c),-.22*(turn-lay)].ravel()]; M[:8,:8]+=V.T@(V*a[:,None]); y[:8]-=V.T@(a*r)
        if len(near):      # neighbours nearly touch: this decides where a tile's own edges are faint
            v=c[near[:,1]]-c[near[:,0]]-DIR[near[:,2]]*np.median(((c[near[:,1]]-c[near[:,0]])*DIR[near[:,2]]).sum(1)); v*=HOLD*np.minimum(1,.05/np.maximum(np.hypot(*v.T),1e-9))[:,None]
            for (i,j,_),e_ in zip(near,v):
                for t in (0,1): M[8+3*i+t,8+3*i+t]+=HOLD; M[8+3*i+t,8+3*j+t]-=HOLD; y[8+3*i+t]+=e_[t]
        for i in range(n):
            z=I==i; j=slice(8+3*i,11+3*i); q=Y[z]*a[z,None]; M[j,j]+=Y[z].T@q; M[:8,j]+=V[z].T@q; M[j,:8]=M[:8,j].T; y[j]-=q.T@r[z]
        o=np.linalg.solve(M,y); H=H+np.r_[o[:8],0].reshape(3,3); o=o[8:].reshape(-1,3); c=c+o[:,:2]; turn=turn+o[:,2]
    return H@np.diag([1/w,1/w,1.]),c,turn
def bared(im,b,c,turn):
    """How to move each tile whose frame shows the table along its inside: a tile that lies partly under its neighbours is easily taken to end where these begin."""
    l=cv.cvtColor(cv.GaussianBlur(im,(0,0),1.).astype(np.float32)/255,cv.COLOR_BGR2LAB); Hi=np.linalg.inv(b['H']); o=np.arange(-.2,.085,.01); t=np.linspace(-.2,.2,9); out=np.zeros((len(c),2)); d=np.hypot(*(c[None]-c[:,None]).transpose(2,0,1))
    for i in range(len(c)):
        r=turned(turn[i]); n=DIR@r.T; a=TAN@r.T; free=[k for k in range(6) if np.hypot(*(c-c[i]-n[k]).T).min()>.4]; N,G=[],[]
        for k in free:
            q=proj(Hi,(c[i]+n[k]*(.5+o[:,None,None])+a[k]*t[None,:,None]).reshape(-1,2)).astype(np.float32); v=np.median(cv.remap(l,q[:,:1],q[:,1:],cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE).reshape(len(o),len(t),3),1); e=np.linalg.norm(v-np.median(v[o>.035],0),axis=1); hi=np.median(e[o<-.12])
            j=np.flatnonzero(e>.5*hi)[-1]; at=o[j]+.005
            if hi<15 or at<-.03 and (e[j+3:].max()>max(3,.1*hi) or e[j-1]<.7*hi): continue      # not the same even table on both sides of the frame, or no sharp edge further in
            N.append(n[k]); G.append(min(0,at))
        if N and min(G)<-.03: N=np.array(N); out[i]=np.linalg.solve(N.T@N+.05*np.eye(2),N.T@np.array(G))
    return out
def exact(b,c,w,h,im,lie=()):
    """The view and all tiles as they really lie: fitted, each looked for again nearby under the better view, and fitted once more."""
    global PX
    H,c,_=settle(b,c,w,(.05,.035,.025,.018,.014,.012,.012,.012),lie); q,g,wt=points(b['S'],H); r=proj(H,np.array([[w/2,h/2],[w/2+1,h/2],[w/2,h/2+1]])); PX=np.sqrt(abs(np.linalg.det(r[1:]-r[0]))); b=dict(b,H=H,p=1.,o=np.zeros(2),q=q,g=g,wt=wt)
    H,c,turn=settle(b,[x if i in dict(lie) else place(q,g,wt,x,1.,PULL)[0] for i,x in enumerate(c)],w,(.03,.025,.018,.014,.012,.012,.012),lie); b=dict(b,H=H); d=bared(im,b,c,turn)
    if d.any(): q,g,wt=points(b['S'],H); b.update(q=q,g=g,wt=wt); H,c,turn=settle(b,c+d,w,(.02,.014,.012,.012),lie); b=dict(b,H=H)
    return b,c,turn

# ---- what lies along the six sides of a tile: one terrain, or two with three sides each
NP=int(Q*1.3); yy,xx=np.mgrid[:NP,:NP]; R=np.stack([(xx-NP/2+.5)/Q,(yy-NP/2+.5)/Q],-1)
SEC=np.array([((R@DIR[k])>.31)&((R@DIR[k])<.455)&(np.abs(R@TAN[k])<.2) for k in range(6)])
# The rim is what a token leaves free, and it is laid out alike on every tile of a kind: grey rock outside and snow further in, water in the middle of a side and rock at its ends.
# So colours are counted by place: near the edge or further in, middle of the side or its ends.
RIM=np.array([((R@DIR[k])>.31)&((R@DIR[k])<.47)&(np.abs(R@TAN[k])<(R@DIR[k])*.56) for k in range(6)]); RING=RIM.any(0); WHO=np.array([m[RING] for m in RIM]).astype(np.float32); WHO/=WHO.sum(1,keepdims=True); PLACES=4
PLACE=3200*sum(((R@DIR[k]>.39)*2+(np.abs(R@TAN[k])>.14))*RIM[k] for k in range(6))[RING]
OUT=np.array([((R@DIR[k])>.56)&((R@DIR[k])<.63)&(np.abs(R@TAN[k])<.2) for k in range(6)])      # just beyond each side
HYP=np.array([((t,)*6) for t in range(5)]+[tuple(a if (s-k)%6<3 else b for s in range(6)) for a in range(5) for b in range(a+1,5) for k in range(6)])      # mountain, forest, prairie, wetland, river
def lab(p,s=0): return cv.cvtColor((cv.GaussianBlur(p,(0,0),s) if s else p).astype(np.float32)/255,cv.COLOR_BGR2LAB)
def colour(l,g=(1.,0,0)):
    return ((l[...,0]*g[0]*.08).astype(int).clip(0,7)*20+((l[...,1]+g[1]+70)/7).astype(int).clip(0,19))*20+((l[...,2]+g[2]+70)/8).astype(int).clip(0,19)
MODEL=HUES=PRINT=KINDS=DRAWN=None
def load(raw):
    """How often each colour occurs at each place of each terrain, the weights of the printed pattern, and the same for the tokens: colours and weights of the drawing. Numbers only."""
    global MODEL,HUES,PRINT,KINDS,DRAWN,MEMORY; b=raw.to_bytes() if hasattr(raw,'to_bytes') else bytes(raw); n=16000*PLACES
    if b[-4:]==b'KIN1':
        q=np.frombuffer(b[-760:-4],np.float32).astype(float); b=b[:-760]; i=np.array([[0,1,2],[1,3,4],[2,4,5]]); MEMORY=(q[:30].reshape(10,3),q[30:90].reshape(10,6)[:,i],q[90:150].reshape(10,6)[:,i],q[150:153],q[153:159][i],q[159:].reshape(5,6)[:,i])
    if len(b)>n+4*TAIL:
        q=np.frombuffer(b[-4*TAIL:],np.float32).astype(float); b=b[:-4*TAIL]; KINDS=(q[:15].reshape(5,3),q[15:24].reshape(3,3),q[24:39].reshape(5,3),q[39:42]); q=q[42:]; DRAWN=(q[:NF],q[NF:2*NF],q[2*NF:].reshape(NF+1,5))
    MODEL=np.frombuffer(b[:n],np.uint8).reshape(5,-1).astype(np.float32)/32-4; HUES=np.log(np.exp(MODEL.reshape(5,PLACES,-1)).mean(1))      # HUES: wherever on the rim
    q=np.frombuffer(b[n:],np.float32); n=(len(q)+2)//7; PRINT=(q[:n-1],q[n-1:2*n-2],q[2*n-2:].reshape(n,5)) if len(q) else None
# ---- the light of a photo, the same for all its tiles: either brightness, tint and strength of the colours, or how strongly red, green and blue shine.
# The printed pattern hardly minds the light, so it helps to find it, and so do the tokens, whose colours are known. Afterwards the search is repeated in finer steps
SIDE=WHO.argmax(0); PICK=[np.stack([np.flatnonzero(SIDE==k)[np.linspace(0,(SIDE==k).sum()-1,m).astype(int)] for k in range(6)]).ravel() for m in (120,300)]; ANCHOR=.5; KNOWN=.06; CLOSEBY=.08; OTHER=.2
LAMPS=[('l',g,a,b,c) for g in(.65,.8,1.,1.25,1.6) for c in(.85,1.,1.25,1.6) for a in(-6,0,6) for b in(-10,0,10)]+[('c',g,r,b,c) for g in(.65,.8,1.,1.25,1.6) for r in(.88,1.,1.14) for b in(.77,1.,1.3) for c in(.9,1.2,1.6)]
def finer(g):
    if g[0]=='l': return [('l',g[1]*x,g[2]+a,g[3]+b,g[4]*c) for x in(.9,1,1.12) for c in(.87,1,1.15) for a in(-3,0,3) for b in(-5,0,5)]
    return [('c',g[1]*x,g[2]*r,g[3]*b,g[4]*c) for x in(.9,1,1.12) for r in(.94,1,1.07) for b in(.88,1,1.14) for c in(.87,1,1.15)]
def under_lamp(x,l,g):
    """Colour numbers of pixels (blue, green, red 0..1, and the same as Lab) once this light is taken away."""
    k,s,a,b,c=g
    if k=='l': L,A,B=l[...,0]*s,l[...,1]*c+a,l[...,2]*c+b
    else: q=cv.cvtColor(np.minimum(x*np.float32([s*b,s,s*a]),1).reshape(1,-1,3),cv.COLOR_BGR2LAB).reshape(x.shape); L,A,B=q[...,0],q[...,1]*c,q[...,2]*c
    return ((L*.08).astype(int).clip(0,7)*20+((A+70)/7).astype(int).clip(0,19))*20+((B+70)/8).astype(int).clip(0,19)
def misfit(c,V,g,G):
    """How badly the tokens fit their known colours (G, with more and more glare) once this light is taken away."""
    mu,SHIFT,OWN,N=KINDS; k,s,a,b,q=g
    if k=='l': x=c*[s,q,q]+[0,a,b]
    else: x=cv.cvtColor(np.clip(cv.cvtColor(c[None].astype(np.float32),cv.COLOR_LAB2BGR)*np.float32([s*b,s,s*a]),0,1),cv.COLOR_BGR2LAB)[0]*[1,q,q]
    d=(((x[:,None,None]-G)**2/(N+OWN[:,None]+.3*np.diag(SHIFT))).sum(-1)+COST).min(2); return np.minimum(np.minimum(d,30)-4*np.maximum(V-V.max(1,keepdims=True),-3),30).min(1).mean()
def lamp(X,Z,c=(),V=(),J=0):
    """X: rim pixels of all tiles, Z: votes of their print, c and V: colours and drawings of the tokens -> the one light under which tiles and tokens look most as they should,
    and what the tiles would be under the other lights that are nearly as good."""
    X=X.astype(np.float32)/255; G=glared(KINDS[0]); seen={}
    def tries(L,pick):
        x=X[:,pick]; l=cv.cvtColor(x.reshape(1,-1,3),cv.COLOR_BGR2LAB).reshape(x.shape); at=PLACE[pick]; out=[]
        for g in L:
            v=MODEL[:,at+under_lamp(x,l,g)].reshape(5,len(x),6,-1).mean(-1).transpose(1,2,0); out.append((decide(v+ANCHOR*Z,J)[1].mean()-(KNOWN*misfit(c,V,g,G) if len(c) else 0),g,v))
        return out
    A=tries(LAMPS,PICK[0]); best=lambda q: max(q,key=lambda t:t[0]); a,b=best(A[:180]),best(A[180:]); top=max(a[0],b[0])
    return best(tries(finer(a[1])+finer(b[1]),PICK[1]))[1],np.stack([decide(v+WEIGHT*Z,J)[0] for s,g,v in A if s>=top-CLOSEBY])
# ---- the dividing line: a walk along the rim meets a change of colour at two opposite corners. Which terrains they are does not matter, nor does the light
BITS=5; _d=(R@DIR.T); _s=_d.argmax(-1); _r=_d.max(-1); _t=np.take_along_axis(R@TAN.T,_s[...,None],2)[...,0]/np.maximum(_r,.01); EDGE=(_r>.4)&(_r<.47); BIT=(_s*BITS+np.clip(((_t/.577+1)/2*BITS).astype(int),0,BITS-1))[EDGE]; BITN=np.bincount(BIT,minlength=6*BITS); LINE=5
def across(p,hidden):
    """What speaks against each arrangement of HYP because its dividing line is not where the rim changes most."""
    l=np.log(cv.GaussianBlur(p.astype(np.float32),(0,0),.8)[EDGE]+8); l=np.c_[l.mean(1)*.5,l[:,2]-l[:,1],l[:,1]-l[:,0]]; m=~hidden[EDGE]; n=np.bincount(BIT[m],minlength=6*BITS); q=np.stack([np.bincount(BIT[m],l[m,c],6*BITS) for c in range(3)],1)/np.maximum(n,1)[:,None]; w=np.where(n>.3*BITN,n/BITN,0)
    def left(s): W=max(w[s].sum(),1e-6); return ((q[s]-(q[s]*w[s,None]).sum(0)/W)**2*w[s,None]).sum()
    al=np.arange(6*BITS); T=left(al)+1e-6; e=np.zeros(3)
    for c in range(3):
        a=(al//BITS-c)%6<3
        if min(w[a].sum(),w[~a].sum())>.8: e[c]=1-(left(a)+left(~a))/T
    return np.r_[np.zeros(5),np.tile(LINE*(e.max()-e),20)]
def decide(v,J=0):
    """v: cells x sides x terrains, J: what speaks against each arrangement -> best arrangement, how well it fits, how far ahead of the next."""
    s=v[:,np.arange(6)[None],HYP].sum(2)-np.r_[np.zeros(5),np.full(60,.5)]-J; o=np.sort(s,1)[:,::-1]; return HYP[s.argmax(1)],o[:,0]/6,o[:,0]-o[:,1]
def terrain(L,g,placed=False,step=1):
    """Votes of the six sides, wherever on the rim the colours lie: this only asks whether something is a tile at all."""
    W=WHO[:,::step]; k=colour(L[:,::step],g); return np.einsum('sp,tnp->nst',W/W.sum(1)[:,None],HUES[:,k])
def light(L):
    """A first guess of brightness and tint, good enough to tell tiles from the table."""
    f=lambda g: decide(terrain(L,g,False,3))[1].mean()
    return max((f((g,a,b)),(g,a,b)) for g in(.8,1.,1.25) for a in(-6,0,6) for b in(-10,0,10))[1]
# ---- the printed pattern: forest is full of light dots, mountains have sharp edges, prairie is smooth. Asked only where colours are close
WEDGE=np.array([((R@DIR.T).max(-1)<.455)&(np.hypot(*R.transpose(2,0,1))>.24)&((R@DIR[k])>.24)&(np.abs(R@TAN[k])<(R@DIR[k])*.52) for k in range(6)]).astype(np.float32); CLOSE=2.5; WEIGHT=.27; HAZE=3; WIDE=6
ALONG=[(R@DIR[k],np.abs(R@TAN[k]),(R@DIR.T).max(-1)<=R@DIR[k]+1e-6) for k in range(6)]; BANDS=[np.array([m&(d>a)&(d<b)&(t>e)&(t<f) for d,t,m in ALONG]) for a,b,e,f in ((.42,.475,-1,.1),(.42,.475,.16,.27),(.33,.39,-1,.15))]
def border(p,hidden):
    """How the middle of each edge differs from its ends and from what lies further in: grey rock runs along a mountain's whole edge, water reaches the middle of a river's.
    Only differences within one side, in logarithms, so the colour of the light cancels out."""
    l=np.log(cv.GaussianBlur(p.astype(np.float32),(0,0),.8)+4); m=[]; ok=[]
    for b in BANDS: w=(b&~hidden).astype(np.float32); n=w.sum((1,2)); ok.append((n>.27*b.sum((1,2)))[:,None]); m.append(np.einsum('sxy,xyc->sc',w,l)/np.maximum(n,1)[:,None]); e=np.einsum('sxy,xyc->sc',w,l*l)/np.maximum(n,1)[:,None] if len(m)==1 else e
    return np.c_[np.where(ok[0]&ok[1],m[0]-m[1],0),np.where(ok[0]&ok[2],m[0]-m[2],0),np.where(ok[0],np.sqrt(np.maximum(e-m[0]**2,0)),0),ok[1],ok[2]]
def pattern(p,hidden):
    """Six sides x features of the light and dark detail at three sizes, and the share of each side that can be seen."""
    l=lab(p); P=[cv.GaussianBlur(l,(0,0),s) for s in (.8,1.6,3.2,6.4)]; M=[]
    for a,b in zip(P,P[1:]): d=a-b; M+=[np.maximum(d[...,0],0),np.maximum(-d[...,0],0),np.hypot(d[...,1],d[...,2])]
    for q in P[:2]: x=cv.Sobel(q[...,0],cv.CV_32F,1,0); y=cv.Sobel(q[...,0],cv.CV_32F,0,1); M+=[x*x,y*y,x*y]
    W=WEDGE*~hidden; n=W.sum((1,2)); w=W/np.maximum(n,1)[:,None,None]; f=np.einsum('sxy,cxy->sc',w,np.stack(M)); xx,yy,xy=f[:,9::3],f[:,10::3],f[:,11::3]; L=l[...,0]
    sd=np.sqrt(np.maximum(np.einsum('sxy,xy->s',w,L*L)-np.einsum('sxy,xy->s',w,L)**2,0)); e=np.log(f[:,:9]+.15)
    return np.c_[e,np.sqrt((xx-yy)**2+4*xy**2)/(xx+yy+1e-3),np.log(sd+.5),e[:,::3]-e[:,1::3],border(p,hidden)],n/WEDGE.sum((1,2))
def printed(p,hidden):
    m,s,B=PRINT; f,seen=pattern(p,hidden); q=np.c_[(f-m)/s,np.ones(6)]@B; return np.maximum(q-np.log(np.exp(q).sum(1,keepdims=True)),-4)*np.minimum(1,seen/.4)[:,None]
def under(tokens,tiles=()):
    """The part of a tile that is under tokens (places in tiles from its middle), or where another tile (place, turn) lies as well: either may be the upper one."""
    h=np.zeros((NP,NP),bool)
    for t in tokens: h|=np.hypot(R[...,0]-t[0],R[...,1]-t[1])<.36
    for t,a in tiles: h|=((R-t)@turned(a)@DIR.T).max(-1)<.485
    return h
def land(p,g,hidden,z,j=0):
    """Terrain of a tile without what is hidden, and how far it is ahead of the next, and how good the other arrangements are that come near. z: votes of its print, j: what the dividing line says."""
    w=WHO*~hidden[RING]; seen=w.sum(1); x=p[RING].astype(np.float32)/255
    def votes(h):      # a tile may lie under a white glare of its own
        y=((x-h)/(1-h)).clip(0,1); return np.einsum('sp,tp->st',w/np.maximum(seen,.05)[:,None],MODEL[:,PLACE+under_lamp(y,cv.cvtColor(y[None],cv.COLOR_BGR2LAB)[0],g)])*np.minimum(1,seen/.4)[:,None]
    add=lambda q: q[np.arange(6)[None],HYP].sum(1)
    s=np.max([add(votes(h))-HAZE*h for h in (0,.1,.2,.35)],0)-np.r_[np.zeros(5),np.full(60,.5)]-j; near=s>s.max()-CLOSE; c=np.where(s>s.max()-WIDE,s+WEIGHT*add(z),-99)
    if near.sum()>1: s=np.where(near,c,-99)
    o=np.sort(s)[::-1]; return HYP[s.argmax()],float(min(9,o[0]-o[1])),c
OUTER=WHO*((PLACE//3200)==2)
# ---- the memory and how it is adapted: what is remembered is only how the colours of the terrains and animals usually lie to each other, how far each of them drifts from photo to photo and how
# much things of one kind differ. In every photo the clear cases first show what each kind looks like here; the light, whatever its tint, falls out because it moves all of them alike
MEMORY=None; TRUST=.3; LEAST=1.5; WORST=12.; ROUNDS=3; RIVAL=3.; BOTH=[(HYP==t).astype(float) for t in range(5)]
def tone(x): return np.log(np.asarray(x,float)+8)

OLD=6.
def adapted(T):
    """T: (kind, colour, how its sides scatter, of how many) of the things of this photo that are clear -> the colour to be expected of each kind here, how far a side may be off, and the light.
    How much a kind varies is learned from this photo as well: the memory counts like OLD things seen before."""
    mu,OWN,N,l,S,E=MEMORY; N=N.copy(); E=E.copy(); A=np.linalg.inv(S); b=A@l; G={}
    for t in {q[0] for q in T}:
        q=[q for q in T if q[0]==t]; X=np.array([z[1] for z in q]); n=len(X); m=X.mean(0); N[t]=(OLD*N[t]+(X-m).T@(X-m))/(OLD+n-1); G[t]=(m,n); V=np.linalg.inv(OWN[t]+N[t]/n); A=A+V; b=b+V@(m-mu[t])
        if t<5: E[t]=(3*OLD*E[t]+sum(z[2] for z in q))/(3*OLD+sum(z[3] for z in q))
    C=np.linalg.inv(A); l=C@b; m=l+mu; V=C+OWN
    for t,(x,n) in G.items(): I=np.linalg.inv(OWN[t]); K=n*np.linalg.inv(N[t]); V[t]=np.linalg.inv(I+K); m[t]=V[t]@(I@(l+mu[t])+K@x)
    V=V+N; V[:5]+=E; return m,V,l-MEMORY[3]

SHEEN=[(0.,0.)]+[(h,k) for h in (.015,.035,.065,.1,.15,.22,.3,.4,.5) for k in (0.,1.1,2.2)]; DEAR=6.; ROUGH=.2
def fits(x,m,V,light):
    """How well colours fit each kind, as this photo shows it. A sheen adds light to anything, more on one side of a tile than on the other, and has the colour of the photo's light or is whiter:
    whatever the kind, a side may have it taken off (from the light itself, not from the numbers of the picture), at a price."""
    w=np.array([h*np.exp(k*(light-light.max())) for h,k in SHEEN])[:,None]; h=np.array(SHEEN)[:,:1,None]; y=((np.exp(x)-8).clip(0)/255)**2.2-w; ok=(y>-.004-ROUGH*w).all(-1); e=tone(255*np.maximum(y,0)**(1/2.2))[:,:,None]-m
    c=y.clip(0); r=c**(1/2.2)*255; g=ROUGH*w*np.where(c>0,r/np.maximum(2.2*c,.004),0)/(r+8)      # the more is taken off, the less sure is what remains
    Z=V+np.einsum('hsi,ij->hsij',g*g,np.eye(3))[:,:,None]; d=.5*(np.einsum('hsti,hstij,hstj->hst',e,np.linalg.inv(Z),e)+np.linalg.slogdet(Z)[1])+DEAR*h+np.where(ok,0,99)[...,None]; return -np.minimum(d.min(0),WORST)

def kin(P,U,S,M,O,c=(),kind=()):
    """Compares the things of the photo with each other. S: sides, M: how far ahead, O: scores of the arrangements, c and kind: colours of the tokens and what they are -> sides, how far ahead; tiles whose colours fit another arrangement nearly as well."""
    X=[]; last=[]; S=list(S); M=list(M); O=np.array(O); coins=[(5+k,tone(cv.cvtColor(np.float32([[x]]),cv.COLOR_LAB2BGR)[0,0]*255),0,0) for x,k in zip(c,kind)]
    for p,u in zip(P,U): w=OUTER*~u[RING]; X.append((w@cv.GaussianBlur(p,(0,0),.8)[RING].astype(np.float32),w.sum(1)))
    full=OUTER[0].sum()
    for r in range(ROUNDS):
        clear=[]; new=[]; ahead=[]; last=[]; odd=set()
        for i,(q,n) in enumerate(X):
            z=[]
            for t in (set(S[i]) if M[i]>LEAST else ()):
                a=S[i]==t; m=tone(q[a].sum(0)/max(n[a].sum(),1e-6)); e=tone(q[a&(n>.4*full)]/n[a&(n>.4*full),None])-m
                if n[a].sum()>.7*full: z.append((t,m,e.T@e,max(len(e)-1,0)))
            clear.append(z)
        for i,(q,n) in enumerate(X):
            m,V,light=adapted([t for j,z in enumerate(clear) if j!=i for t in z]+coins); f=fits(tone(q/np.maximum(n,1e-6)[:,None]),m[:5],V[:5],light)*np.minimum(1,n/(.4*full))[:,None]
            f=sum(BOTH[t]@f[:,t] for t in range(5)); s=O[i]+TRUST*f; last.append([''.join('mfpwr'[x] for x in HYP[k]) for k in s.argsort()[::-1][:5]]); o=np.sort(s)[::-1]; new.append(HYP[s.argmax()]); y=np.where(O[i]>-99,f,-99)-f[s.argmax()]; y[s.argmax()]=-99; odd=(odd|{i}) if y.max()>-RIVAL else odd; ahead.append(float(min(9,o[0]-o[1])))
        same=all((a==b).all() for a,b in zip(S,new)); S,M=new,ahead
        if same: break
    return S,M,odd,last,adapted([z for q in clear for z in q]+coins)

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
RAD=(.27,.291,.311); NS=12; PRO=np.array([[30,7,3],[66,3,35],[63,33,48],[56,58,10],[71,-2,-25]],float)      # bear, elk, fox, salmon, hawk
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
WHOLE=8.; AWAY=12.; SURE=15.; _a=np.arange(48)*2*np.pi/48; _p=np.arange(-.03,.031,.01); _c=np.stack(np.meshgrid(_p,_p),-1).reshape(-1,1,1,2); _r=np.array([.26,.27,.28,.29,.30,.31])[:,None]+[-.075,-.055,-.035,.025,.045]; _u=_c+(_r.ravel()[None,:,None,None]*np.stack([np.cos(_a),np.sin(_a)],-1))
def whole(im,Hi,c,turn,at):
    """Whether a token lies here, a disc of the size it must have on this tile: all the way round, the band inside its edge has one colour and what follows outside has another.
    Printed icons are smaller, and what a circle of this size meets there is icon, icon and ground."""
    p=patch(im,Hi,c,1.,2.,turn); l=lab(p,.8)*np.float32([.6,1,1]); q=((_u+np.array(at))*Q+p.shape[0]/2-.5).astype(np.float32); v=cv.remap(l,q[...,0].reshape(len(q),-1),q[...,1].reshape(len(q),-1),cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE).reshape(len(q),6,5,48,3)
    i=v[:,:,:3].mean(2); m=np.median(i,2,keepdims=True); a=np.linalg.norm(i-m,axis=-1); b=np.linalg.norm(v[:,:,3:]-m[:,:,None],axis=-1).min(2); return float((np.minimum(b,25)-1.5*np.minimum(a,25)).mean(-1).max())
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
# Which animal: all tokens of a photo are judged together. The light moves all colours alike (SHIFT) and each kind a little on its own (OWN); a glare draws a colour towards white;
# and the glare has the colour of the light; the drawing on the token does not mind the light, so it counts for more where a token's colour fits no kind well
NF=147; TAIL=42+2*NF+5*(NF+1); NA=96; RR=np.linspace(.04,.92,24); GLARE=np.array([0,.06,.13,.22,.35,.5]); COST=(GLARE/.35)**2*6; CAP=3.; MORE=2.
def unroll(im,Hi,c,p):
    """A token seen from straight above, rings x angles. c: its middle on the board."""
    a=np.arange(NA)*2*np.pi/NA; q=c+(RR[:,None,None]*.285*p*np.stack([np.cos(a),np.sin(a)],-1)).reshape(-1,2); z=proj(Hi,q).astype(np.float32).reshape(len(RR),NA,2); return cv.remap(im,z[...,0],z[...,1],cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE)
def outline(l):
    """The light outline alone, which stays when a glare takes the dark filling: thin lines brighter than both their sides, where they run and how they go round."""
    g=lambda s: cv.GaussianBlur(np.c_[l[:,-12:],l,l[:,:12]],(0,0),s)[:,12:-12]; w=(RR/RR.sum())[:,None]; F=[]
    for a,b in ((.7,1.8),(1.2,3.)):
        e=np.maximum(g(a)-g(b),0); e=e/(np.sqrt((w*e*e).sum()/NA)+.3); r=e.mean(1); F+=[np.log(e[i:j].mean()+.05) for i,j in ((0,4),(4,8),(8,11),(11,14),(14,17),(17,20),(20,24))]
        for i,j in ((4,10),(10,15),(15,20)): F+=list(np.log(np.abs(np.fft.rfft(e[i:j].mean(0)))[1:8]/NA+.02))
        F+=list(np.log((w*np.abs(np.fft.rfft(e,axis=1))[:,1:9]**2).sum(0)/NA**2+1e-3))
    return F
def drawing(u):
    """Strength of light and dark in rings and how it changes round the disc, free of brightness and of how the token is turned."""
    L=lab(u)[...,0]; w=RR/RR.sum(); m=(w[:,None]*L).sum()/NA; z=(L-m)/(np.sqrt((w[:,None]*(L-m)**2).sum()/NA)+1.5); F=[]
    for a,b in ((0,6),(6,11),(11,16),(16,20),(20,24)):
        q=z[a:b]; F+=[q.mean(),np.log(q.std()+.1),np.maximum(q,0).mean(),np.minimum(q,0).mean()]+list(np.log(np.abs(np.fft.rfft(q.mean(0)))[1:9]/NA+.02))+[np.log(np.abs(np.diff(q,axis=1,append=q[:,:1])).mean()+.02)]
    e=np.abs(np.fft.rfft(z,axis=1))[:,1:7]**2; r=np.abs(np.diff(z,axis=0)); return np.array(F+list(np.log((w[:,None]*e).sum(0)/NA**2+1e-3))+[((z**3)*w[:,None]).sum()/NA]+list(np.log(np.array([r[a:b].mean() for a,b in((0,8),(8,16),(16,23))])+.02))+outline(L))
def drawn(U):
    """How much the drawing speaks for each kind."""
    m,s,B=DRAWN; q=np.c_[(np.array([drawing(u) for u in U])-m)/s,np.ones(len(U))]@B; return q-np.log(np.exp(q-q.max(1,keepdims=True)).sum(1,keepdims=True))-q.max(1,keepdims=True)
def glared(c):
    """These colours with more and more white glare on them."""
    r=cv.cvtColor(c[None].clip([0,-100,-100],[100,100,100]).astype(np.float32),cv.COLOR_LAB2LRGB)[0]; return cv.cvtColor((r[:,None]*(1-GLARE[:,None])+GLARE[:,None]).astype(np.float32),cv.COLOR_LRGB2LAB).astype(float)
def animals(c,V,more=(),MV=()):
    """c: colours of the tokens of one photo, V: votes of their drawings -> kinds, how far each is ahead of the next, and all kinds from the likeliest on;
    also for the places `more` with the votes MV, which are not sure to be tokens and say nothing about the others."""
    def order(d): return [''.join('bexsh'[k] for k in q) for q in d.argsort(1)]
    def cost(c,V,v,N): d=((c[:,None,None]-v)**2/N).sum(-1)+COST; j=d.argmin(2); d=np.minimum(d.min(2),40); return d-4*np.maximum(V,-CAP-MORE*np.clip(d.min(1,keepdims=True)/15,0,1)),j
    mu,SHIFT,OWN,N=KINDS; Ui=np.linalg.inv(SHIFT); sh=np.linalg.cholesky(SHIFT); V=V-V.max(1,keepdims=True); n5=np.arange(5); one=np.arange(len(c)); B=[]
    for q in np.stack(np.meshgrid(*[(-1.5,0,1.5)]*3,indexing='ij'),-1).reshape(-1,3):
        u=sh@q; cen=mu+u; last=None
        for it in range(7):
            v=glared(cen-u)+u; d,j=cost(c,V,v,N if it else N+OWN[:,None]); t=d.argmin(1)
            if it==6 or last is not None and (t==last).all() and it>2: break
            last=t; cc=c-(v[n5[None],j]-cen)[one,t]; n=np.bincount(t,minlength=5); has=(n>0)[:,None]; m=np.array([cc[t==a].mean(0) if n[a] else mu[a] for a in range(5)]); W=OWN+N/np.maximum(n,1)[:,None]
            u=np.linalg.solve(Ui+np.diag((has/W).sum(0)),(has*(m-mu)/W).sum(0)); own=mu+u; cen=np.where(has,(own/OWN+n[:,None]*m/N)/(1/OWN+n[:,None]/N),own)
        B.append((np.minimum(d.min(1),25).sum()+u@Ui@u+(((cen-mu-u)**2/OWN)*has).sum()+2*has.sum(),t,d,v))
    b=min(B,key=lambda x:x[0]); o=np.sort(b[2],1); far=o[:,1]-o[:,0]
    for x in B: far=np.where(x[1]!=b[1],np.minimum(far,x[0]-b[0]),far)      # another reading of the whole photo may be nearly as good
    return b[1],far,order(b[2]),order(cost(np.asarray(more),MV-MV.max(1,keepdims=True),b[3],N)[0]) if len(more) else []

EMPTY=.45; STEPS=8.; PART=.15; CARD=.19; TOKEN=6.3; FAR=7.; SHARE=.72
def near(n): return [(n[0]+d[0],n[1]+d[1]) for d in STEP]
def cells(im,b,T):
    """Drops places that only show the table and adds tiles whose edges were too weak."""
    h,w=im.shape[:2]; Hi=np.linalg.inv(b['H']); C={n:t for n,t in T.items()}; C.update({n:t for n,t in b['tried'].items() if t[2]}); P={}; g=None; done=set(T)
    for rnd in range(8):      # first everything that looks like a tile, and what lies beside it
        for n in C:
            if n not in P: p=patch(im,Hi,C[n][0],b['p']); P[n]=(p,lab(p)[RING])
        N=list(C); L=np.stack([P[n][1] for n in N]); e=np.array([C[n][1].sum() for n in N]); old=np.array([n in T for n in N]); t=tableness(L,~old)
        if g is None: g=light(L[old&(t<EMPTY)] if (old&(t<EMPTY)).any() else L)
        H,v,m=decide(terrain(L,g,False)); ok=(t<EMPTY)&np.where(old,v>-.6,(v>.2)&(m>.3)&((e>1.5)|(t<.05)&(v>.6)))
        K={n for n,x in zip(N,ok) if x}; new=K-done; done|=new
        for n in new:
            for q,d in zip(near(n),STEP):
                if q in C: continue
                c=C[n][0]+centre(d[0],d[1],b['p'])
                if not shown(Hi,c,b['p'],w,h): continue
                c2,s=place(b['q'],b['g'],b['wt'],c,b['p']); C[q]=(c2,s,True)
        if len(C)==len(N): break
    for n in [n for n in K if n in T]:      # a gap between tiles borrows their edges, but looks the same inside and outside; so does the part of a place that a card only touches, which also lacks the edges of a tile
        f=[s for s,q in enumerate(near(n)) if q not in K]; q=lab(P[n][0],.8)
        d=[np.linalg.norm(np.median(q[SEC[s]],0)-np.median(q[OUT[s]],0)) for s in f]
        x=t[N.index(n)]*(1-float(np.mean(T[n][1][f]))) if f else 0.
        if x>CARD or len(f)>1 and (np.mean(T[n][1][f])<.06 or max(d)<4 or min(d)<4 and t[N.index(n)]>PART): K.remove(n)
    bare=common(key(L[~ok]),.002) if (~ok).any() else np.zeros(19800,bool); more=True
    while more:      # then a tile found by its colours alone must end where the table begins, with a change of colour
        more=False
        for n in [n for n in K if n not in T]:
            f=[s for s,q in enumerate(near(n)) if q not in K]; q=lab(P[n][0],.8); l=key(q)
            if not f: continue
            d=min(np.linalg.norm(np.median(q[SEC[s]],0)-np.median(q[OUT[s]],0)) for s in f); step=d>10 and t[N.index(n)]<.1      # a clear step in colour on every side is as good as an edge
            if d<STEPS or not step and np.mean(C[n][1][f])<(.1 if C[n][1].sum()>1.5 else .02) or sorted(bare[l[OUT[s]]].mean() for s in f)[int(len(f)>2)]<(.35 if step else .5): K.remove(n); more=True
    left=set(K); best=set()                      # all tiles of one player hang together
    while left:
        s=[left.pop()]; grp=set(s)
        while s:
            for q in near(s.pop()):
                if q in left: left.remove(q); grp.add(q); s.append(q)
        if len(grp)>len(best): best=grp
    I={n:i for i,n in enumerate(N)}; return [(n,C[n][0],H[I[n]],float(v[I[n]]),float(m[I[n]]),P[n][0]) for n in sorted(best)],Hi,dict(light=g,bare=bare,seen={n:float(x) for n,x in zip(N,t)})
def seen(b,T):
    """The view as a matrix from places in tiles to the picture."""
    k=b.get('seed') or max(T,key=lambda t:T[t][1].sum()); c=T[k][0]-centre(k[0],k[1],b['p']); return np.linalg.inv(b['H'])@np.array([[b['p'],0,c[0]],[0,b['p'],c[1]],[0,0,1.]])
def known(im,A):
    """The picture under a view known beforehand."""
    H=np.linalg.inv(A); h,w=im.shape[:2]; H=H/(H[2]@[w/2,h/2,1]); S=segments(im)
    if not len(S): return None
    q,g,wt=points(S,H); return dict(H=H,p=1.,o=np.zeros(2),q=q,g=g,wt=wt,S=S,v=(0,0))
def read(im,view=None,tiles=None):
    """Every tile: place in the grid, terrain of its six sides, its token, and where that is in the photo (shares of its size)."""
    global F
    f=W/max(im.shape[:2]); im=fit(im); h,w=im.shape[:2]; b,T=find(im); A,Hi,g=cells(im,b,T) if len(T)>3 else ([],0,0)
    if len(A)<FEW:      # perhaps the lens is a longer one: with few tiles the view cannot be corrected from their sides
        for F in LONG:
            b2,T=find(im); Z=cells(im,b2,T) if len(T)>3 else ([],0,0)
            if len(Z[0])>len(A): b=b2; A,Hi,g=Z
        F=LENS
    if view is not None and len(A)<len(tiles or ()):      # the preview saw more
        b2,T=find(im,known(im,np.diag([f,f,1.])@view),tiles); Z=cells(im,b2,T) if len(T)>3 else ([],0,0)
        if len(Z[0])>len(A): b=b2; A,Hi,g=Z
    if len(A)<4: return dict(found=False,tiles=[])
    out,more=judged(im,b,A,w,h)
    if more: out=judged(im,b,A+more,w,h,{a[0] for a in more})[0]
    return dict(found=len(out)>=4,tiles=out)

ALIKE=4.; APART=12.
def lost(im,b,A,at,look):
    """Places beside the tiles that were given up for one weak clue, but whose colours are those of a terrain of this photo and end with a clear step on every outer side."""
    on=dict(zip([a[0] for a in A],at)); Hi=np.linalg.inv(b['H']); m,V,l=look; h,w=im.shape[:2]; out=[]
    for q in {q for n in on for q in near(n)}-set(on):
        c=np.mean([on[n]+centre(q[0]-n[0],q[1]-n[1],1.) for n in near(q) if n in on],0); free=[s for s,n in enumerate(near(q)) if n not in on]; c=place(b['q'],b['g'],b['wt'],c,1.)[0]
        if not free or not shown(Hi,c,1.,w,h) or min(np.hypot(*(c-x)) for x in at)<.7: continue
        p=patch(im,Hi,c,1.); e=lab(p,.8)
        if min(np.linalg.norm(np.median(e[SEC[s]],0)-np.median(e[OUT[s]],0)) for s in free)<APART: continue
        y=tone(OUTER@cv.GaussianBlur(p,(0,0),.8)[RING].astype(np.float32)/OUTER.sum(1)[:,None]); f=fits(y,m[:5],V[:5],l)
        if max(f[np.arange(6),t].mean() for t in HYP)>ALIKE: out.append((q,proj(Hi,c[None])[0]))
    return out

def judged(im,b,A,w,h,found=()):
    """Exact outlines, tokens and terrain of these tiles, and places where another one was overlooked. found: tiles that such a look has added."""
    old=b['H']; b,at,turn=exact(b,[a[1] for a in A],w,h,im,[(i,b['turned'][a[0]]) for i,a in enumerate(A) if a[0] in b['turned']]); on={a[0] for a in A}; own=set()
    for i,(a,c) in enumerate(zip(A,at)):
        f=[s for s,q in enumerate(near(a[0])) if q not in on]; z=alone(b,c) if len(f)>1 and turn[i]**2<.01 and np.mean(place(b['q'],b['g'],b['wt'],c,1.)[1][f])<.2 else None
        if z: at[i],turn[i]=z; own.add(a[0])
    def bare(a,c): f=[s for s,q in enumerate(near(a[0])) if q not in on]; return a[0] not in own and len(f)>1 and np.mean(place(b['q'],b['g'],b['wt'],c,1.)[1][f])<.06      # a gap may have borrowed edges before the outlines were exact
    k=[i for i,(a,c) in enumerate(zip(A,at)) if a[0] in found or not bare(a,c)]; A,at,turn=[A[i] for i in k],at[k],turn[k]; Hi=np.linalg.inv(b['H']); A=[(a[0],c,*a[2:5],patch(im,Hi,c,1.,turn=t)) for a,c,t in zip(A,at,turn)]; axes=[turned(t) for t in turn]
    D=[disc(a[5]) for a in A]; E=[whole(im,Hi,at[i],turn[i],d[1]) if d[0]>TOKEN-2.5 else 0 for i,d in enumerate(D)]
    for i,d in enumerate(D):      # a token whose side or shadow has its colour is first seen a little beside its place
        if d[0]>TOKEN and 4<E[i]<11:
            e,q=max((whole(im,Hi,at[i],turn[i],(d[1][0]+x,d[1][1]+y)),(d[1][0]+x,d[1][1]+y)) for x in (-.16,-.08,0,.08,.16) for y in (-.16,-.08,0,.08,.16))
            if e>AWAY: E[i]=e; D[i]=(d[0],q,*d[2:])
    put={i:at[i]+axes[i]@d[1] for i,d in enumerate(D) if E[i]>(WHOLE if d[0]>TOKEN else SURE-d[0])}; good={i:D[i][0]-TOKEN>2.5 for i in put}
    def missed(look,reach):
        """Looks again on the tiles without a token; a token belongs to the tile it lies nearest to."""
        for i in range(len(A)):
            if i in put: continue
            c=at[i]; d=look(patch(im,Hi,c,1.,2.,turn[i]),reach,[(t-c)@axes[i] for t in put.values() if np.hypot(*(t-c))<1.3])
            if d and min(range(len(A)),key=lambda j:np.hypot(*(at[j]-c-axes[i]@d[1]))+(j in put))==i and whole(im,Hi,c,turn[i],d[1])>(AWAY if np.hypot(*d[1])>.3 else WHOLE): D[i]=d; put[i]=c+axes[i]@d[1]; good[i]=True
    soft=cv.GaussianBlur(im,(0,0),.5); votes=lambda s: drawn([unroll(soft,Hi,put[i],1.) for i in s])
    if put:      # tokens look alike within one photo: those already found show the colours to look for
        s=list(put); C=np.array([D[i][3] for i in s]); kd=animals(C,votes(s))[0]; cols=[np.median(C[kd==t],0) for t in np.unique(kd)]
        same=lambda p,reach,taken:(lambda d:d if d and d[0]>SHARE else None)(alike(p,cols,reach,taken))
        missed(same,.3); missed(same,.56)
    missed(lambda p,reach,taken:(lambda d:d if d and d[0]>FAR and (((d[3]-PRO)*[.045,.075,.06])**2).sum(1).min()<1 else None)(disc(p,reach,taken)),.56)      # a token pushed far off the middle of its tile
    on=sorted(put); coins=(np.array([D[i][3] for i in on]),votes(on)) if on else (); off=[i for i in range(len(A)) if i not in put]; kind,sure=[],[]; K={}; rank={}; out=[]
    if on:
        for i in off: put[i]=at[i]+axes[i]@D[i][1]      # where a token would lie, only to say which one it might be
        kind,sure,*z=animals(*coins,[D[i][3] for i in off],votes(off) if off else ()); K=dict(zip(on,zip(kind,sure))); rank=dict(zip(on+off,z[0]+z[1]))
        for i in off: del put[i]
    U=[under([(t-c)@o for t in put.values() if np.hypot(*(t-c))<1.1],[((t-c)@o,turn[j]-turn[i]) for j,t in enumerate(at) if j!=i and np.hypot(*(t-c))<1.2]) for i,(c,o) in enumerate(zip(at,axes))]; U=[u|beyond(im,Hi,c,t) for u,c,t in zip(U,at,turn)]; Z=np.stack([printed(a[5],u) for a,u in zip(A,U)]); J=np.stack([across(a[5],u) for a,u in zip(A,U)]); g,alt=lamp(np.stack([a[5][RING] for a in A]),Z,*(coins or ((),())),J)
    S,M,O=map(list,zip(*(land(a[5],g,*q) for a,*q in zip(A,U,Z,J)))); S,M,odd,lands,look=kin([a[5] for a in A],U,S,M,O,coins[0] if coins else (),kind)
    for i,(n,c,s,v,m,p) in enumerate(A):
        s,m=S[i],M[i]
        q=proj(Hi,np.vstack([c+HEX@axes[i].T,c[None],(c+axes[i]@D[i][1])[None]]))/[w,h]; k=K.get(i)
        out.append(dict(lands=lands[i],kinds=rank.get(i,''),at=[int(n[0]),int(n[1])],sides=''.join('mfpwr'[x] for x in s),token='bexsh'[int(k[0])] if k else '',doubt=bool(n in found or m<.6 or i in odd or (alt[:,i]!=s).any(1).mean()>OTHER),unsure=bool((k and (not good[i] or k[1]<4)) or (not k and E[i]>WHOLE-1)),hex=q[:6].round(5).tolist(),mid=q[7 if k else 6].round(5).tolist()))
    return out,[] if found else [(q,proj(old,x[None])[0],None,0.,0.) for q,x in lost(im,b,A,at,look)]
def ask(px,w,h,pose=''):
    """For the app: a picture as red, green, blue, alpha bytes."""
    a=np.frombuffer(px.to_bytes() if hasattr(px,'to_bytes') else bytes(px),np.uint8).reshape(h,w,4); v=json.loads(pose) if pose else []; return json.dumps(read(a[...,2::-1].copy(),np.array(v[1],float) if v else None,{(int(i),int(j)):np.array([x,y]) for i,j,x,y in v[2]} if len(v)>2 else None))
