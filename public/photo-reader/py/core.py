"""Photo to board reading, from numbers only. Runs in the browser through Pyodide."""
import json,time,types
import numpy as np, cv2 as cv
import harmonies_detector as m, harmonies_geometry as geo, harmonies_forward_probe as fp, harmonies_grid_probe as gp, harmonies_two_stage as two, harmonies_point_light as pl
from harmonies_geometry import print_contour
cv.setNumThreads(1)
WX,WY=7.0,7.0
X0=Y0=0.
TT=np.linspace(-.21,.21,15)
class least_squares:
    """Small damped Gauss-Newton with Cauchy / soft-L1 weights."""
    def __init__(self,f,t,loss='cauchy',f_scale=1.,x_scale=None):
        rho=(lambda r:np.log1p((r/f_scale)**2).sum()) if loss=='cauchy' else (lambda r:2*(np.sqrt(1+(r/f_scale)**2)-1).sum())
        wt=(lambda r:1/(1+(r/f_scale)**2)) if loss=='cauchy' else (lambda r:1/np.sqrt(1+(r/f_scale)**2))
        t=np.array(t,float);r=f(t).ravel();lam=1e-4;h=1e-7
        for _ in range(40):
            J=np.stack([(f(t+h*e_).ravel()-r)/h for e_ in np.eye(len(t))],1);w=wt(r);A=J.T@(w[:,None]*J);b=-J.T@(w*r);ok=False
            for _ in range(8):
                d=np.linalg.solve(A+lam*np.diag(np.diag(A)+1e-12),b);r2=f(t+d).ravel()
                if np.isfinite(r2).all() and rho(r2)<rho(r):ok=True;break
                lam*=10
            if not ok:break
            g=rho(r)-rho(r2);t=t+d;r=r2;lam=max(lam/10,1e-9)
            if g<1e-7*rho(r):break
        self.x=t
def sift(c,mask,p):
    x=m.s.detect(c,mask)
    x=[k for k in x if k.size<p*.6]
    for k in x:k.angle=0.
    x,d=m.s.compute(c,x);d=np.sqrt(d/(d.sum(1,keepdims=True)+1e-8))
    return np.array([k.pt for k in x]),np.array([k.size for k in x]),d
def canvas(im,H,p):
    A=np.array([[p,0,-X0*p],[0,p,-Y0*p],[0,0,1.]]);return cv.warpPerspective(im,A@np.linalg.inv(H),(int(WX*p),int(WY*p)),flags=cv.INTER_LINEAR,borderMode=cv.BORDER_CONSTANT)
def region(x,p,shape):
    "where to look: discs round the reference points, drawn from their coordinates"
    q=np.zeros(shape,'u1')
    for a,b in np.rint(x).astype(int):cv.circle(q,(int(a),int(b)),max(2,int(p*.2)),255,-1)
    return q
def dots(a,b):
    "a@b.T; in a browser this way is several times quicker"
    a=np.ascontiguousarray(a,'f');b=np.ascontiguousarray(b,'f')
    return np.concatenate([np.einsum('ik,jk->ij',a,b[i:i+256]) for i in range(0,max(len(b),1),256)],1)
def feat_pairs(g,H,gate,ps,F):
    out=[]
    for p in ps:
        c=canvas(g,H,p)
        for R in F:
            x,sx,d=R[p];y,sy,q=sift(c,region(x,p,c.shape[:2]),p)
            if len(y)<2:continue
            S=dots(d,q);S=np.where((d2(x,y)<(gate*p)**2)&(np.abs(np.log(sx[:,None]/sy[None]))<.5),S,-1);i=S.argmax(1);r=np.arange(len(x));b=S[r,i];k=np.flatnonzero(b>.8);ik=i[k];b2=np.where(d2(y[ik],y)>16,S[k],-1).max(1)
            ok=k[(np.sqrt(np.maximum(2-2*b[k],0))<.9*np.sqrt(np.maximum(2-2*b2,1e-9)))&(S[:,ik].argmax(0)==k)];out.append(np.c_[x[ok]/p+[X0,Y0],m.project(H,y[i[ok]]/p+[X0,Y0])])
    return np.vstack(out) if out else np.zeros((0,4))
def d2(a,b):
    a=a.astype('f');b=b.astype('f');return np.maximum((a*a).sum(1)[:,None]+(b*b).sum(1)[None]-2*a@b.T,0)
