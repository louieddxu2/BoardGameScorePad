"""spirit.py k ... : spirit cards. Found by their right side alone (the spot may be covered by the cube): a strip in one colour from top to bottom, and at its top a plate of
the same tint but another brightness, with an edge on every side. The board and the cards already read are left out."""
import numpy as np,cv2
from card_table import run,S
from card_pose import daylight,PITCH,OPT
W3=np.array([.6,1,1]); X0,Y0,Zp=-.5,-.5,100
def lab(c): return cv2.cvtColor(cv2.GaussianBlur(c,(0,0),1.).astype('f4')/255,cv2.COLOR_BGR2LAB)*W3
def terrain(A):
    ch,h=np.hypot(A[1],A[2]),np.degrees(np.arctan2(A[2],A[1]))%360
    return 'grey' if ch<13 else 'red' if h<55 or h>330 else 'yellow' if h<98 else 'green' if h<165 else 'blue'
def read(c):
    """c = upright cut-out, Zp pixels per cell, spot at (X0,Y0) from its corner"""
    L=lab(c); at=lambda x0,x1,y0,y1:L[int((y0-Y0)*Zp):int((y1-Y0)*Zp),int((x0-X0)*Zp):int((x1-X0)*Zp)]
    strip=np.median(at(.27,.33,0,.6).reshape(-1,3),0); side=np.concatenate([at(-.18,-.14,.3,.55),at(.14,.18,.3,.55)],1).reshape(-1,3); P=np.median(side,0); T=terrain(strip/W3); far=lambda q,C:np.linalg.norm(q-C,axis=-1)
    row=np.concatenate([at(-.19,-.13,.2,2.35),at(.13,.19,.2,2.35)],1); m=(far(row,P)<13).mean(1)>.45; white=((row[...,0]>.6*78)&(np.hypot(row[...,1],row[...,2])<14)).mean(1)>.5; end=note=None
    gap=0
    for i,o in enumerate(m):
        if white[i] and i>15 and note is None: note=.2+i/Zp
        gap=0 if o else gap+1
        if gap>10: end=.2+(i-10)/Zp; break
    q=at(-.05,.22,.27,.68); w=q[...,0]-.8*np.hypot(q[...,1],q[...,2]); w=cv2.GaussianBlur(w,(0,0),2.5); y,x=np.unravel_index(w.argmax(),w.shape); plus=(round(.27+y/Zp,2),round(-.05+x/Zp,2),float(w.max()-P[0]))
    sp=at(-.1,.1,-.1,.1).reshape(-1,3); dark=float(P[0]-np.median(sp,0)[0])
    return dict(terrain=T,end=end,note=note,plus=plus,dark=dark,strip=strip/W3,plate=P/W3)

Z=20; Wf=np.array([.6,1,1],'f4')
def polar(A): return float(np.hypot(A[1],A[2])),float(np.degrees(np.arctan2(A[2],A[1])))
def load(k,cards):
    b,a,L,f,u=run(k); j=k.j; f=daylight(f,j,k.cells); C=(k.cells-j['lo']); q=.0
    ph=k.ph; M=np.array(j['M'])@np.diag([u/Z,u/Z,1.]); H,W=int(b.shape[0]*Z/S),int(b.shape[1]*Z/S)
    ok=cv2.warpPerspective(np.full(ph.shape[:2],255,'u1'),M,(W,H),flags=cv2.INTER_NEAREST|cv2.WARP_INVERSE_MAP)>0
    h=cv2.convexHull(np.rint(C*Z).astype('i4')); bd=np.zeros((H,W),'u1'); cv2.fillPoly(bd,[h],1); bd=cv2.dilate(bd,cv2.getStructuringElement(2,(int(1.9*Z)|1,)*2)); K=[]
    for c in cards:
        if not c['score'] and c['cubes']<2 or not c['sure']: continue     # only a card that was really read keeps its place
        t=np.deg2rad(c['turn']); K.append((np.array(c['spot'])/u,np.array([-np.sin(t),np.cos(t)])))
    g=cv2.resize(cv2.GaussianBlur(f,(0,0),S/Z*.5),(W,H),interpolation=cv2.INTER_AREA); return cv2.cvtColor(g.astype('f4')/255,cv2.COLOR_BGR2LAB)*Wf,(ok&(bd==0)).astype('f4'),K,ph,M
