"""Cards and spirit cards around the board that was just found: what the phone page asks for."""
import json
import cv2,numpy as np
import core
from card_table import Table,run,S
from card_pose import KIND,PITCH,spot
from card_whole import whole
from card_spirit import look
def units(H,p): q=np.c_[np.atleast_2d(p),np.ones(len(np.atleast_2d(p)))]@H.T; return q[:,:2]/q[:,2:]
def frames(lab,L,S,KIND,PITCH):
    """lab = table from above (S px a cell), L = [(a place of the column, its number, angle), ...] -> for every card (strength, corner, angle, width, height). All cards of a table have the same size."""
    f=cv2.GaussianBlur(lab,(0,0),1.); gx,gy=cv2.Sobel(f,-1,1,0,ksize=3)/8,cv2.Sobel(f,-1,0,1,ksize=3)/8; H,W=lab.shape[:2]
    def hit(P,n): x,y=P[...,0].round().astype(int),P[...,1].round().astype(int); ok=(x>=0)&(y>=0)&(x<W)&(y<H); x,y=x.clip(0,W-1),y.clip(0,H-1); h=np.clip(np.linalg.norm(gx[y,x]*n[0]+gy[y,x]*n[1],axis=-1)/4.,0,1); return np.where(ok,h,.3).mean(-1)
    s=np.linspace(.04,.96,40); Z={}
    def look(m,s0,n,t0,o):
        for t in np.arange(t0-3,t0+3.1,1.):
            a=np.deg2rad(t); r=np.array([np.cos(a),np.sin(a)]); dn=np.array([-r[1],r[0]])
            for k,(dx,dy,w0,h0) in enumerate(KIND):
                X,Y=np.meshgrid(dx+o,dy+n*PITCH+o); c=s0+(X.ravel()[:,None]*r-Y.ravel()[:,None]*dn)*S     # corners
                for z in(.97,1.,1.03,1.06):
                    w,h=w0*z,h0*z; Q=lambda a,b:a[:,None]+(b-a)[:,None]*s[:,None]; A,B,D,E=c,c-w*S*r,c-w*S*r+h*S*dn,c+h*S*dn
                    v=hit(Q(A,B),dn)+hit(Q(A,E),r)+hit(Q(E,D),dn)+hit(Q(B,D),r)-.012*abs(t-t0); i=int(v.argmax()); q=Z.setdefault((k,z),{}); 
                    if m not in q or v[i]>q[m][0]: q[m]=(float(v[i]),c[i],t,w,h)
    for m,q in enumerate(L): look(m,*q,np.arange(-.12,.13,.04))
    for m,q in enumerate(L):
        if max(z[m][0] for z in Z.values())<3: look(m,*q,np.arange(-.48,.49,.06))     # no good edges there: the place itself may have been reckoned a little off
    b=max(Z.values(),key=lambda q:sum(x[0] for x in q.values())) if L else {}; return [b[m] for m in range(len(L))]
def places(k):
    """the cards worth showing, with places in cells of the board, so that two photos of one table can be compared"""
    cards=whole(k); spirits=look(k,cards); u=k.j['u']; M=np.array(k.j['M']); lo=np.array(k.j['lo']); size=lambda p:float(np.linalg.norm(np.diff(units(M,np.array([p,p+[0,1.]])*u),axis=0)))     # pixels of the photo a cell takes there
    spirits=[g for g in spirits if size(np.array(g['at']))>=48]     # smaller, a zero is not believed on any card
    bb,_,_,flat,_=run(k); L=[]
    cards=[c for c in cards if all(np.hypot(*(np.array(c['spot'])/u-g['at']))>.6 for g in spirits)]
    for c in cards: n=c['cubes'] if c['score'] else 0; L.append((spot(np.array(c['at'])/u*S,c['turn'],n,bb,c['kind']) if c['score'] else np.array(c['spot'])/u*S,n,c['turn']))     # where the counted number really was read
    weak=[i for i,c in enumerate(cards) if c['score']==0 or c['score'] and not c['sure']]; edge={}
    if weak: lab=cv2.cvtColor(flat.astype('f4')/255,cv2.COLOR_BGR2LAB); edge=dict(zip(weak,(q[0] for q in frames(lab,[L[i] for i in weak],S,KIND,PITCH))))
    def put(s,t,kind,**more):
        t=np.deg2rad(t); r=np.array([np.cos(t),np.sin(t)]); dn=np.array([-r[1],r[0]]); a=lambda p:(p+lo).round(4).tolist(); return dict(more,mid=a(s+.16*dn),down=a(s+1.16*dn))
    def quad(p,t,kind):
        t=np.deg2rad(t); r=np.array([np.cos(t),np.sin(t)]); dn=np.array([-r[1],r[0]]); w,h=KIND[kind][2:]; return (np.array([p,p-w*r,p-w*r+h*dn,p+h*dn])+lo).round(4).tolist()
    keep=lambda i,c:c['score'] is None or edge.get(i,9)>(2.1 if c['score'] else 3)     # cubes alone prove no card: all four edges have to be there
    out=[put(s/S,t,c['kind'],score=c['score'],more=c['more'],sure=bool(c['sure']),px=size(s/S),quad=quad(np.array(c['at'])/u,c['turn'],c['kind'])) for i,(c,(s,n,t)) in enumerate(zip(cards,L)) if keep(i,c)]
    corner=lambda g:np.array(g['at'])+(lambda t:np.array([.33*np.cos(t)+.35*np.sin(t),.33*np.sin(t)-.35*np.cos(t)]))(np.deg2rad(g['turn']))
    return dict(cards=out,spirits=[put(np.array(g['at']),g['turn'],0,name=g['name'],placed=g['placed'],sure=g['sure'],px=size(np.array(g['at'])),quad=quad(corner(g),g['turn'],0)) for g in spirits])
