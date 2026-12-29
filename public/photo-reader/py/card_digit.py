"""digit.py: reads a number on its plate. The figures are described as strokes (a few points each, below), no picture is stored."""
import numpy as np,cv2
from card_table import S
P=96; HI,WI,GAP,ST=.10,.056,.047,.021     # in cells, from middle to middle of the strokes: height, width, distance between figures; stroke
F={0:[[(0,0),(1,0),(1,1),(0,1),(0,0)]],1:[[(-.12,.08),(0,0),(.1,1)]],2:[[(.05,0),(.95,0),(.95,.5),(.05,.55),(0,1),(1,1)]],3:[[(0,0),(1,0),(1,1),(.05,1)],[(.2,.5),(1,.5)]],4:[[(0,0),(.2,.6),(.8,.62)],[(1,0),(.8,1)]],5:[[(.9,0),(0,0),(.05,.5),(.95,.5),(1,.9),(.9,1),(0,1)]],
   6:[[(.75,0),(0,0),(0,1),(1,1),(.8,.55),(0,.55)]],7:[[(0,.05),(1,.08),(.65,1)],[(.3,.5),(1,.5)]],8:[[(.1,0),(.85,0),(.8,.42),(1,.55),(.95,1),(0,1),(0,.55),(.15,.42),(.1,0)],[(.15,.45),(.8,.45)]],9:[[(1,.45),(.2,.45),(0,0),(1,0),(1,1),(.25,1)]]}
def draw(n,z=1.,soft=.9):
    """number as a patch: 0 paper, -1 ink, and the oval that is compared"""
    q=8; H,W=round(.25*P),round(.32*P); im=np.zeros((H*q,W*q),'u1'); s=[int(c) for c in str(n)]; w=[0 if c==1 else WI for c in s]; tot=(sum(w)+GAP*(len(s)-1)); x=.16-tot*z/2; seg=[]
    for c,a in zip(s,w):
        for L in F[c]: cv2.polylines(im,[np.rint([((x+(p*WI)*z)*P*q,(.125+(y-.5)*HI*z)*P*q) for p,y in L]).astype(int)],False,255,round(ST*z*P*q))
        for L in F[c]:
            for (x0,y0),(x1,y1) in zip(L,L[1:]):
                N=2 if abs(x1-x0)+abs(y1-y0)>.8 and abs(y1-y0)>.8 else 1     # a full-height stroke is looked at in two halves
                for m in range(N): e=np.linspace((m+.2)/N,(m+.8)/N,6)[:,None]; q0=np.array([x0,y0])*(1-e)+np.array([x1,y1])*e; seg.append(np.c_[(x+q0[:,0]*WI*z)*P-.5,(.125+(q0[:,1]-.5)*HI*z)*P-.5])
        x+=(a+GAP)*z
    v=cv2.GaussianBlur(cv2.resize(im,(W,H),interpolation=cv2.INTER_AREA).astype('f4')/255,(0,0),soft); y,x=np.mgrid[:H,:W]; m=(((x-W/2+.5)/(.135*P))**4+((y-H/2+.5)/(.10*P))**4<1).astype('f4'); return v,m,np.array(seg)
B=[(n,*draw(n,z,soft),(z,soft)) for n in range(1,26) for z in(.9,1.,1.1) for soft in(.9,1.8)]
HOW=[i for i,b in enumerate(B) if b[4] in((1.,.9),(1.,1.8))]
IN=np.flatnonzero(B[0][2]); FLAT=np.stack([b[1].ravel()[IN] for b in B]); FLAT-=FLAT.mean(1,keepdims=True); FLAT/=np.linalg.norm(FLAT,axis=1,keepdims=True)     # every drawing within the oval, levelled
try:     # the browser's own loops, see kernels.js
    import kernels
    ASIDE=np.stack([(b[2]*(cv2.dilate(b[1],np.ones((3,3)))<.25)).astype('f4') for b in B]); SEGS=np.array([len(b[3]) for b in B],'i4'); SEG=np.zeros((len(B),24,6,2)); [SEG[i].__setitem__(slice(len(b[3])),b[3]) for i,b in enumerate(B)]
except ImportError: kernels=None
def windows(l):
    """every place a drawing can lie, as one row of the oval's points, levelled"""
    h,w=B[0][1].shape; n,m=l.shape[0]-h+1,l.shape[1]-w+1; z=np.lib.stride_tricks.sliding_window_view(l,(h,w)).reshape(n*m,-1)[:,IN]; z=z-z.mean(1,keepdims=True); d=np.sqrt(np.einsum('ij,ij->i',z,z)); z/=np.maximum(d,1e-9)[:,None]; z[d<1e-6]=0; return z,(n,m),d<1e-6
def likeness(z,Q):
    """drawings Q laid on all places at once (what matchTemplate does one by one)"""
    r=np.concatenate([np.einsum('ik,jk->ij',FLAT[Q],z[0][i:i+128]) for i in range(0,len(z[0]),128)],1); r[:,z[2]]=-1; return r.reshape(len(Q),*z[1])