def fit(z,H,shape,k1=False,bal=False):
    """Cauchy fit in local board units (pitch), so near and far artwork count alike."""
    c=np.array([shape[1],shape[0]])/2;N=c.max()
    w=np.ones(len(z))
    if bal:
        q=np.floor(z[:,:2]/.5).astype(int);_,iv,ct=np.unique(q,axis=0,return_inverse=True,return_counts=True);w=1/np.sqrt(ct[iv.ravel()])
        w/=w.mean()
    Hi=np.linalg.inv(H)
    def und(v,k):
        d=(v-c)/N;return c+d*(1+k*(d**2).sum(1,keepdims=True))*N
    def res(t):
        A=np.linalg.inv(H@(np.eye(3)+np.r_[t[:8],0].reshape(3,3)));return (m.project(A,und(z[:,2:],t[8] if k1 else 0))-z[:,:2])*w[:,None]
    r=res(np.zeros(9));sc=max(1.48*np.median(np.abs(r)),.004)
    t=np.zeros(9 if k1 else 8)
    for _ in range(3):
        t=least_squares(res,t,loss='cauchy',f_scale=sc,x_scale='jac').x;sc=max(1.48*np.median(np.abs(res(t))),.003)
    K=H@(np.eye(3)+np.r_[t[:8],0].reshape(3,3))
    if not k1:return K
    def f(x): # distorted image position: invert und by fixed point
        u=(m.project(K,x)-c)/N;d=u.copy()
        for _ in range(10):d=u/(1+t[8]*(d**2).sum(1,keepdims=True))
        return c+d*N
    return f
def ok_pose(H,g,shape):
    den=(np.c_[g,np.ones(len(g))]@np.asarray(H)[2]);p=m.project(H,g);h,w=shape;hull=cv.convexHull(g.astype('f'))[:,0]
    if den.min()*den.max()<=0:return False
    A=cv.contourArea(m.project(H,hull).astype('f'),oriented=True)*np.sign(cv.contourArea(hull,oriented=True))
    return A>.012*w*h and p.min()>-.02*w and np.all(p<np.array([w,h])+.02*w)
def refine(g,H,G,gates,ps=(120,60)):
    K=H;q=None
    for gate in gates:
        q=pairs(g,K,gate,ps)
        if len(q)<20:return None
        K=fit(q,K,g.shape,bal=True)
        if not ok_pose(K,G,g.shape):return None
    r=np.linalg.norm(m.project(np.linalg.inv(K),q[:,2:])-q[:,:2],axis=1)
    return K,len(np.unique(np.floor(q[r<.03,:2]/.25),axis=0)),len(q)
SEEN={}
def spots(g,f):
    "features of the picture at one size, kept for the other side of the board"
    if SEEN.get('g') is not g:SEEN.clear();SEEN['g']=g
    if f not in SEEN:SEEN[f]=m.feat(cv.resize(g,None,fx=f,fy=f,interpolation=cv.INTER_AREA))
    return SEEN[f]
def search(s,g,V,fs):
    G=GRID[s];rows=[];hyp=[]
    for f in fs:
        x,d=spots(g,f)
        if d is None:continue
        E=np.vstack([q for y,q in V]).astype('f');Y=np.vstack([y for y,q in V]);S=dots(d,E).T;r=np.arange(len(S));i1=S.argmax(1);b1=S[r,i1].copy();S[r,i1]=-1;b2=S.max(1)
        k=np.sqrt(np.maximum(2-2*b1,0)/np.maximum(2-2*b2,1e-9))<.86;o=np.r_[0,np.cumsum([len(y) for y,q in V])]
        for a,b in zip(o[:-1],o[1:]):
            w=np.flatnonzero(k[a:b])+a;z=np.c_[Y[w],x[i1[w]]/f];rows.append(z)
            if len(z)<8:continue
            H,n=cv.findHomography(z[:,:2],z[:,2:],cv.USAC_MAGSAC,4,maxIters=5000)
            if H is not None and n.sum()>=7 and np.min(np.ptp(z[n.ravel()>0,:2],axis=0))>=2 and ok_pose(H,G,g.shape):hyp.append(H)
    if not hyp:return []
    z=np.vstack(rows);sup=lambda H:len(np.unique(np.rint(z[np.linalg.norm(m.project(H,z[:,:2])-z[:,2:],axis=1)<4,:2]/.06),axis=0))
    out=[]
    for h in sorted(hyp,key=lambda h:-sup(h)):
        if all(np.linalg.norm(m.project(h,G)-m.project(o,G),axis=1).mean()>.08*np.linalg.norm(np.subtract(*m.project(h,G[:2]))) for o in out):out.append(h)
    return out[:3]
def quick(s,g,cfg,fs=(.5,),gates=(.2,.12),last=((.08,(80,)),),TH=60,vs=None):
    V=prepare(s,cfg);V=V if vs is None else [v for i,v in enumerate(V) if i%13 in vs];best=None
    for h in search(s,g,V,fs):
        r=refine(g,h,GRID[s],gates,(60,))
        if r and (best is None or r[1]>best[1]):best=r
        if best and best[1]>=TH:break
    if best is None:return None,0,0
    K,a=best[:2];b=0
    for gate,ps in last:
        r=refine(g,K,GRID[s],(gate,),ps)
        if r:K,b=r[:2]
    return K,a,b
def edges_of(G):
    no=np.tile(geo.unit(6)[:,::-1],(len(G),1));ou,fi,se=geo.grid_edge_pairs(G,no);ce=np.repeat(G,6,axis=0);cc=print_contour(ce,no,TT);pp=cc.copy();pp[fi]=(cc[fi]+cc[se,::-1])/2
    us=np.r_[ou,fi];return pp[us],no[us],len(ou)