def find(k,cards,turns=np.arange(-24,25,3)):
    lab,ok,K,ph,M=load(k,cards); H,W=ok.shape; D=int(np.hypot(H,W))+2; R=[]
    for t in turns:
        A=cv2.getRotationMatrix2D((W/2,H/2),float(t),1.); A[:,2]+=[(D-W)/2,(D-H)/2]; I=cv2.warpAffine(lab,A,(D,D)); V=cv2.warpAffine(ok,A,(D,D)); V=(V>.99).astype('f4'); I=I*V[...,None]; Q=(I**2).sum(-1); s0,s1,s2=(cv2.integral(x,sdepth=cv2.CV_64F) for x in(V,I,Q))
        YX=[g.ravel() for g in np.mgrid[:D:OPT['sparse'],:D:OPT['sparse']]]
        def box(x0,x1,y0,y1):     # mean colour, spread and seen share of a box placed relative to every point still in question
            a,b=int(round(x0*Z)),max(int(round(x1*Z)),int(round(x0*Z))+1); c,e=int(round(y0*Z)),max(int(round(y1*Z)),int(round(y0*Z))+1); y,x=YX; k=lambda v:np.clip(v,0,D); ya,yb,xa,xb=k(y+c)*(D+1),k(y+e)*(D+1),k(x+a),k(x+b); f=lambda s:s[yb+xb]-s[ya+xb]-s[yb+xa]+s[ya+xa]
            n=f(s0); m=f(s1)/np.maximum(n,1e-6)[:,None]; v=np.sqrt(np.maximum(f(s2)/np.maximum(n,1e-6)-(m**2).sum(-1),0)); return m,v,n/((b-a)*(e-c))
        s0,s1,s2=s0.ravel(),s1.reshape(-1,3),s2.ravel(); far=lambda a,b:np.linalg.norm(a-b,axis=-1)
        f=lambda s,x,y:s[np.clip(y,0,D)*(D+1)+np.clip(x,0,D)]; y,x=YX; n=f(s0,x+7,y+12)-f(s0,x+5,y+12)-f(s0,x+7,y-1)+f(s0,x+5,y-1); YX=[g[n>.8*26] for g in YX]      # the upper strip has to be in the photo
        for w,most in(((.27,.33,-.05,.6),13),((-.2,-.14,.28,.55),9),((.14,.2,.28,.55),9)):      # strip, then both sides of the plate, each in one colour
            _,v,n=box(*w); o=(v<most)&(n>.8); YX=[g[o] for g in YX]
        R0,_,n1=box(.42,.48,-.05,.6); up,vu,nu=box(.27,.33,-.05,.6); o=np.where(n1>.5,far(up,R0),12.)>8; YX=[g[o] for g in YX]      # the card ends right of the strip
        if not len(YX[0]): continue
        lo,vl,nl=box(.1,.27,2.1,3.0); up,vu,nu=box(.27,.33,-.05,.6); pl,vp,np_=box(-.2,-.14,.28,.55); pr,vq,nq=box(.14,.2,.28,.55); L0,_,n0=box(-.36,-.3,.28,.55); R0,_,n1=box(.42,.48,-.05,.6); R2,_,n3=box(.42,.48,2.1,3.0); L2,_,n2=box(-.14,-.08,2.1,3.0)
        d=lambda a,b:np.linalg.norm(a-b,axis=-1); ed=lambda a,b,n:np.where(n>.5,d(a,b),12.)
        p=(pl+pr)/2; c1,c2=np.hypot(up[...,1],up[...,2]),np.hypot(p[...,1],p[...,2]); hue=np.degrees(np.abs((np.arctan2(up[...,2],up[...,1])-np.arctan2(p[...,2],p[...,1])+np.pi)%(2*np.pi)-np.pi)); hue=np.where(np.minimum(c1,c2)>8,hue,np.where(np.maximum(c1,c2)<16,0,90))
        low=np.where(nl>.5,vl,6.); same=np.where(nl>.5,d(lo,up),6.); E=np.stack([ed(up,R0,n1),ed(L0,p,n0),d(p,up),ed(lo,L2,np.minimum(n2,nl))],-1)
        good=(nu>.8)&(np_>.9)&(nq>.9)&(vu<13)&(low<11)&(same<18)&(d(pl,pr)<11)&(vp<9)&(vq<9)&(hue<40)&(E[...,0]>8)&(E[...,1]>7)&(E[...,2]>4)&(E[...,3]>7)
        v=np.minimum(E,20).sum(-1)-vu-low-.5*same-.5*d(pl,pr)-.5*(vp+vq)-.1*hue; z=np.full((D,D),-99.); z[YX[0][good],YX[1][good]]=v[good]; full=lambda a:dict(zip(zip(*YX),a))
        up,p,E,vu=(full(a) for a in(up,p,E,vu))
        for y,x in zip(*np.nonzero((z==cv2.dilate(z,np.ones((9,9))))&(z>-50))):
            c=np.linalg.inv(np.vstack([A,[0,0,1]]))@[x,y,1.]; c=c[:2]/Z
            if any(abs(np.dot(c-q,[dn[1],-dn[0]]))<.5 and -.7<np.dot(c-q,dn)<3.2 for q,dn in K): continue
            R.append((float(z[y,x]),c,float(-t),up[y,x]/Wf,p[y,x]/Wf,E[y,x],float(vu[y,x])))
    R.sort(key=lambda q:-q[0]); B=[]
    for q in R:
        if all(np.hypot(*(q[1]-o[1]))>1.2 for o in B): B.append(q)
    return B,ph,M
