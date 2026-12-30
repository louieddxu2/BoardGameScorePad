"""Does a circle look like a top with its side below it? One that does not is suspect: the whole cell is scanned for places where a top could lie, and the likeliest are traced.
Shape only, no colour. Weights (numbers only) come from alike.bin."""
import cv2 as cv
import numpy as np

import batch
from harmonies_pair_features import crop_blur, disc_points, hog, project

WEIGHTS = None
SET = dict(low=.25, step=.05, far=.45, apart=.08, most=6, foot=.5, say=1., seen=.3, same=.08)


def marks(walk, i, circles):
    """circles: (height, _, place, radii, _, _). Near 1: a top and its side; near -1: it lies on a side or on nothing."""
    P = np.stack([disc_points(walk, i, c) for c in circles])
    disc = project(walk.v.T0[1], walk.G[i] + walk.u * .425)
    scale = np.ptp(disc[:, 0]) / 36
    if not hasattr(walk, '_grey_float'):
        im = walk.v.image
        walk._grey_float = cv.cvtColor(np.clip(im, 0, 255).astype('u1'), cv.COLOR_BGR2GRAY)
    im, lo = crop_blur(walk._grey_float, P.reshape(-1, 2), max(round(.45 * scale, 1), .3) if scale > 1.2 else 0., True)
    n = len(P)
    p = P[:, :56 * 80]
    z = cv.remap(im, (p - lo).reshape(-1, 56, 2).astype('f'), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE).reshape(n, 80, 56)
    z = z / float(np.maximum(walk.v.floor_bgr, 1) @ [.114, .587, .299])
    seen = walk.clear(p.reshape(-1, 2)).reshape(n, 80, 56)
    return np.c_[hog(z[:, :56], seen[:, :56], .5), hog(z[:, 56:], seen[:, 56:], .5), np.ones(n)] @ WEIGHTS


def edges(walk):
    """The photo made small (a disc 32 points wide), so that a circle laid a little off still meets its edge: strongest change of any colour channel at every point"""
    v = walk.v
    if not hasattr(v, 'small_edges'):
        a = project(v.T0[1], v.G.mean(0) + walk.u * .425)
        f = min(32 / np.ptp(a[:, 0]), 1.)
        im = cv.GaussianBlur(cv.resize(v.image.astype('f'), None, fx=f, fy=f, interpolation=cv.INTER_AREA), (0, 0), 1.)
        x, y = [cv.Sobel(im, cv.CV_32F, *d) / 8 for d in ((1, 0), (0, 1))]
        k = np.hypot(x, y).argmax(2)[..., None]
        v.small_edges = np.dstack([np.take_along_axis(x, k, 2), np.take_along_axis(y, k, 2)]), f
    return v.small_edges


def ringed(walk, h, c):
    """c: (n, m, 2) points of circles on the board. How well each lies along an edge of the photo at height h, and whether it is in sight"""
    e, f = edges(walk)
    p = project(walk.v.T0[h], c.reshape(-1, 2)).reshape(c.shape)
    t = np.roll(p, -1, 1) - np.roll(p, 1, 1)
    t = np.stack([t[..., 1], -t[..., 0]], -1) / np.linalg.norm(t, axis=-1, keepdims=True)
    g = cv.remap(e, ((p + .5) * f - .5).astype('f'), None, cv.INTER_LINEAR)
    z = np.abs((g * t).sum(-1))
    return np.minimum(z / 8, 1) * z / (np.hypot(g[..., 0], g[..., 1]) + 1), walk.clear(p.reshape(-1, 2)).reshape(z.shape), p[..., 1] > p[..., 1].mean(1, keepdims=True)