def visib(H,G,P,N,no):
    nn=np.tile(geo.unit(6)[:,::-1],(len(G),1));ou,fi,se=geo.grid_edge_pairs(G,nn);v=geo.edge_visibility(H,G,print_contour(np.repeat(G,6,axis=0),nn,TT),nn).mean(1)
    return np.r_[v[ou],np.minimum(v[fi],v[se])]
def measure(blur,H,P,N,no,span,width):
    """signed offset (pitch) of the printed edge along each normal; outer = bright-to-dark step, shared = dark seam"""
    off=np.arange(-span-3*width,span+3*width+1e-9,.01);n=len(off);uv=m.project(H,(P[:,:,None]+off[None,None,:,None]*N[:,None,None]).reshape(-1,2)).astype('f')
    v=cv.remap(blur,uv.reshape(len(P),-1,2),None,cv.INTER_LINEAR,borderMode=cv.BORDER_REPLICATE).reshape(len(P),P.shape[1],n,3).astype('f');k=round(width/.01);g=v.mean(-1);lo=v.min(-1);sp=np.ptp(v,axis=-1)
    pale=1/(1+np.exp((105-lo)/16))/(1+np.exp((sp-52)/10));i=np.arange(2*k,n-2*k);a,b=g[:,:,i-k],g[:,:,i+k];s=np.empty(a.shape,'f')
    s[:no]=(np.maximum(a-b,0)*pale[:,:,i-k])[:no];s[no:]=(np.maximum(np.minimum(a,b)-g[:,:,i],0)*np.minimum(pale[:,:,i-k],pale[:,:,i+k]))[no:]
    t=s.mean(1);ok=np.abs(off[i])<=span;t=t[:,ok];o=off[i][ok];j=t.argmax(1);r=np.arange(len(t));pk=t[r,j];inn=(j>0)&(j<len(o)-1);jj=np.clip(j,1,len(o)-2);l,c,h=t[r,jj-1],t[r,jj],t[r,jj+1];d=o[jj]+.005*(l-h)/(l-2*c+h-1e-6)
    m2=np.where(np.abs(o[None]-o[j][:,None])>.05,t,0).max(1);return d,np.where(inn&(pk>4),np.clip((pk-4)/12,0,1)*np.clip(2-2*m2/np.maximum(pk,1e-6),0,1),0)
def solve(color,g,K,G,art=True,aw=.35):
    P,N,no=edges_of(G);H=K/K[2,2];vis=visib(K,G,P,N,no);z=pairs(g,K,.08,(80,)) if art else np.zeros((0,4));info=[]
    if len(z):_,iv,ct=np.unique(np.floor(z[:,:2]/.5).astype(int),axis=0,return_inverse=True,return_counts=True);wz=np.sqrt(1/ct[iv.ravel()])
    for span,width in ((.1,.04),(.07,.03),(.05,.02),(.04,.02)):
        d,w=measure(color,H,P,N,no,span,width);w=w*vis;k=w>.03;pc=P.mean(1);info=(int(k.sum()),float(w.sum()))
        ends=P[k][:,[0,-1]].reshape(-1,2);ne=np.repeat(N[k],2,axis=0);tar=m.project(H,ends+np.repeat(d[k],2)[:,None]*ne);we=np.sqrt(np.repeat(w[k],2)/2)
        def res(t):
            A=np.linalg.inv(H@(np.eye(3)+np.r_[t,0].reshape(3,3)));a=((m.project(A,tar)-ends)*ne).sum(1)*we/.012
            return np.r_[a,((m.project(A,z[:,2:])-z[:,:2])*wz[:,None]).ravel()*aw/.012] if len(z) else a
        if len(z)<8 and k.sum()<8:break
        t=least_squares(res,np.zeros(8),loss='cauchy',f_scale=1.).x;H=H@(np.eye(3)+np.r_[t,0].reshape(3,3))
    return H/H[2,2],info
def prep(raw,color,gray,T,G,diam3):
    if not diam3:
        sm=[];return fp.prepare_at_pose(raw.shape[1],gray,color,T,G,rim_samples=sm),sm
    # evaluate three diameters, fill the two between by averaging
    W=[];DD=[None]
    for d in (.81,.85,.89):
        L=[];m.findstack(gray,T,d,grid=G,collect=lambda i,h,o,w,p:(L.append(w),DD.__setitem__(0,o)));W.append(L)
    av=lambda a,b:[(x+y)/2 for x,y in zip(a,b)];sm=W[0]+av(W[0],W[1])+W[1]+av(W[1],W[2])+W[2]
    r=np.array([w.mean(1) for w in sm]).reshape(5,len(G),len(T)-1,-1);jo=np.array([[gp.local_score(color,T,i,h,grid=G) for h in range(1,5)] for i in range(len(G))]);return (raw.shape[1],color,T,G,r,DD[0],jo),sm
def _patch(mod,name,src):
    d={};exec(src,mod.__dict__,d);setattr(mod,name,d[name])
