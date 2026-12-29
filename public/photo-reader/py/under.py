"""How many discs lie under a top that has been found? Six ways without colour, asked disc by disc: is there one more, or the board?
The side is taken as one piece: the lines where discs meet are not asked (no gain, and a disc that slid aside shows a line too many).
`Layers.height` is called by frontwalk once a top is settled. Weights (numbers only) come from layers.bin."""
import io

import cv2
import numpy as np
import wholeboard as W

AW, BH, EW = 56, 20, 25
WEIGHTS = None


def load(buf):
    """The learned weights, one set."""
    global WEIGHTS
    z = np.load(io.BytesIO(bytes(buf.to_py() if hasattr(buf, 'to_py') else buf)))
    WEIGHTS = {n: tuple(z['%d_%d' % (k, j)] for j in range(4)) for k, n in enumerate(LEARNED + ['all'])}
    m, d, w, sd = WEIGHTS['all']
    use = [n in WAYS for n in LEARNED]
    WEIGHTS['all'] = m[use], d[use], np.r_[w[:-1][use] * w[:-1].sum() / w[:-1][use].sum(), w[-1]], sd      # the others speak as loudly as all did


def hog(p,see,eps,N=9,c=8):
    n=p.shape[0];y=np.gradient(p.astype('f'),axis=1);x=np.gradient(p.astype('f'),axis=2);e=see.astype('f');e=np.minimum.reduce([e,np.roll(e,1,1),np.roll(e,-1,1),np.roll(e,1,2),np.roll(e,-1,2)])
    m=np.hypot(x,y)*e;t=(np.arctan2(y,x)%np.pi)/np.pi*N-.5;i=np.floor(t).astype(int);f=t-i;H,L=p.shape[1]//c,p.shape[2]//c;o=np.zeros((n,H,L,N),'f')
    sh=lambda a:a[:,:H*c,:L*c].reshape(n,H,c,L,c).sum((2,4))
    for b in range(N):o[...,b]=sh(m*((i%N==b)*(1-f)+((i+1)%N==b)*f))
    B=np.concatenate([o[:,:-1,:-1],o[:,:-1,1:],o[:,1:,:-1],o[:,1:,1:]],-1);B=np.minimum(B/(np.sqrt((B**2).sum(-1,keepdims=True))+eps),.2);return (B/(np.sqrt((B**2).sum(-1,keepdims=True))+.1)).reshape(n,-1)


def same(s,i,ring,h):
    """The photo ring as a top of height h: place and radii on that plane."""
    b=W.proj(np.linalg.inv(s.v.T0[h]),ring)-s.G[i]; at=b.mean(0); d=b-at; t=np.arctan2(d[:,1],d[:,0])%(2*np.pi); o=np.argsort(t); r=np.linalg.norm(d,axis=1)
    return at,np.interp(np.arange(90)*np.pi/45,np.r_[t[o][-1]-2*np.pi,t[o],t[o][0]+2*np.pi],np.r_[r[o][-1],r[o],r[o][0]])


