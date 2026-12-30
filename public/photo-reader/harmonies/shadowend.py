"""How far the dark reaches, for a stack whose shadow has too soft an end for `shadowlen` (which looks at the few places where it may end).
The light is followed all along the way the end of the shadow takes as the stack grows, from low to high: dark up to its height, lit beyond. Where it turns light is the height.
The surely read stacks of the same photo are the ruler, for the lamp's length may be told wrongly. Only what the end itself and the ruler both say counts, one point, between heights nearly level."""
import cv2 as cv
import numpy as np
import shadowlen
import wholeboard as W

SET = dict(step=.7, seen=.25, sure=.3, refs=4, scatter=.25, fit=.3, own=.35, near=1.)       # dark to lit at least (log); share of the end in sight; a sure reading; stacks for a ruler, how unlike they may be; how close to a whole number of discs by the ruler, by itself
H = np.arange(.25, 5.3, .125)


def ends(w):
    """-> {cell: (where the shadow turns light, in discs, how much, up to where it was in sight)}"""
    s, b = shadowlen.Shadows(w), w.lamp[1]
    e = np.array([np.cos(np.radians(b[1])), np.sin(np.radians(b[1]))])
    step, z, disc, masks, out = b[2] * e, b[3], s.T[1] - s.T[0], [], {}
    for k, h in enumerate(s.read):
        r, m = s.feet[k, h - 1], np.zeros(s.open.shape, 'u1')
        cv.fillConvexPoly(m, cv.convexHull(np.rint(W.proj(s.T[0], np.vstack([r, s.tips(r, h, step, z)]))).astype('i')), 1)
        masks.append(m)
    dark = np.sum(masks, 0, dtype='u1')
    for k, i in enumerate(s.cells):
        h, at, rad = w.show[i]
        top, x, y = W.proj(s.T[h], s.G[i] + at + w.u * rad[:, None]), [], []
        for n in H:
            r = W.proj(np.linalg.inv(s.T[0] + n * disc), top)
            d = r - r.mean(0)
            f = d @ e / np.linalg.norm(d, axis=1) > .5
            q = np.rint(W.proj(s.T[0], s.tips(r, n, step, z)[f])).astype(int)
            q = q[(q >= 0).all(1) & (q[:, 0] < s.wide) & (q[:, 1] < s.tall)]
            q = q[s.open[q[:, 1], q[:, 0]] & (dark[q[:, 1], q[:, 0]] == masks[k][q[:, 1], q[:, 0]])]      # not on a stack, not in another's shadow
            if len(q) >= 4 and len(q) > SET['seen'] * f.sum():
                x.append(n)
                y.append(np.median(s.light[q[:, 1], q[:, 0]]))
        x, y = np.array(x), np.array(y)
        if len(x) < 8:
            continue
        t = np.arange(2, len(x) - 2)
        a, c = np.cumsum(y)[t - 1] / t, (y.sum() - np.cumsum(y)[t - 1]) / (len(y) - t)
        k = np.argmax(np.where(c > a, t * (len(y) - t) * (c - a) ** 2, -1))       # one step from dark to lit, where it fits best
        if c[k] > a[k]:
            gap = np.flatnonzero(np.diff(x[t[k]:]) > .3)
            out[i] = (x[t[k] - 1] + x[t[k]]) / 2, c[k] - a[k], x[t[k]:][gap[0]] if len(gap) else x[-1], x
    return out


def settle(w):
    if not w.lamp[1]:
        return w
    got = {i: q for i, q in ends(w).items() if q[1] >= SET['step']}
    lead = {i: w.score[i][w.show[i][0]] - max(v for n, v in enumerate(w.score[i]) if n != w.show[i][0]) for i in got}
    rule = {i: q[0] / w.show[i][0] for i, q in got.items() if lead[i] >= SET['sure']}
    w.ends, new = got, {}
    for i, q in got.items():
        r, h = np.array([v for j, v in rule.items() if j != i]), w.show[i][0]
        if i in w.shadow or len(r) < SET['refs']:
            continue
        a = np.median(r)
        n = int(round(q[0] / a))
        if (np.median(np.abs(r - a)) > SET['scatter'] * a or not 1 <= n <= 4 or n == h or abs(q[0] / a - n) >= SET['fit'] or abs(q[0] - n) > SET['own']
                or w.score[i][h] - w.score[i][n] > SET['near'] or q[2] < max(h, n) or q[3][0] > min(h, n)):       # both ends must lie in sight
            continue
        new[i] = n
    for i, n in new.items():
        w.score[i][n] += SET['near']
        w.shadow[i] = n
        shadowlen.take(w, i, n)
    return w