_patch(m,'findstack',"def findstack(c, T, diam, *, grid=xy, collect=None):\n    im = c.astype(np.float32)\n    smooth = cv.GaussianBlur(im, (0, 0), 1.35)\n    gx = cv.Sobel(smooth, cv.CV_32F, 1, 0, ksize=3) / 8\n    gy = cv.Sobel(smooth, cv.CV_32F, 0, 1, ksize=3) / 8\n\n    def sample(arr, P):\n        return cv.remap(\n            arr,\n            P.astype(np.float32),\n            None,\n            cv.INTER_LINEAR,\n            borderMode=cv.BORDER_REPLICATE,\n        )\n\n    def edge(p, n):\n        a, b = sample(gx, p), sample(gy, p)\n        z = abs(a * n[..., 0] + b * n[..., 1])\n        return (np.minimum(z / 15, 1) * z / (np.hypot(a, b) + 1.5)).astype('f')\n\n    def normals(p):\n        t = np.roll(p, -1, axis=1) - np.roll(p, 1, axis=1)\n        return np.stack([t[..., 1], -t[..., 0]], -1) / np.linalg.norm(\n            t, axis=-1, keepdims=True\n        )\n\n    C = unit(32) * diam / 2\n    D = np.indices((23, 23)).reshape(2, -1).T * 0.02 - 0.22\n    D = D[np.linalg.norm(D, axis=1) < 0.2201]\n    out = []\n    for i, x in enumerate(grid):\n        U = T\n\n        def score(t):\n            p = project(t, x + D[:, None] + C).reshape(len(D), 32, 2)\n            n = normals(p)\n            w = np.maximum.reduce([edge(p + n * r, n) for r in [-1.6, 0, 1.6]])\n\n            return w, p, n\n\n        if collect is not None:\n            for h, t in enumerate(U[1:]):\n                w, p, _ = score(t)\n                collect(i, h, D, w, p)\n            continue\n        top = np.array([score(t)[0].mean(1) for t in U[1:]])\n        pen = 0.035 * (D**2).sum(1) / 0.16**2\n        v = top - pen\n        out.append(\n            [\n                [v[h].max(), *project(U[h + 1], x + D[v[h].argmax()])[0]]\n                for h in range(len(T) - 1)\n            ]\n        )\n    return np.array(out)\n")
_patch(two,'refine','def refine(color, T, grid, B, raw, D, J, match=0.1, *, rim_samples=None, sampling_grid=None,\n           occupancy=None, wall_weight=0., floor_palette=None):\n    """Rescore shortlisted centers before committing to a rim. Return unboosted geometric scores."""\n    anchors = grid if sampling_grid is None else sampling_grid\n    A = B.copy()\n    if rim_samples is not None:\n        masks = np.zeros((len(T) - 1, *color.shape[:2]), np.uint8)\n        penalty = 0.035 * (D**2).sum(1) / 0.16**2\n        evidence = np.zeros((2, *A.shape[:-1]))\n        rings = [m.unit(32) * (0.81 + 0.02 * di) / 2 for di in range(len(A))]\n\n    d = int(B[..., 0].max(2).mean(1).argmax())\n    mask = np.zeros(color.shape[:2], np.uint8)\n    circle = m.unit(48) * (0.81 + 0.02 * d) / 2\n    gradients = hh.side_gradients(color)\n    v = raw[d] - 0.035 * (D**2).sum(1) / 0.16**2\n    for i in np.argsort(-m.project(T[0], grid)[:, 1], kind="stable"):\n        if sampling_grid is not None:\n            # The image lattice stays fixed. Measure displacement from the corrected cell.\n            penalty = .035 * ((D + (anchors[i] - grid[i]))**2).sum(1) / .16**2\n        side = []\n        for j, t in enumerate(T[1:]):\n            if rim_samples is not None:\n                for di, ring in enumerate(rings):\n                    w = rim_samples[(di * len(grid) + i) * (len(T) - 1) + j]\n                    points = m.project(t, anchors[i] + D[:, None, :] + ring).reshape(\n                        len(D), 32, 2\n                    )\n                    support, fraction = visible_support(w, points, masks[j])\n                    candidate = support - penalty\n                    ranking = candidate\n                    if wall_weight:\n                        ids = np.argsort(-candidate, kind="stable")[:64]\n                        bottom = m.project(T[j], anchors[i] + D[ids, None] + ring[::3])\n                        ranking = np.full_like(candidate, -np.inf)\n                        ranking[ids] = candidate[ids] + wall_weight * wall_alignment(\n                            color, mask, points[ids, ::3], bottom.reshape(len(ids), -1, 2),\n                            floor_palette,\n                        )\n                    ix = ranking.argmax()\n                    A[di, i, j] = [candidate[ix], *m.project(t, anchors[i] + D[ix])[0]]\n                    evidence[:, di, i, j] = support[ix], fraction[ix]\n                    if di == d:\n                        v[i, j] = ranking\n                        selected = support, fraction, candidate\n            score = v[i, j]\n            ids = np.argsort(-score, kind="stable")[:32]\n            centers = anchors[i] + D[ids, None, :]\n            front = wp.front_columns(\n                m.project(t, anchors[i] + circle), m.project(T[j], anchors[i] + circle)\n            )\n            best = ids[0]\n            if front.any():\n                ring = circle[front]\n                a = m.project(t, centers + ring).reshape(len(ids), -1, 2)\n                b = m.project(T[j], centers + ring).reshape(a.shape)\n                face = m.project(t, centers + 0.82 * ring).reshape(a.shape)\n                pts = (\n                    a[:, :, None]\n                    + (b - a)[:, :, None]\n                    * np.linspace(0.25, 0.75, 5)[None, None, :, None]\n                )\n                p = (\n                    np.concatenate([face[:, :, None], pts], axis=2)\n                    .astype("f")\n                    .reshape(len(ids), -1, 2)\n                )\n                ok = (\n                    (\n                        cv.remap(\n                            mask,\n                            p,\n                            None,\n                            cv.INTER_NEAREST,\n                            borderMode=cv.BORDER_CONSTANT,\n                            borderValue=1,\n                        )\n                        == 0\n                    )\n                    .reshape(len(ids), -1, 6)\n                    .all(2)\n                )\n                pix = cv.remap(color, p, None, cv.INTER_LINEAR)\n                rgb = pix.reshape(len(ids), -1, 6, 3).astype(float)\n                ratio = np.log((rgb[:, :, 3] + 8) / (rgb[:, :, 0] + 8))\n                diff = np.maximum(ratio.std(2) - 0.25, 0) + np.maximum(\n                    ratio.mean(2) - 0.15, 0\n                )\n                cost = match * (np.minimum(diff, 1) * ok).mean(1)\n                best = ids[(score[ids] - cost).argmax()]\n            if rim_samples is not None:\n                evidence[:, d, i, j] = selected[0][best], selected[1][best]\n            A[d, i, j] = [(selected[2] if rim_samples is not None else score)[best], *m.project(t, anchors[i] + D[best])[0]]\n            c = m.project(np.linalg.inv(t), A[len(A) // 2, i, j, 1:])[0]\n            value = hh.side_support(color, T[: j + 2], c, gradients=gradients)\n            side.append(np.nan if value is None else value)\n        rim = A[:, i, :, 0].mean(0)\n        h = (\n            rim\n            + 0.1 * J[i]\n            - 0.03\n            * np.arange(1, len(T)) ** 2\n            * np.nan_to_num(np.exp(-((np.array(side) / 0.2) ** 2)))\n        ).argmax()\n        if rim[h] * (1 if occupancy is None else occupancy[i]) > 0.26:\n            c = m.project(np.linalg.inv(T[h + 1]), A[d, i, h, 1:])[0]\n            hull = np.vstack([m.project(t, c + circle) for t in (T[0], T[h + 1])])\n            cv.fillConvexPoly(mask, cv.convexHull(np.rint(hull).astype("i")), 1)\n            if rim_samples is not None:\n                # Only geometry above a candidate\'s own plane can hide its rim.\n                for j in range(h):\n                    boundary = np.vstack(\n                        [m.project(t, c + circle) for t in (T[j + 1], T[h + 1])]\n                    )\n                    cv.fillConvexPoly(\n                        masks[j], cv.convexHull(np.rint(boundary).astype("i")), 1\n                    )\n    if rim_samples is not None:\n        return A, evidence\n    return A\n')
_patch(gp,'local_score','def local_score(raw, A, j, h, *, grid=m.xy):\n    # Joint center offset, diameter and vertical scale for the entire stack.\n    ring = m.unit(48)\n\n    def proj(A, zz):\n        a = np.c_[zz.reshape(-1, 2), np.ones(zz.size // 2)]\n        b = np.einsum("nij,nkj->nki", A, a.reshape(len(A), -1, 3))\n        return b[:, :, :2] / b[:, :, 2:]\n\n    def solve(w, loss):\n        for _ in range(12):\n            f = loss(w)\n            L = np.stack([(loss(w + e) - f) / 1e-5 for e in np.eye(len(w)) * 1e-5], 1)\n            d = np.linalg.lstsq(L, -f, rcond=None)[0]\n            a = 1.0\n            while a > 0.01 and np.linalg.norm(loss(w + d * a)) > np.linalg.norm(f):\n                a /= 2\n            w = w + d * a\n            if np.abs(d * a).max() < 3e-4:\n                break\n        return w\n\n    # select near half by projected direction\n    def curves(z):\n        pts = proj(\n            A[: h + 1], grid[j] + z[:2] + np.tile(ring, (h + 1, 1, 1)) * z[2] / 2\n        )\n        center = pts.mean(1, keepdims=True)\n        pts[:, :, 1:2] = center[:, :, 1:2] + (pts[:, :, 1:2] - center[:, :, 1:2]) * z[3]\n        return pts\n\n    z = np.array([0.0, 0.0, 0.85, 1.0])\n    for radius in [9, 6, 4, 3, 3]:\n        pts = curves(z)\n        tangent = np.roll(pts, -1, 1) - np.roll(pts, 1, 1)\n        n = tangent[:, :, [1, 0]] * [1, -1]\n        n /= np.linalg.norm(n, axis=2, keepdims=True)\n        mask = n[:, :, 1] > 0.25\n        mask[h] = True\n        steps = np.arange(-12, 12.01, 0.5)\n        q = pts[:, :, None] + n[:, :, None] * steps[:, None]\n        pix = cv.remap(\n            raw, q.reshape(-1, len(steps), 2).astype("f"), None, cv.INTER_LINEAR\n        ).astype(float)\n        st = np.linalg.norm(pix[:, 6:] - pix[:, :-6], axis=2).reshape(h + 1, 48, -1)\n        scores = np.minimum(st, 110) * np.exp(-0.5 * (steps[3:-3] / radius) ** 2)\n        offset = steps[3:-3][scores.argmax(2)]\n        weight = mask * np.minimum(scores.max(2) / 55, 1)\n\n        def L(z):\n            err = ((curves(z) - pts) * n).sum(2) - offset\n            return np.r_[\n                z[:2] / 0.065,\n                (z[2] - 0.85) / 0.03,\n                (z[3] - 1) / 0.03,\n                (err * weight).ravel() / 5,\n            ]\n\n        z = solve(z, L)\n    return (\n        np.mean(weight[h])\n        + 0.6 * np.mean(weight[0][mask[0]])\n        - 0.04 * (z[:2] @ z[:2]) / 0.065**2\n    )\n')
_patch(pl,'fit','def fit(im, owner, plane, stacks, center):\n    scale = min(1, 480 / im.shape[1])\n    size = (round(im.shape[1] * scale), round(im.shape[0] * scale))\n    board = cv.resize(owner, size, interpolation=cv.INTER_NEAREST) == 0\n    light = cv.cvtColor(\n        cv.resize(im, size, interpolation=cv.INTER_AREA), cv.COLOR_BGR2GRAY\n    ).astype("f")\n    valid = cv.erode(board.astype("uint8"), np.ones((5, 5), np.uint8))\n    if np.ptp(light) == 0:\n        return 0.0, np.zeros(2), 0.0\n    light = cv.GaussianBlur(light, (5, 5), 1)\n    gx, gy = [cv.Sobel(light, cv.CV_32F, x, 1 - x, scale=0.125) for x in (1, 0)]\n    proj = np.diag([scale, scale, 1]) @ plane\n\n    def score(angle, length, z):\n        step = length * np.array([np.cos(np.radians(angle)), np.sin(np.radians(angle))])\n        area = np.zeros(board.shape, "uint8")\n        for ring, h in stacks.values():\n            tip = project_tip(ring, h, center, step, z)\n            cv.fillConvexPoly(area, sp.polygon(proj, np.vstack((ring, tip))), 1)\n        x, y = [cv.Sobel(area, cv.CV_32F, j, 1 - j, scale=0.25) for j in (1, 0)]\n        w = valid * cv.magnitude(x, y)\n        response = np.clip(-(x * gx + y * gy) / 12, -1, 1) * valid\n        return float(response.sum() / (w.sum() + 80)), step, z\n\n    lens=(0.025, 0.05, 0.075, 0.1, 0.125, 0.15, 0.2, 0.3, 0.45, 0.6);zs=(0, 0.005, 0.01, 0.02, 0.04, 0.08);memo={}\n    def at(a,l,z):\n        k=(a%360,l,z)\n        if k not in memo:memo[k]=score(a%360,lens[l],zs[z])\n        return memo[k][0]\n    # coarse search over direction and length, then climb from the three best starts\n    for z in (0,3):\n        for a in range(0,360,30):\n            for l in (1,3,5,7,9):at(a,l,z)\n    for k in sorted(memo,key=lambda k:-memo[k][0])[:3]:\n        while True:\n            a,l,z=k;n=[(a+da,l+dl,z+dz) for da in (-15,0,15) for dl in (-1,0,1) for dz in (-1,0,1) if 0<=l+dl<10 and 0<=z+dz<6 and abs(da//15)+abs(dl)+abs(dz)<=2]\n            b=max(n,key=lambda q:at(*q))\n            if at(*b)<=at(*k):break\n            k=(b[0]%360,b[1],b[2])\n    return max(memo.values(),key=lambda f:f[0])\n')
_patch(pl,'lower_view_factory','def lower_view_factory(im, planes, bank, levels, grid, width, *, diameter_index=None, soft_floor=False,\n                       floor_palette=None, adaptive_empty=True, correct_cast=True):\n    """Freeze lighting once, only if an upward comparison is actually needed."""\n    d = diameter_index if diameter_index is not None else bank[..., 0].max(2).mean(1).argmax()\n    best = bank[d]\n    center = grid.mean(0)\n\n    @lru_cache(maxsize=1)\n    def prepare():\n        # Estimate occupancy from the original votes, before any tie is resolved.\n        _, heights, diameter, _ = m.surfaces(\n            im, planes, bank, width, geometric_levels=levels.copy(), diameter_index=d, soft_floor=soft_floor,\n            xy=grid, floor_palette=floor_palette, adaptive_empty=adaptive_empty, correct_cast=correct_cast\n        )\n        unit = m.unit(48) * diameter / 2\n        stacks = {}\n        for i, h in enumerate(levels):\n            if heights[i].isdigit():\n                c = m.project(np.linalg.inv(planes[h]), best[i, h - 1, 1:])[0]\n                stacks[i + 1] = (c + unit, int(h))\n        if not stacks:\n            return None\n        owner = sp.camera(im.shape[:2], planes, stacks)\n        score, step, z = fit(im, owner, planes[0], stacks, center)\n        if score <= 0:\n            return None\n        _, size, _, lit = _footprints(owner, planes[0], stacks, center, step, z)\n        cells = cell_reference(im, lit, planes[0], grid, size)\n        return stacks, unit, step, z, cells\n\n    @lru_cache(maxsize=1)\n    def view(i, h):\n        state = prepare()\n        if state is None:\n            return im, None\n        stacks, unit, step, z, cells = state\n        c = m.project(np.linalg.inv(planes[h]), best[i, h - 1, 1:])[0]\n        trial = dict(stacks)\n        trial[int(i) + 1] = (c + unit, int(h))\n        owner = sp.camera(im.shape[:2], planes, trial)\n        fixed = restore(im, owner, planes[0], trial, center, step, z, fixed_cells=cells)\n        return fixed, cells[0] if cells is not None else None\n\n    def floor_reference():\n        state = prepare()\n        if state is None or state[-1] is None:\n            return None\n        return state[-1][0]\n\n    view.floor_reference = floor_reference\n    return view\n')
def cells_lean(rgb,lit,plane,grid,size):
    ids=np.zeros(lit.shape,np.uint8);corners=m.unit(6)*(.94/np.sqrt(3));rounded=(.85*corners[:,None]+.15*.47*m.unit(36)[None]).reshape(-1,2)
    for i,c in enumerate(grid,1):cv.fillConvexPoly(ids,pl.sp.polygon(plane,c+rounded),i)
    inside=ids>0;safe=cv.distanceTransform(inside.astype('u1'),cv.DIST_L2,5)>max(1,round(size*.025));usable=safe&(lit>0);del safe
    colors=rgb[usable];groups=ids[usable];del usable
    if len(colors)<max(16,size**2*.01):return None
    cells=[]
    for i in np.unique(groups):
        q=colors[groups==i]
        if len(q)>=max(12,size**2*.005):cells.append((i,len(q),np.median(q,axis=0)))
    if not cells:return None
    idx,n,values=map(np.asarray,zip(*cells));idx=idx.astype(int);cov=n/np.bincount(ids.ravel(),minlength=len(grid)+1)[idx];keep=cov>=.5*cov.max();idx,n,values=idx[keep],n[keep],values[keep]
    w=np.minimum(n/(size**2*.10),1)/(1+np.sum((grid[:,None]-grid[idx-1])**2,axis=2));lut=np.vstack((np.zeros(3),w@values/w.sum(1,keepdims=True))).astype('f')
    # palette map as 8-bit: nothing downstream resolves less than one grey level
    return np.rint(lut).astype('u1')[ids],ids,size,lut
