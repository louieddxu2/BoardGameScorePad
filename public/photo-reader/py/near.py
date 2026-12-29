"""How many discs, told by the other stacks of the same photo. Asked after the shadows, only between heights that were nearly level.

What comes below a foot, the shadow and then the board, looks alike under stacks of like height that stand close by. So each height a cell may have is
held against the surely read stacks of that height or one off: under which of them does the photo look like that? Nothing is known about light or thickness,
for whatever is reckoned wrongly in this photo is reckoned equally wrongly for its neighbours."""
import cv2 as cv
import numpy as np
import shadowlen
import under
import wholeboard as W

SET = dict(level=.6, more=.2, like=.35, sure=.3, off=1, count=4, high=1.5, seen=.3)
WIDE, ROWS, DEEP, ABOVE, BELOW = 32, 8, 5, 4, 8        # points along the front, rows a disc, discs looked at; rows above and below the foot


def look(s, i):
    """Called while the walk goes from front to back, so that only what stands in front of the cell hides it: the light below its top, unrolled along the front"""
    h, at, rad = s.show[i]
    v = s.v
    a, r = under.same(s, i, W.proj(v.T0[h], s.G[i] + at + s.u * rad[:, None]), 4)
    G, u = s.G[i] + a, s.up(i, 4)
    R = np.array([[-u[1], u[0]], [u[0], u[1]]])
    b = W.proj(v.T0[4], G + np.array([[0, 0], R[0] * .1]))
    R[0] *= np.sign((b[1] - b[0])[0]) or 1
    w = np.linspace(-1, 1, WIDE) * 1.25
    y = np.sin(w)[:, None] * R[0] - np.cos(w)[:, None] * R[1]
    y = y * np.interp(np.arctan2(y[:, 1], y[:, 0]) % (2 * np.pi), np.arange(91) * np.pi / 45, np.r_[r, r[0]])[:, None]
    disc = v.T0[1] - v.T0[0]
    p = np.stack([W.proj(v.T0[4] - disc * z, G + y) for z in (np.arange(ROWS * DEEP) + .5) / ROWS])
    if not hasattr(v, 'dim'):
        v.dim = cv.GaussianBlur(v.image.astype('f'), (0, 0), 1.5)
    z = cv.remap(v.dim, p[..., 0].astype('f'), p[..., 1].astype('f'), cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE) / np.float32(v.floor_bgr)
    q = p.reshape(-1, 2)
    ok = np.asarray(s.clear(q)) & (q >= 0).all(1) & (q[:, 0] < v.image.shape[1] - 1) & (q[:, 1] < v.image.shape[0] - 1)
    s.below[i] = np.log(np.maximum(z @ np.float32([.114, .587, .299]), .03)), ok.reshape(p.shape[:2])


def apart(s, i, h, sure):
    """How unlike the closest examples the photo looks below the foot, were the stack h discs high; None without an example"""
    cut = lambda x, h: x[h * ROWS - ABOVE:h * ROWS + BELOW]
    a, seen = (cut(x, h) for x in s.below[i])
    d = []
    for j, H in sure.items():
        if j == i or abs(H - h) > SET['off']:
            continue
        b, ok = (cut(x, H) for x in s.below[j])
        ok = ok & seen
        if ok.sum() >= SET['seen'] * ok.size:
            d.append((np.linalg.norm(s.G[i] - s.G[j]) + SET['high'] * abs(H - h), float(np.abs(a - b)[ok].mean())))
    return np.mean([x for _, x in sorted(d)[:SET['count']]]) if d else None


def settle(w):
    read = {i: w.show[i][0] for i in w.below if w.show.get(i)}
    gap = {i: w.score[i][h] - max(x for n, x in enumerate(w.score[i]) if n != h) for i, h in read.items()}
    sure = {i: h for i, h in read.items() if gap[i] >= SET['sure'] and i not in w.unlike}
    for i, h in read.items():
        level = [n for n in (h - 1, h + 1) if 1 <= n <= 4 and w.score[i][h] - w.score[i][n] < SET['level']]
        own = apart(w, i, h, sure) if level else None
        if own is None:
            continue
        d = [(x, n) for n in level for x in [apart(w, i, n, sure)] if x is not None and x < min(own - SET['more'], SET['like'])]
        if d:
            shadowlen.take(w, i, min(d)[1])
            w.score[i][min(d)[1]] = max(w.score[i])      # level with the other: the answer is to be checked
    return w