def scan(walk, i, p):
    """A circle of fixed size laid all over the cell at every height: where its rim lies on edges and its own side ends on one. -> (height, place) of the likeliest"""
    n = int(round(SET['far'] / SET['step']))
    g = np.arange(-n, n + 1) * SET['step']
    P = np.stack(np.meshgrid(g, g), -1).reshape(-1, 2) + p
    c = (walk.G[i] + P)[:, None] + walk.u[::2] * .425 * walk.size
    R = [ringed(walk, h, c) for h in range(5)]
    out = []
    for h in (1, 2, 3, 4):
        (a, w, _), (b, f, front) = R[h], R[h - 1]
        f = f & front
        part = SET['foot'] * np.minimum(f.sum(1) / 6, 1)        # a foot hidden by what stands in front counts neither way
        z = ((a * w).sum(1) / np.maximum(w.sum(1), 6) + part * (b * f).sum(1) / np.maximum(f.sum(1), 1)) / (1 + part)
        z[w.mean(1) < .15] = -1
        for _ in range(SET['most']):
            k = int(z.argmax())
            if z[k] < 0:
                break
            out.append((h, P[k]))
            z[np.linalg.norm(P - P[k], axis=1) < SET['apart']] = -1
    return out


def circles(walk, i, p):
    """The places of the scan traced to the edge"""
    S = scan(walk, i, p)
    if not S:
        return []
    C = batch.contours(walk.v, i, np.array([h for h, _ in S]), np.array([x for _, x in S]), walk.size, walk.clear)
    out = []
    for (h, _), c in zip(S, C):
        if c and np.linalg.norm(c[0] - p) < .55 and not any(k == h and np.linalg.norm(c[0] - d[0]) < .02 for k, d in out):
            out.append((h, c))
    return out


def settle(walk, i, p, j, rows, x, lean, H, plain, g, found):
    """The leading circle (place j) is looked at. If it is suspect, what the scan finds is weighed with all the others, each by its marks and by how much it looks like a top with its side.
    -> places as for `join`, and whether another circle leads now"""
    look = lambda Q: marks(walk, i, [(int(H[q]), 0, found[q][1][0], found[q][1][1], 0, 0) for q in Q])
    lead = float(look([j])[0])
    if lead >= SET['low']:
        return rows, x, lean, H, plain, g, False
    C = circles(walk, i, p)
    new = [(h, w, c) for (h, c), w in zip(C, walk.judges(i, [h for h, _ in C], [c for _, c in C], p))]
    more = walk.join(i, p, new, rows, x, lean, H, plain, g, found, False)
    H, plain = more[3], more[4]
    Q = [q for q in found if q != j and found[q][1][2] >= SET['seen'] and found[q][0] >= walk.o['sight']]
    z = dict(zip(Q, look(Q))) if Q else {}
    base = {q: plain[q] + found[q][2] for q in Q}
    full = {q: base[q] + SET['say'] * np.clip(z[q], -1, 1) for q in Q}
    clean = [q for q in Q if z[q] >= 0 and found[q][0] >= 8 and found[q][1][2] >= .8 and found[q][1][3] >= .95]
    if clean and found[j][0] < walk.o['sight']:     # a leader that lies on hardly any edge is no top at all
        k = max(clean, key=full.get)
    else:
        k = max(Q, key=full.get, default=j)
        if k != j and full[k] <= plain[j] + found[j][2] + SET['say'] * max(lead, -1.):
            k = j
    if k == j or z[k] < SET['low']:
        walk.unlike.add(i)      # still nothing that looks like a top: to be checked
    if k == j:
        for q in [q for q in found if q >= len(rows)]:
            del found[q]
        return rows, x, lean, H[:len(rows)], plain[:len(rows)], g, False
    # which circle is the top is settled; how high it is, the marks alone say among those on the same rim
    ring = lambda q: project(walk.v.T0[H[q]], walk.G[i] + found[q][1][0] + walk.u * found[q][1][1][:, None])
    a = ring(k)
    g = np.full(len(H), -99.)
    for q in Q:
        if np.linalg.norm(ring(q).mean(0) - a.mean(0)) < SET['same'] * np.ptp(a[:, 0]):
            g[q] = base[q]
    walk.traced[i] = [(int(H[q]), found[q][0]) + tuple(found[q][1][:4]) for q in found]
    return more[:5] + (g, True)


def worse(walk, i, h, c, old):
    """Would the circle found at last no longer look like a top, when the one before did?"""
    a, b = marks(walk, i, [(h, 0, c[0], c[1], 0, 0), (h, 0, old[0], old[1], 0, 0)])
    return a < SET['low'] <= b