def ink(p):
    """thin dark strokes only, whatever the colour of the paper"""
    l=cv2.GaussianBlur(cv2.cvtColor(p.astype('f4')/255,cv2.COLOR_BGR2LAB)[...,0],(0,0),.8); d=round(.07*P)|1; return cv2.morphologyEx(l,cv2.MORPH_CLOSE,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(d,d)))-l
def read(p):
    """-> [(share of agreement, number), ...] best first, one per number; p = upright cut with the plate about in the middle"""
    l=ink(p); e=round(.14*P); h,w=B[0][1].shape; y,x=(l.shape[0]-h)//2,(l.shape[1]-w)//2; l=l[max(y-e,0):y+h+e,max(x-e,0):x+w+e]; o={}
    at={}; l=l.astype('f4'); Z=windows(l); R=dict(zip(HOW,likeness(Z,HOW)))
    rough=[(float(R[i].max()),B[i][0]) for i in HOW]; few={n for _,n in sorted(rough,reverse=True)[:12]}     # first a rough look, then only the likely numbers
    rest=[i for i,b in enumerate(B) if b[0] in few and i not in R]; R.update(zip(rest,likeness(Z,rest)))
    if kernels:
        J=np.array([i for i,b in enumerate(B) if b[0] in few],'i4'); r=np.stack([R[i].ravel() for i in J]); q=r.argmax(1).astype('i4'); r=r.max(1).tolist(); l=np.ascontiguousarray(l); w3=np.zeros((len(J),3)); kernels.figures(l.ctypes.data,*l.shape,J.ctypes.data,q.ctypes.data,len(J),ASIDE.ctypes.data,h,w,SEG.ctypes.data,SEGS.ctypes.data,w3.ctypes.data)
        for i0,q,r,(low,mid,left) in zip(J.tolist(),q.tolist(),r,w3.tolist()): n,v,_,_,how=B[i0]; a,c=divmod(q,Z[1][1]); r-=.25*max(0,.7-low/max(mid,1e-3)); r-=.6*max(0,left-.35); at[n,how]=(r,a,c,v,mid); o[n]=max(o.get(n,(-2,)),(max(r,-1.),how),key=lambda z:z[0])
    for i0,(n,v,m,g,how) in enumerate(() if kernels else B):
        if n not in few: continue
        r=R[i0]; a,c=np.unravel_index(r.argmax(),r.shape); r=float(r.max()); q=g+[c,a]; i=cv2.remap(l.astype('f4'),q[...,0].astype('f4'),q[...,1].astype('f4'),cv2.INTER_LINEAR).mean(1); r-=.25*max(0,.7-float(i.min()/max(np.median(i),1e-3))); h,w=v.shape; left=cv2.GaussianBlur((l[a:a+h,c:c+w]/max(np.median(i),1e-3)*m*(cv2.dilate(v,np.ones((3,3)))<.25)).astype('f4'),(0,0),1.); r-=.6*max(0,float(left.max())-.35); at[n,how]=(r,a,c,v,float(np.nan_to_num(np.median(i)))); o[n]=max(o.get(n,(-2,)),(max(r,-1.) if r==r else -1.,how),key=lambda z:z[0])     # every stroke has to be there, and no ink may be left over
    K=sorted(((z[0],n) for n,z in o.items()),reverse=True)
    def lead(A,B):     # looks only where the two drawings differ, both drawn alike: is the ink on A's own strokes or on B's
        R=[]
        for how in {o[A][1],o[B][1]}:
            x,y=at[A,how],at[B,how]; big=[np.zeros(l.shape,'f4') for _ in(0,1)]
            for q,z in zip(big,(x,y)): q[z[1]:z[1]+h,z[2]:z[2]+w]=z[3]
            i=(l/max((x[4]+y[4])/2,1e-3)).clip(0,1.3)-.35; d=big[0]-big[1]; a,b=np.maximum(d-.45,0),np.maximum(-d-.45,0); R.append((float((i*a).sum())-float((i*b).sum()))/max(float(a.sum()+b.sum()),1e-3))
        return sum(R)/len(R)
    top=K[0]
    for s,n in K[1:4]:
        if s>K[0][0]-.12 and lead(n,top[1])>0: top=(s,n)
    v=max(top[0],K[0][0]); return [(round(v,2),top[1])]+sorted(((round(min(s,v-.4*lead(top[1],n)) if s>K[0][0]-.12 else s,2),n) for s,n in K if n!=top[1]),reverse=True)     # the runner-up's figure tells how clear the difference is

def plate(ph,M,p,t):
    """p = middle of the spot; the plate's middle lies .33 cell below"""
    r=np.array([np.cos(np.deg2rad(t)),np.sin(np.deg2rad(t))]); dn=np.array([-r[1],r[0]]); q=p+.33*S*dn-.30*S*r-.24*S*dn; k=S/P; A=M@np.array([[r[0]*k,dn[0]*k,q[0]],[r[1]*k,dn[1]*k,q[1]],[0,0,1]]); return cv2.warpPerspective(ph,A,(round(.6*P),round(.48*P)),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP)