def restore_lean(im,owner,plane,stacks,center,step,z,*,grid=None,fixed_cells=None):
    if not stacks:return im.copy()
    core,size,near,lit=pl._footprints(owner,plane,stacks,center,step,z);r=round(size*1.05);pad=r+2+int(np.ceil(size*.07))
    y,x=np.where(near.any(1))[0],np.where(near.any(0))[0];a,b=y[0],y[-1]+1;c,d=x[0],x[-1]+1
    A,B_,C_,D_=max(0,a-pad),min(im.shape[0],b+pad),max(0,c-pad),min(im.shape[1],d+pad);S=np.s_[A:B_,C_:D_]
    core,near,lit,own,src=core[S].copy(),near[S].copy(),lit[S].copy(),owner[S],im[S];mix=None
    avg=lambda v:cv.blur(v,(2*r+1,2*r+1))
    if fixed_cells is not None:
        _,ids,sz,lut=fixed_cells;ids=ids[S];inside=ids>0;mix=cv.GaussianBlur(inside.astype('f'),(0,0),max(1,sz*.015));mix*=inside;lit[inside]=0;del inside
    support=avg(lit);sg=max(1,size*.014)
    def channel(k):
        v=src[:,:,k].astype('f');ref=avg(v*lit);ref/=np.maximum(.001,support)
        if mix is not None:ref+=(lut[:,k][ids]-ref)*mix
        return v,ref,cv.GaussianBlur(v,(0,0),sg)
    s1=np.zeros(own.shape,'f');s2=np.zeros(own.shape,'f')
    for k in range(3):
        v,ref,loc=channel(k);loc+=5;ref+=5;loc/=ref;s1+=loc;loc*=loc;s2+=loc
    del v,ref,loc
    s1/=3;s2/=3;s2-=s1*s1;spread=np.sqrt(np.maximum(s2,0,out=s2),out=s2);w=near
    w*=np.clip((s1-.225)/.14,0,1);w*=np.clip((1-s1)/.13,0,1);w*=np.clip((.14-spread)/.06,0,1);del s1,s2,spread
    w*=np.clip((np.maximum(support,mix) if mix is not None else support)/.05,0,1)
    # distances that matter are far below the padding, so the crop keeps them exact
    w*=np.clip((.38*size-cv.distanceTransform((own!=0).astype('u1'),cv.DIST_L2,5))/(.09*size),0,1);w*=np.clip(cv.distanceTransform(1-core,cv.DIST_L2,5)/(.12*size),0,1)
    if fixed_cells is not None:
        cap=cv.distanceTransform((own<=0).astype('u1'),cv.DIST_L2,5);q=own<0;w[q]*=np.clip((cap[q]/size-.16)/.11,0,1);del cap,q
    w[own>0]=0;out=im.copy();o=out[S]
    for k in range(3):
        v,ref,loc=channel(k);ref+=3;loc+=3;ref/=loc;np.clip(ref,1,3,out=ref);ref*=v;ref-=v;ref*=w;ref+=v;o[:,:,k]=np.clip(ref,0,255,out=ref)
    return out