def cut(s,i,k,at,rad):
    v=s.v; G=s.G[i]+at
    if not hasattr(v,'soft'): v.soft={}
    m=W.proj(v.T0[1],s.G[i]+W.ring(90)*W.RADIUS); q=round(max(.45*np.ptp(m[:,0])/36,.3),1)
    if q not in v.soft:     # the whole picture is prepared once, not for every question
        img=np.clip(v.image,0,255).astype('f'); v.soft[q]=cv2.GaussianBlur(img,(0,0),q) if q>.5 else img
    img=v.soft[q]
    u=s.up(i,k); R=np.array([[-u[1],u[0]],[u[0],u[1]]]); a=W.proj(v.T0[k],G+np.array([[0,0],R[0]*.1])); R[0]*=np.sign((a[1]-a[0])[0]) or 1
    w=np.linspace(-1,1,AW)*1.35; e=np.stack([np.sin(w),-np.cos(w)],1); y=e[:,:1]*R[0]+e[:,1:]*R[1]; t=np.arctan2(y[:,1],y[:,0])%(2*np.pi); y=y*np.interp(t,np.arange(91)*np.pi/45,np.r_[rad,rad[0]])[:,None]
    L=[W.proj(v.T0[l],G+y) for l in(2,1,0)]; L.append(2*L[2]-L[1])
    f=(np.arange(BH)+.5)[:,None,None]/BH; p=np.concatenate([L[b]+(L[b+1]-L[b])*f for b in range(3)])
    ask=lambda p:(cv2.remap(img,p[...,0].astype('f'),p[...,1].astype('f'),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).astype('f2'),np.asarray(s.clear(p.reshape(-1,2))).reshape(p.shape[:2]))
    P,V=ask(p)
    full=[W.proj(v.T0[l],G+s.u*rad[:,None]) for l in(2,1,0)]; d=full[2].mean(0)-full[1].mean(0); n=np.array([-d[1],d[0]])/np.linalg.norm(d); wide=np.ptp(full[1]@n); E=[]
    for sg in(-1,1):
        z=[r[np.argmax(sg*(r@n))] for r in full]; z.append(2*z[2]-z[1]); o=np.linspace(-.14,.14,EW)[None,:,None]*wide*sg*n
        E.append(ask(np.concatenate([z[b]+(z[b+1]-z[b])*f for b in range(3)])+o))
    # printed cell lines inside the place of disc k
    mask=np.zeros(v.image.shape[:2],'u1'); hull=lambda *r:cv2.convexHull(np.rint(np.vstack(r)).astype('i')); cv2.fillConvexPoly(mask,hull(full[1],full[2]),1); cv2.fillConvexPoly(mask,hull(full[0],full[1]),0)
    H=W.HEX if hasattr(W,'HEX') else None; g=[]
    if H is not None:
        h=np.asarray(H,float); h=np.vstack([h,h[:1]])
        for a,b in zip(h[:-1],h[1:]):
            c=a+(b-a)*np.linspace(.08,.92,15)[:,None]; nn=np.array([-(b-a)[1],(b-a)[0]])/np.linalg.norm(b-a)
            x=W.proj(v.T0[0],s.G[i]+(c[:,None]+nn*np.linspace(-.09,.09,19)[None,:,None]).reshape(-1,2)).reshape(15,19,2); mid=np.rint(x[:,9]).astype(int); ok=(mid>=0).all(1)&(mid[:,0]<mask.shape[1])&(mid[:,1]<mask.shape[0]); ok[ok]=mask[mid[ok,1],mid[ok,0]]>0; ok&=np.asarray(s.clear(x[:,9]))
            if ok.any(): g.append(ask(x[ok])[0])
    return P,V,E,(np.concatenate(g) if g else np.zeros((0,19,3),'f2')),float(np.linalg.norm(d)/wide)


LEARNED=['edges in the strip','line under each disc','outer edges, directions','steps of light','light round the disc','roughness','printed cell line']
WAYS=[n for n in LEARNED if n!='line under each disc']
g_=np.float32([.114,.587,.299])
def mean(a,v,ax): return np.where(v.sum(ax)>0,(a*v).sum(ax)/np.maximum(v.sum(ax),1),0)
def ways(C,floor):
    """C: list of cuts (bandset.cut) of one photo"""
    n=len(C); f=np.float32(floor)@g_; f=np.broadcast_to(np.asarray(f,'f'),(n,)); V=np.stack([c[1] for c in C]); G=np.stack([c[0] for c in C]).astype('f')@g_/f[:,None,None]
    E=np.stack([[e[0] for e in c[2]] for c in C]).astype('f')@g_/f[:,None,None,None]; Ev=np.stack([[e[1] for e in c[2]] for c in C]); LG=np.log(np.maximum(G,0)+.03); F={}
    F[LEARNED[0]]=hog(LG,V,.5)
    LE=np.log(np.maximum(E,0)+.03); F[LEARNED[2]]=np.concatenate([hog(LE[:,s],Ev[:,s],.5) for s in(0,1)],1)
    az=lambda b:np.stack([mean(LG[:,b*20+3:b*20+17,c*7:c*7+7],V[:,b*20+3:b*20+17,c*7:c*7+7],(1,2)) for c in range(8)],1); A=[az(b) for b in(0,1,2)]; cen=lambda a:a-a.mean(1,keepdims=True)
    F[LEARNED[3]]=np.c_[A[1]-A[0],A[2]-A[1],A[1]]
    F[LEARNED[4]]=np.c_[cen(A[1]),cen(A[1])-cen(A[0]),cen(A[2]),np.abs(cen(A[1])-cen(A[0])).mean(1),np.abs(cen(A[1])-cen(A[2])).mean(1)]
    hf=G-np.stack([cv2.GaussianBlur(g,(0,0),1.5) for g in G]); rel=lambda b:np.log(np.sqrt(mean(hf[:,b*20+3:b*20+17]**2,V[:,b*20+3:b*20+17],(1,2)))/np.maximum(mean(G[:,b*20+3:b*20+17],V[:,b*20+3:b*20+17],(1,2)),.03)+.002)
    F[LEARNED[5]]=np.stack([rel(0),rel(1),rel(2),rel(1)-rel(0),rel(1)-rel(2)],1); g=np.zeros((n,8),'f')
    for i,c in enumerate(C):
        if len(c[3]):
            z=np.log(c[3].astype('f')@g_/f[i]+.03); m=np.median(z,0); g[i]=[1,np.ptp(m),abs(np.diff(m)).max(),abs(m[8:11].mean()-m[:4].mean()),abs(m[8:11].mean()-m[-4:].mean()),abs(m[:4].mean()-m[-4:].mean()),np.median(np.ptp(z,1)),len(z)/60]
    F[LEARNED[6]]=g; return F


