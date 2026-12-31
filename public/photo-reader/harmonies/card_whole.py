"""whole.py k ... : the score of every card on the table, by program only -> res_<k>.json
A card is taken when its outline and its column agree: a clear number on its place proves the card, without one the outline has to be very good.
Every card found gets its most likely score; sure=False where the player should look again."""
import itertools,numpy as np,cv2
from card_pose import poses,column,spot,S,PITCH,KIND
from card_digit import read,plate,P
WITH,ALONE,SURE,SMALL=2.6,3.0,.7,55     # outline with a number, outline of cubes only; a clear number; px of the photo per place
TINT,WEAK=25,.7     # a bare place is printed in the tint of its own card's strip, only darker: degrees apart, share of the strip's colour
def tint(c,t,kd,lab):
    """how far the colour at a point is from the card's own strip: (degrees, share of its strength)"""
    r=np.array([np.cos(np.deg2rad(t)),np.sin(np.deg2rad(t))]); dn=np.array([-r[1],r[0]]); g=lambda p,x,y:lab[max(round(p[1]-y*S),0):max(round(p[1]+y*S)+1,0),max(round(p[0]-x*S),0):max(round(p[0]+x*S)+1,0),1:].reshape(-1,2)
    A=np.concatenate([g(c-(.115 if kd==0 else .09)*S*r+(KIND[kd][1]+y)*S*dn,.03,.2) for y in(1.,1.6,2.2,2.8,3.3)]); A=np.median(A,0) if len(A) else np.zeros(2)
    def of(p):
        m=g(p,.17,.17)
        if not len(m) or np.hypot(*A)<8: return 180.,9.     # a grey strip has no tint
        w=float(np.percentile(np.hypot(*m.T),85)); m=np.median(m,0); d=np.degrees(np.arctan2(m[1],m[0])-np.arctan2(A[1],A[0])); return abs((d+180)%360-180),w/float(np.hypot(*A))
    return of
def look(c,t,kd,b,am,ph,M,ins,lab):
    """places 0..4: ('cube'|'bare'|'?'|'out'|'', clear number or None, spot, amber, reading)"""
    R=[]; own=None; of=tint(c,t,kd,lab); dx,dy=KIND[kd][:2]; r=np.array([np.cos(np.deg2rad(t)),np.sin(np.deg2rad(t))]); dn=np.array([-r[1],r[0]])
    for i,(s,a) in enumerate(column(c,t,b,am,kd)):
        x,y=np.rint(c-dx*S*r+(dy+i*PITCH)*S*dn).astype(int)
        if not(0<=x<b.shape[1] and 0<=y<b.shape[0] and ins[y,x]): R.append(('out',None,s,a,[],False)); continue
        q=spot(c,t,i,b,kd); x,y=np.rint(q).astype(int).clip(0,[b.shape[1]-1,b.shape[0]-1]); mid=float(am[y,x])     # amber on the spot itself, not beside it
        rd=read(plate(ph,M,q,t)) if s>.4 and (a<.7 or s>.6) else []; v,n=rd[0] if rd else (0,None); lead=v-rd[1][0] if rd else 0; clear=v>=SURE and v+lead>.8 and lead>.045 and n>1
        if clear:
            g=paper(plate(ph,M,q,t))
            if own is None: own=g
            elif np.hypot(*(g-own))>OTHER: R.append(('',None,s,a,[],'other')); break     # the next card under or over this one
        d,w=of(c-dx*S*r+(dy+i*PITCH)*S*dn) if a>.35 and s>.7 and clear else (180.,9.); ink=d<TINT
        if a>.35 and not(ink and w<WEAK) and not(s>.7 and mid<.15) and not(s>.6 and clear and (mid<.15 or s>.7 and a<.6)): k='cube'
        elif s>.4 and clear: k='bare'
        elif s>.55 or (a>.15 and s>.4): k='?'
        else: k=''
        R.append((k,n if k=='bare' else None,s,round(mid,2) if s>.6 else a,rd,ink and k=='cube'))
        if not k: break
    return R