def crop(ph,M,c,t,box=(-.9,.6,-.6,2.6),z=160):
    a=np.deg2rad(-t); r=np.array([np.cos(a),-np.sin(a)]); a=np.deg2rad(t); r=np.array([np.cos(a),np.sin(a)]); dn=np.array([-r[1],r[0]]); o=(c+box[0]*r+box[2]*dn)*Z; q=Z/z
    return cv2.warpPerspective(ph,M@np.array([[r[0]*q,dn[0]*q,o[0]],[r[1]*q,dn[1]*q,o[1]],[0,0,1]]),(int((box[1]-box[0])*z),int((box[3]-box[2])*z)),flags=cv2.INTER_CUBIC|cv2.WARP_INVERSE_MAP)
def refine(ph,M,c,t,z=60):
    """place and turn from the edges themselves: right rim of the card, left, right and top of the plate"""
    b=(-1.,1.,-.9,2.6); g=cv2.GaussianBlur(crop(ph,M,c,t,b,z),(0,0),1.2).astype('f4')/255; L=cv2.cvtColor(g,cv2.COLOR_BGR2LAB)*Wf; G=[np.linalg.norm(cv2.Sobel(L,-1,*d,ksize=3)/8,axis=-1) for d in((1,0),(0,1))]; G=[np.minimum(x,6) for x in G]
    ln=lambda x,ys:np.c_[np.full(len(ys),x),ys]; E=[(0,ln(.37,np.arange(-.1,2.,.06)),1.),(0,ln(-.23,np.arange(.3,.62,.03)),1.),(0,ln(.23,np.arange(.3,.62,.03)),1.),(1,ln(.21,np.arange(-.12,.13,.02))[:,::-1],1.)]; best=[]
    dX,dY=np.meshgrid(np.arange(-.34,.35,.02),np.arange(-.34,.35,.02))
    for a in np.arange(-4,4.1,1.):
        q=np.deg2rad(a); R=np.array([[np.cos(q),-np.sin(q)],[np.sin(q),np.cos(q)]]); e=[]
        for i,p,w in E:
            p=p@R.T; e.append(G[i][((p[:,1]+dY[...,None]-b[2])*z).round().astype(int).clip(0,L.shape[0]-1),((p[:,0]+dX[...,None]-b[0])*z).round().astype(int).clip(0,L.shape[1]-1)].mean(-1))
        e=np.stack(e,-1); v=e.sum(-1)+2*e.min(-1)-1.5*np.hypot(dX,dY); pk=(v==cv2.dilate(v,np.ones((5,5))))&(e.min(-1)>3)     # all four edges have to be there, not three strong ones
        best+=[(v[n],dX[n],dY[n],a,[round(float(x),1) for x in e[n]]) for n in zip(*np.nonzero(pk))]
    best.sort(key=lambda q:-q[0]); K=[]
    for q in best:
        if all(np.hypot(q[1]-o[1],q[2]-o[2])>.07 for o in K): K.append(q)
    q=np.deg2rad(t); r=np.array([np.cos(q),np.sin(q)]); return [(c+dx*r+dy*np.array([-r[1],r[0]]),t+a,e) for _,dx,dy,a,e in K[:8]]     # the likeliest places, best first