pl.cell_reference,pl.restore=cells_lean,restore_lean
DATA={};CHECK={};GRID={};SIDE=None;OKAY=40
def load(buf):
    "numbers.bin: uint32 header length, JSON header, then raw arrays"
    b=bytes(buf.to_py() if hasattr(buf,"to_py") else buf);n=int.from_bytes(b[:4],'little');h=json.loads(b[4:4+n]);o=4+n
    def arr(e):
        a=np.frombuffer(b,e['t'],int(np.prod(e['s'])),o+e['o']).reshape(e['s'])
        if e.get('unit'):a=a.astype('f');a=a/np.linalg.norm(a,axis=1,keepdims=True)
        return a.astype('f8')*e['k'] if 'k' in e else a
    for s,q in h.items():
        CHECK[s]=tuple(arr(e) for e in q['check'])
        GRID[s]=np.array(q['grid']);DATA[s]=([(arr(y),arr(d)) for y,d in q['views']],[{int(p):tuple(arr(e) for e in v) for p,v in q['ref'].items()}],q['box'])
def prepare(s,cfg=()):
    global SIDE,X0,Y0,WX,WY
    SIDE=s;X0,Y0,WX,WY=DATA[s][2];return DATA[s][0]
def pairs(g,H,gate,ps=(120,60)):return feat_pairs(g,H,gate,ps,DATA[SIDE][1])
LV=((1,dict(fs=(.35,),vs=(9,10,11,12))),(2,dict(fs=(.5,))))
def find_board(g,levels=LV):
    best=None
    for lv,kw in levels:
        for s in DATA:
            K,a,b=quick(s,g,(),TH=OKAY,last=((.1,(80,)),(.07,(80,))),**kw)
            if K is not None and (best is None or a>best[2]):best=(s,K,a,lv)
            if best and best[2]>=OKAY:prepare(best[0]);return best
    if best:prepare(best[0])
    return best