PALE_CUBE=.2     # share of amber on a place whose cube is out of focus
SERIES=[(9,4),(11,5),(12,5),(12,6),(18,8),(13,8,4),(14,9,4),(15,9,4),(16,9,4),(16,10,4),(17,10,5),(18,11,5),(13,8,4,2),(14,9,5,2),(15,10,6,3),(17,12,8,5),(17,12,8,5,2)]     # this game's number columns: figures, no pictures
def series(R,i0):
    """the known column that agrees best with all bare places from place i0 down -> (agreement, first number, lead over a column with another first number, what else it might be: other columns, then the places above and below in this one)"""
    if not all(q[4] for q in R): return None
    o={}; by={}
    for s in SERIES:
        if len(s)<i0+len(R) or len(s)==5 and len(R)<2: continue      # five places can be read into many pictures: one number is no proof, nor are weak ones
        v=0
        for q,n in zip(R,s[i0:]): d={b:a for a,b in q[4]}; v+=d.get(n,min(d.values())-.05)
        if len(s)==5 and v/len(R)<.65: continue
        if v/len(R)>o.get(s[i0],-9): o[s[i0]]=v/len(R); by[s[i0]]=s[max(i0-1,0):i0+2]
    if not o: return None
    z=sorted(((v,n) for n,v in o.items()),reverse=True); return z[0][0],z[0][1],(z[0][0]-z[1][0])*len(R) if len(z)>1 else 1.,[n for _,n in z[1:3]]+[n for n in by[z[0][1]] if n!=z[0][1]]
OTHER=25     # number plates of one card share a colour; this far apart in tint they belong to two cards
def paper(p):
    """tint of the number plate"""
    h,w=p.shape[:2]; l=cv2.cvtColor(p.astype('f4')/255,cv2.COLOR_BGR2LAB)[round(h/2-.07*P):round(h/2+.07*P),round(w/2-.09*P):round(w/2+.09*P)].reshape(-1,3); return np.median(l[l[:,0]>np.percentile(l[:,0],50)],0)[1:]
def likely(R):
    """the numbers of the bare places together: they fall from top to bottom, so each helps the others"""
    L=[[(v,n) for v,n in q[4][:6] if n>1] for q in R]
    if not all(L): return None
    best=max((z for z in itertools.product(*L) if all(x[1]>y[1] for x,y in zip(z,z[1:]))),key=lambda z:sum(v for v,_ in z),default=None); return best[0] if best and best[0][0]>=.5 else None