def lines(c):
    """the plate has a thin line of the strip's own colour, lighter than the plate, on its left and on its right -> how far it stands out against both sides"""
    L=lab(c); y=slice(int((.27-Y0)*Zp),int((.6-Y0)*Zp)); u=lambda x:L[y,int((x-X0)*Zp)]; o=[]; hue=np.median(L[int(-Y0*Zp):int((.6-Y0)*Zp),int((.27-X0)*Zp):int((.33-X0)*Zp)].reshape(-1,3),0); hue=np.r_[0,hue[1:]]/max(np.hypot(*hue[1:]),4.)
    s=L[y]@(np.array([1.,0,0])+hue)       # brightness and tint of the strip together
    for sg in(-1,1):
        best=0
        for x in np.arange(.18,.285,.01):
            for sl in(-4,-2,0,2,4):
                X=lambda d:((sg*(x+d)-X0)*Zp+np.linspace(-sl,sl,s.shape[0])/2).astype(int).clip(0,s.shape[1]-1); r=np.arange(s.shape[0]); a,b,m=s[r,X(-.06)],s[r,X(.05)],s[r,X(0)]
                best=max(best,float(np.median(m-a)) if sg>0 else float(np.median(m-np.maximum(a,b))),)
        o.append(best)
    return o
def plus(c):
    """height of the round white plus sign on the plate (small bright colourless blob), None if there is none"""
    L=lab(c); w=(L[...,0]-1.2*np.hypot(L[...,1],L[...,2])).astype('f4'); r=.035*Zp; d=cv2.GaussianBlur(w,(0,0),r*.8)-cv2.GaussianBlur(w,(0,0),r*2.2); y0,x0=int((.28-Y0)*Zp),int((-.02-X0)*Zp); q=d[y0:int((.6-Y0)*Zp),x0:int((.17-X0)*Zp)]; y,x=np.unravel_index(q.argmax(),q.shape); return .28+y/Zp,float(q.max())
def which(r,c):
    """terrain + length of the plate + plus sign -> (name, sure)"""
    T,e=r['terrain'],r['end']; y,s=plus(c); r['p']=(round(y,2),round(s,1)); hid=r['note'] is not None
    if T in('grey','green'): return f'{T}{3 if e and e>1.6 else 2}',not hid and e is not None and abs(e-1.6)>.08
    if T=='yellow': return ('yellow3' if e and e>1.4 else 'yellow1'),not hid and e is not None
    if T=='blue': return ('blue2' if s>11 else 'blue1'),abs(s-11)>3
    return ('red2' if y>.47 else 'red1'),s>5 and abs(y-.47)>.03
def check(ph,M,b,c0,t0):
    """is there a spirit plate at this very place? frame line, tint of the strip, a drawing on it, and above it the dark spot or something bright lying there"""
    c=crop(ph,M,c0,t0,(X0,.5,Y0,2.4),Zp); l=lines(c)[1]
    if l<8: return
    r=read(c); L=lab(c); P,A=r['plate']*W3,r['strip']*W3; x,y=np.rint(c0*S).astype(int); q=b[max(0,y-9):y+10,max(0,x-9):x+10]; sh=float(q.max()) if q.size else 0; h=lambda C:np.degrees(np.arctan2(C[2],C[1])); hue=abs((h(A)-h(P)+180)%360-180) if r['terrain']!='grey' else 0
    ins=float(np.median(np.linalg.norm(L[int((.3-Y0)*Zp):int((.55-Y0)*Zp),int((-.12-X0)*Zp):int((.12-X0)*Zp)]-P,axis=-1))); free=sh>.6 and r['dark']>8; cube=r['dark']<-15
    if hue>25 or not 4<ins<22 or not(free or cube) or (r['end'] or 1)<.6: return
    if r['terrain'] in('grey','green') and r['note'] is None and (r['end'] or 9)<1: return     # those plates carry two or three figures, never this short
    n,sure=which(r,c); return dict(name=n,sure=bool(sure),placed=bool(free),at=[float(v) for v in c0],turn=float(t0),spot=sh,dark=r['dark'],end=r['end'],p=[float(v) for v in r['p']],line=l,inside=ins,hue=float(hue))
def look(k,cards):
    """the spirit cards of a photo: which of the ten, whether its cube has left the card"""
    B,ph,M=find(k,cards); b=run(k)[0]; out=[]
    for q in B[:8]:
        if q[0]<40: break
        for c0,t0,e in refine(ph,M,q[1],q[2]):
            o=check(ph,M,b,c0,t0)
            if o: out.append(dict(o,z=q[0],edges=e)); break
    return out
