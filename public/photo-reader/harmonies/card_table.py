"""The table seen straight from above, told only from the board that was found. Nothing about any card is stored."""
import cv2,numpy as np
S=40; REACH=20.; LEAST=25     # pixels per cell; how far from the middle of the board is looked at, in cells; a place where a cell takes fewer pixels of the photo is too small to read
class Table:
    """ph = photo (BGR), side of the board, H = cells -> pixels of this photo"""
    def __init__(s,ph,side,H,grid):
        s.ph,s.side,s.H,s.kept=ph,side,np.asarray(H,float),{}; s.cells=np.asarray(grid,float); h0,w0=ph.shape[:2]; c=s.cells.mean(0)
        g=np.stack(np.meshgrid(np.arange(-REACH,REACH,.25),np.arange(-REACH,REACH,.25)),-1).reshape(-1,2)+c; q=np.c_[g,np.ones(len(g))]@s.H.T; z0=(np.r_[c,1]@s.H.T)[2]; p=q[:,:2]/q[:,2:]
        ok=(q[:,2]/z0>.35)&(p[:,0]>=0)&(p[:,0]<w0)&(p[:,1]>=0)&(p[:,1]<h0); d=(g+[0,1.])@s.H[:,:2].T+s.H[:,2]; ok&=np.hypot(*(d[:,:2]/d[:,2:]-p).T)>LEAST; ok|=np.hypot(*(g-c).T)<4; lo,hi=g[ok].min(0),g[ok].max(0); u=1500/max(hi-lo)     # the part of the table that is in the photo, never behind the camera
        s.j=dict(M=(s.H@np.array([[1/u,0,lo[0]],[0,1/u,lo[1]],[0,0,1]])).tolist(),u=u,size=tuple(int(x) for x in np.ceil((hi-lo)*u)),side=side,lo=lo.tolist())
def tmpl(t):
    n=8; r=int(.62*S); g=(np.arange(-r*n,r*n)+.5)/(S*n); X,Y=np.meshgrid(g,g); a=np.deg2rad(t); x,y=X*np.cos(a)+Y*np.sin(a),-X*np.sin(a)+Y*np.cos(a); y=y+.17     # middle of the picture = between spot and plate
    v=np.zeros_like(X); w=np.zeros_like(X); w[(x>-.24)&(x<.27)&(y>-.24)&(y<.49)]=1; v[(abs(x)<.17)&(abs(y)<.165)]=-1; v[(abs(x)<.13)&(abs(y-.33)<.115)]=.45
    d=lambda z:cv2.resize(z.astype('f4'),(2*r,2*r),interpolation=cv2.INTER_AREA); return d(v),(d(w)>.5).astype('f4'),r
def run(k):
    """where a printed spot with its number plate may be: likeness, angle, brightness, table in colour, scale"""
    if 'run' in k.kept: return k.kept['run']
    j=k.j; u=j['u']; ph=k.ph; M=np.array(j['M'])@np.diag([u/S,u/S,1.]); W,H=[int(z*S/u) for z in j['size']]; f=cv2.warpPerspective(cv2.GaussianBlur(ph,(0,0),1.),M,(W,H),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderValue=(127,127,127)); L=cv2.cvtColor(f.astype('f4')/255,cv2.COLOR_BGR2LAB)[...,0]; best=np.full((H,W),-1.,'f4'); ang=np.zeros((H,W),'f4')
    for t in np.arange(-20,21,5.):
        v,w,r=tmpl(t); m=cv2.matchTemplate(np.pad(L,r,mode='edge'),v,cv2.TM_CCOEFF_NORMED,mask=w)[:H,:W]; m=np.where(np.isfinite(m),m,-1); s=np.sin(np.deg2rad(t))*.17*S; c=np.cos(np.deg2rad(t))*.17*S; m=cv2.warpAffine(m,np.float32([[1,0,s],[0,1,-c]]),(W,H),borderValue=-1); b=m>best; best[b]=m[b]; ang[b]=t
    k.kept['run']=best,ang,L,f,u; return k.kept['run']