def whole(k):
    K,u,f,b,am,ins=poses(k); j=k.j; M=np.array(j['M'])@np.diag([u/S,u/S,1.]); ph=k.ph; lab=cv2.cvtColor(f.astype('f4')/255,cv2.COLOR_BGR2LAB); cells=(k.cells-j['lo'])*S; taken=[]; firsts=[]; boxes=[]; O=[]
    def judge(z):
        c,t,kd=np.array(z[1:3]),z[3],z[8]; dx,dy,w,h=KIND[kd]; a=np.deg2rad(t); r=np.array([np.cos(a),np.sin(a)]); dn=np.array([-r[1],r[0]]); first=c-dx*S*r+dy*S*dn
        if np.hypot(*(cells-first).T).min()<S: return      # on the board, not on a card
        e=c-cells; ex,ey=e@r,-(e@dn)
        if ((ex>.5*S)&(ex<(w-.5)*S)&(ey>.5*S)&(ey<(h-.5)*S)).any(): return      # would lie over the board's cells
        if any(np.hypot(*(first-q))<.4*S for q in taken): return      # the same card, or one place lower on it
        R=look(c,t,kd,b,am,ph,M,ins,lab); ks=[q[0] for q in R]; N=[q[1] for q in R if q[1]]; used=[i for i,q in enumerate(ks) if q]; falls=all(x>y for x,y in zip(N,N[1:])); seen=[i for i in used if ks[i]!='out']
        i0=next((i for i,q in enumerate(ks) if q=='bare'),0); i0-=i0>0 and ks[i0-1]=='?' and bool(R[i0-1][4]) and R[i0-1][4][0][0]>=.5     # a place with some number in sight
        if i0>0 and '?' in ks[:i0] and all(ks[i]=='cube' or ks[i]=='?' and R[i][3]>PALE_CUBE and (not R[i][4] or R[i][4][0][0]<.4) for i in range(i0)):      # pale cubes: amber, no number, and the numbers below fit the column from there on
            run=list(itertools.takewhile(lambda i:R[i][4],range(i0,len(R)))); v=series([R[i] for i in run],i0) if len(run)>1 else None
            if v and v[0]>=.65: ks[:i0]=['cube']*i0; R=[('cube',None,*q[2:5],True) for q in R[:i0]]+R[i0:]
        alone=len(used)==1 and R[-1][5]=='other' and ks[0]=='bare'     # one number peeping out from under another card
        if (len(used)<2 and not alone) or not seen or z[0]<(WITH if N and falls else ALONE) or (len(seen)<len(used) and not N): return
        order=''.join('c' if ks[i]=='cube' else 'b' for i in seen); m=len(order)-len(order.lstrip('c')); m+=len(order[m:])-len(order[m:].lstrip('b'))
        if z[0]<ALONE and m+(len(used)-len(seen))<2 and not alone: return      # cubes on top, bare places below: a weak outline needs two places in that order
        up=first-PITCH*S*dn; x,y=np.rint(up).astype(int)
        if float(b[max(y-4,0):max(y+5,0),max(x-4,0):max(x+5,0)].max(initial=-1))>.55:      # a place above the first: the card starts higher
            v=read(plate(ph,M,up,t))[0]
            if v[0]>=.75 and v[1]>1: return
        n=seen[0]
        while n<len(R) and ks[n]=='cube': n+=1
        mid=[first+i*PITCH*S*dn for i in used]; p=[(lambda q:q[:2]/q[2])(M@[*(mid[0]+[0,d]),1]) for d in(0,S)]; px=float(np.hypot(*(p[1]-p[0]))); rest=[i for i in range(n,len(R)) if ks[i]]
        run=list(itertools.takewhile(lambda i:R[i][0] in('bare','?') and R[i][4] and R[i][4][0][0]>=.5,range(n,len(R)))); bare=[R[i] for i in rest if R[i][0]!='cube']; g=likely(bare) if bare else None; row=series([R[i] for i in run],n) if run else None; row=row if row and row[0]>=.55 else None
        if not rest: s,sure,why=0,n-seen[0]>=2,'only one cube seen'
        elif n==seen[0] and n>0: s,sure,why=None,False,'cut off by the photo'      # what lies above the first bare place is not known
        elif row: s=row[1]; sure=row[0]>=SURE and row[2]>.06 and falls; why='number not clear'
        elif g: return     # numbers no card of this game has: not a card
        else:
            if z[0]<ALONE: return
            s,sure,why=None,False,'place not clear'
        if sure and any(q[5] for q in R[:n]): sure,why=False,'cube or bare?'      # looks like a cube, but in the card's own tint
        if sure and px<(SMALL if s else 48): sure,why=False,'too small'
        return dict(more=list(row[3]) if row else [n for _,n in R[rest[0]][4][:3]] if rest and R[rest[0]][4] else [],score=s,sure=sure,cubes=n,bare=len(N),why='' if sure else why,read=[(*q[:4],q[4][:4]) for q in R],pose=round(z[0],2),kind=kd,turn=t,at=(c/S*u).tolist(),spot=(mid[0]/S*u).tolist(),px=round(px)),mid,(c,r,dn,w,h),z[0]+(1 if N else 0)+.25*len(N)+.05*n
    late=[]
    def take(L):
        for o,mid,box,v in sorted(L,key=lambda q:-q[3]):
            near=lambda p,L:any(np.hypot(*(p-q))<.4*S for q in L); proof=max((q[4][0][0] for q in o['read'] if q[0]=='bare'),default=0)
            if near(mid[0],taken) or any(np.hypot(*(mid[0]-q))<.55*S for q in firsts): continue      # two cards closer than a column's width could not both be read
            if any(near(p,firsts) for p in mid[1:]) and o['read'][0][0]!='bare': continue      # one place higher on it; a card peeping out from under another shows its own number
            if any(.6*S<(c-mid[0])@r<(w-.1)*S and .1*S<(mid[0]-c)@dn<(h-.1)*S for c,r,dn,w,h in boxes) and proof<.8: continue      # in the middle of another card
            taken.extend(mid); firsts.append(mid[0]); boxes.append(box); O.append(o)
    for lot in ([z for z in K if z[0]>=ALONE],[z for z in K if WITH<=z[0]<ALONE]):      # the good outlines first; what they cover need not be looked at again
        L=[q for q in map(judge,lot) if q]; take([q for q in L if q[0]['bare']]); late+=[q for q in L if not q[0]['bare']]
    take(late)      # cards without a number to prove them come last
    return O