class Layers:
    def __init__(s, w, k=.45, near=1., least=.11):
        s.w, s.k, s.near, s.least = w, k, near, least

    def says(s, C, floor):
        F, a = ways(C, floor), []
        for nm in WAYS:
            m, d, w, sd = s.w[nm]
            X = F[nm]
            X = (X - m) / d if X.shape[1] < 200 else X
            a.append(np.clip((X @ w[:-1] + w[-1]) / sd, -2.5, 2.5))
        m, d, w, _ = s.w['all']
        return (np.stack(a, 1) - m) / d @ w[:-1] + w[-1]

    def height(s, walk, i, h, at, rad):
        """The height, if what lies under this rim says otherwise than the marks, and the marks leave it open. What was found is kept in walk.under for reading two photos together."""
        if not hasattr(walk, 'long'):       # how long one disc looks, in disc widths; under about .11 (15 degrees from straight down) there is no side to look at
            a = [[W.proj(walk.v.T0[l], q + walk.u * W.RADIUS) for l in (0, 1)] for q in walk.G]
            walk.long = float(np.median([np.linalg.norm(b.mean(0) - c.mean(0)) / np.ptp(c[:, 0]) for c, b in a]))
        if walk.long < s.least:
            return h, at, rad
        g = np.array(walk.score[i][1:], float)
        if walk.o.get('one_rim'):
            walk.score[i][1:] = g = s.one_rim(walk, i, h, at, rad, g)
        near = (g > -90) & (g > g[h - 1] - s.near) & (abs(np.arange(4) - (h - 1)) <= 1)     # one disc more or less at most
        if not s.always and (g[h - 1] <= -90 or near.sum() < 2):
            return h, at, rad
        ring = W.proj(walk.v.T0[h], walk.G[i] + at + walk.u * rad[:, None])
        P = {k: same(walk, i, ring, k) for k in (1, 2, 3, 4)}
        z = np.clip(s.says([cut(walk, i, k, *P[k]) for k in (2, 3, 4)], walk.v.floor_bgr), -1, 1)
        e = s.k * np.r_[0, np.cumsum(z)]
        walk.under[i] = e, near
        if g[h - 1] <= -90 or near.sum() < 2:
            return h, at, rad
        n = int(np.where(near, g + e, -99).argmax()) + 1
        return (h, at, rad) if n == h else (n,) + tuple(P[n])

    def one_rim(s, walk, i, h, at, rad, g):
        """The marks of every height for this very rim. Those of the walk belong to the best circle of each height, and those are not the same top."""
        ring = W.proj(walk.v.T0[h], walk.G[i] + at + walk.u * rad[:, None])
        rows = [walk.f.row(i, k, same(walk, i, ring, k)[0]) for k in (1, 2, 3, 4)]
        side = np.concatenate([q for r in rows for q in r[2][2:]])
        if walk.free[side].mean() < .05:    # everything under the rim is hidden: there is no side to compare
            return g
        kept, walk.pairs = walk.pairs, None
        base, size = walk.weigh(i, rows, walk.expected(i), True)[:2]
        walk.pairs = kept
        m = np.asarray(base + walk.o['size'] * size, float)
        return m + (g[h - 1] if g[h - 1] > -90 else g.max()) - m[h - 1]

    always = False