def cards(rgba,w,h,pose):
    """pose = [side, H] in shares of the photo or in pixels of a picture of this shape: [side, H, [w, h]]"""
    a=np.asarray(rgba.to_py() if hasattr(rgba,'to_py') else rgba,'u1').reshape(h,w,4); side,H,(pw,ph)=json.loads(pose); core.prepare(side)
    return json.dumps(places(Table(cv2.cvtColor(a,cv2.COLOR_RGBA2BGR),side,np.diag([w/pw,h/ph,1.])@np.array(H),core.GRID[side])),default=float)
def surer(a,b):
    """the same card read from two photos: the reading that is sure; if both are but differ, the larger one with a question"""
    a,b=sorted((a,b),key=lambda c:-c['px'])
    if ('name' in a)!=('name' in b): return a if 'name' in a else b     # a spirit card is only named when everything about it agrees
    if a['sure']!=b['sure']: return a if a['sure'] else b
    if a.get('score',0) is None: return b
    same=(a.get('score'),a.get('name'),a.get('placed'))==(b.get('score'),b.get('name'),b.get('placed')); return a if same or not a['sure'] else dict(a,sure=False)
def join(tables):
    """cards of one or two photos of one table. Card = the same when its corner lies at the same place beside the board (NEAR cells); `on` = photo -> where it was seen there"""
    L=[[dict(c,on={n:{q:c[q] for q in('mid','down','quad')}}) for c in t['spirits']+t['cards']] for n,t in enumerate(tables)]; O=L[0]
    for K in L[1:]:
        D=sorted((float(np.hypot(*np.subtract(a['quad'][0],b['quad'][0]))),i,j) for i,a in enumerate(O) for j,b in enumerate(K)); used=set(),set()
        for d,i,j in D:
            if d<NEAR and i not in used[0] and j not in used[1]: used[0].add(i); used[1].add(j); O[i]=dict(surer(O[i],K[j]),on={**O[i]['on'],**K[j]['on']})
        O=O+[c for j,c in enumerate(K) if j not in used[1]]
    return O
NEAR=1.2
def near(G):
    """the neighbours of every cell"""
    G=np.asarray(G,float); D=np.linalg.norm(G[:,None]-G[None],axis=2); u=D[D>0].min(); return [[int(j) for j in np.nonzero((d>0)&(d<1.2*u))[0]] for d in D]
def onto(c,n,pose):
    """the card's places as shares of photo n; None if it is not in that photo"""
    _,H,wh=pose; H=np.array(H); q=c['on'].get(n,c)
    if (np.c_[q['quad']+[q['mid']],np.ones(5)]@H[2]*(H[2]@[*q['mid'],1])<=0).any(): return None     # partly behind the camera
    o={x:(units(H,q[x])/wh).round(5).tolist() for x in('mid','down','quad')}; o.update(mid=o['mid'][0],down=o['down'][0]); return o if n in c['on'] or all(.01<v<.99 for v in o['mid']) else None
def points(read,tables,poses):
    """board and cards together, for the app to count. poses = the photo that is shown, then the other one, tables in the same order; a card outside the shown photo has out=True, and its places are those in the other"""
    read,tables,poses=json.loads(read),json.loads(tables),json.loads(poses); side=poses[0][0]; core.prepare(side); L=[]
    for c in join(tables): o=onto(c,0,poses[0]); L.append(dict({x:c[x] for x in('score','more','name','placed','sure') if x in c},**(o or dict(onto(c,1,poses[1]),out=True))))
    return json.dumps(dict(side=side,near=near(core.GRID[side]),cards=[c for c in L if 'name' in c]+[c for c in L if 'name' not in c],cells=[dict(f=f if str(h).isdigit() and h!='0' and f else '.',h=int(h) if f not in('','.') and str(h).isdigit() else 0,doubt=bool(d)) for f,h,d in zip(read['faces'],read['heights'],read['doubt'])]))