def read(rgba,w,h,native,step=lambda n:None):
    """rgba: photo already scaled to 1600 wide. native: original width."""
    cv.setRNGSeed(42);T0=time.perf_counter();t={};last=[T0]
    def lap(n):x=time.perf_counter();t[n]=x-last[0];last[0]=x
    color=cv.cvtColor(np.asarray(rgba.to_py() if hasattr(rgba,"to_py") else rgba,dtype='u1').reshape(h,w,4),cv.COLOR_RGBA2BGR);gray=cv.cvtColor(color,cv.COLOR_BGR2GRAY)
    if w!=1600:color=m.resized(color);gray=m.resized(gray)
    step('board');b=find_board(gray);lap('board')
    if b is None or b[2]<20:return json.dumps(dict(found=False,agree=int(b[2]) if b else 0,time=t))
    s,K,a,lv=b;G=GRID[s];step('grid');H=solve(color,gray,K,G)[0];T=m.transforms(H,gray);T=np.concatenate([T,[2*T[-1]-T[-2]]]);T=geo.register_translation(color,T,G);lap('grid')
    step('discs');q,sm=prep(types.SimpleNamespace(shape=(h,native,3)),color,gray,T,G,False);lap('discs')
    step('colour');pal=m.sample_floor(color,T[0],G);pal=m.refcol if pal is None else pal
    r=two.predict(*q,rim_samples=sm,floor_palette=pal,**two.floor_checked_options());lap('colour');out=[]
    for i,c in enumerate(G):
        l=int(r['heights'][i]) if r['heights'][i] in '1234' else 0;p=m.project(T[l],[c])[0]
        out.append(dict(face=r['faces'][i],height=l,x=float(p[0]/color.shape[1]),y=float(p[1]/color.shape[0])))
    hexes=[(m.project(H,c+geo.unit(6)*(1/np.sqrt(3)))/[color.shape[1],color.shape[0]]).tolist() for c in G]
    return json.dumps(dict(found=True,sure=bool(a>=OKAY),side=s,level=lv,agree=int(a),cells=out,hexes=hexes,time=t,total=time.perf_counter()-T0))
