"""Many ellipses or outlines sought at once: the same steps as View.grown and View.contour, without going through them one by one."""
import numpy as np
import cv2 as cv
import wholeboard as W


def proj(H, x):
    """H: (n, 3, 3), x: (n, ..., 2)"""
    s = x.reshape(len(x), -1, 2).astype('f')
    a, b = s[..., 0], s[..., 1]
    h = H[:, :, :, None].astype('f')
    w = 1 / (h[:, 2, 0] * a + h[:, 2, 1] * b + h[:, 2, 2])
    return np.stack([(h[:, 0, 0] * a + h[:, 0, 1] * b + h[:, 0, 2]) * w, (h[:, 1, 0] * a + h[:, 1, 1] * b + h[:, 1, 2]) * w], -1).reshape(x.shape)


def spokes(H, c, u, r):
    """Photo points of c + u * r: c (n, 2), directions u (m, 2), lengths r (n, m, b). x and y apart: long rows are quick, pairs are not"""
    h = H[:, :, :, None, None].astype('f')
    a, b = [(c[:, None, None, k] + u[None, :, None, k] * r).astype('f') for k in (0, 1)]
    w = 1 / (h[:, 2, 0] * a + h[:, 2, 1] * b + h[:, 2, 2])
    out = np.empty(r.shape + (2,), 'f')
    for k in (0, 1):
        out[..., k] = (h[:, k, 0] * a + h[:, k, 1] * b + h[:, k, 2]) * w
    return out


def length(d):
    d = d * d
    s = d[..., 0] + d[..., 1]
    s += d[..., 2]
    return np.sqrt(s, out=s)


def look(im, p):
    """Colours at p (n, a, b, 2)"""
    n, a, b, _ = p.shape
    return cv.remap(im, p.reshape(n * a, b, 2).astype('f'), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE).reshape(n, a, b, 3)


def ask(v, p, H, lab):
    """Colours at p (n, a, b, 2), row k for height H[k]; a view that knows its shadows takes them away"""
    if H is None or not hasattr(v, 'colours'):
        return look(v.lab if lab else v.image, p)
    H, z = np.asarray(H), np.empty(p.shape[:-1] + (3,), 'f')
    for h in np.unique(H):
        z[H == h] = v.colours(p[H == h], int(h), lab)
    return z


def blur(z, sigma, pad):
    """Along the spokes and across them; the first spoke is the neighbour of the last."""
    n, a, b, _ = z.shape
    q = np.concatenate([z[:, -pad:], z, z[:, :pad]], 1).reshape(n * (a + 2 * pad), b, 3)
    return cv.GaussianBlur(q, (0, 0), sigma).reshape(n, a + 2 * pad, b, 3)[:, pad:-pad]


def steps(v):
    """Length of the colour change along the spoke"""
    d = np.empty_like(v)
    d[:, :, 1:-1] = (v[:, :, 2:] - v[:, :, :-2]) * .5
    d[:, :, 0], d[:, :, -1] = v[:, :, 1] - v[:, :, 0], v[:, :, -1] - v[:, :, -2]
    return length(d)


def agreeing(A, d, w, scale, stiff, times=8):
    """Weighted fit of d by A (a, k); points that disagree lose their say. d, w: (n, a)"""
    z = np.zeros((len(d), A.shape[1]))
    AA = A[:, :, None] * A[:, None]
    for _ in range(times):
        r = w / (1 + ((d - z @ A.T) / scale) ** 2) ** 2
        s = r.sum(1)
        M = np.tensordot(r, AA, 1) + np.eye(A.shape[1]) * (stiff[None] * s[:, None, None] + 1e-6)
        z = np.linalg.solve(M, ((r * d) @ A)[..., None])[..., 0]
    return z


def grown(v, i, H, O, free, k, turns=6):
    """Ellipses of size k slid onto the edge from places O at heights H. -> kept, places at their own height, agreement"""
    H, u = np.asarray(H), W.ring(72)
    T, T0, c = np.stack([v.T[h] for h in H]), np.stack([v.T0[h] for h in H]), v.G[i] + np.asarray(O, float)
    q = np.rint(proj(T, c[:, None] + u * W.RADIUS)).astype(int)
    seen = free[np.clip(q[..., 1], 0, v.h - 1) * v.w + np.clip(q[..., 0], 0, v.w - 1)]
    keep = np.flatnonzero(seen.mean(1) >= .4)
    if not len(keep):
        return keep, np.zeros((0, 2)), np.zeros(0)
    T0, c, seen, H = T0[keep], c[keep], seen[keep], H[keep]
    for turn in range(turns):
        reach = .09 if turn < 2 else .054
        t = np.linspace(-reach, reach, 37)
        z = blur(ask(v, spokes(T0, c, u, np.broadcast_to(W.RADIUS * k + t, (len(c), len(u), len(t)))), H, False).astype('f'), 1.6, 5)
        e = steps(z) * np.exp(-.5 * (t / (reach * .7)) ** 2)
        j = e[..., 1:-1].argmax(2) + 1
        y, d = np.take_along_axis(e, j[..., None], 2)[..., 0], t[j]
        w = np.minimum(y / (np.median(y, axis=1, keepdims=True) + 1e-6), 1.5) * (y > 1) * seen
        s = agreeing(u, d, w, .012, np.array([1e-3, 1e-3]))
        c = c + s
    near = (np.abs(d - s @ u.T) < .015) & (w > 0)
    return keep, c - v.G[i], near.sum(1) / np.maximum((w > 0).sum(1), 1)


def profile(v, T0, c, rad, reach, n=41, H=None):
    if not hasattr(v, 'lab'):
        v.lab = cv.cvtColor(v.image, cv.COLOR_BGR2LAB).astype('f')
    m, t = rad.shape[1], np.linspace(-reach, reach, n)
    dt = t[1] - t[0]
    pad = int(np.ceil(.07 / dt))
    q = t[0] + dt * (np.arange(n + 2 * pad) - pad)
    z = blur(ask(v, spokes(np.asarray(T0), c, W.ring(m), rad[..., None] + q), H, True), 1.3, 3)
    C = np.zeros((len(c), m, z.shape[2] + 1, 3), 'f')
    np.cumsum(z, 2, out=C[:, :, 1:])
    a, b = max(1, round(.012 / dt)), round(.065 / dt)
    S = lambda d: C[:, :, pad + d:pad + d + n]
    w = S(1 - a) - S(1 - b) - S(b) + S(a)
    return t, length(w) / (b - a), steps(z[:, :, pad - 1:pad + n + 1])[:, :, 1:-1] / dt * .004


def contours(v, i, H, O, size, clear):
    """View.contour for many starts: list of (place, radii, share seen, share on an edge) or None"""
    u, a, R = W.ring(90), np.arange(90) * np.pi / 45, W.RADIUS
    T0, c = np.stack([v.T0[h] for h in H]), v.G[i] + np.asarray(O, float)
    rad = np.full((len(c), 90), R * size)
    wave = np.stack([f(k * a) for k in (2, 3, 4) for f in (np.cos, np.sin)], 1)
    alive = np.ones(len(c), bool)
    see = lambda: clear(proj(T0, c[:, None] + u * rad[..., None]).reshape(-1, 2)).reshape(len(c), 90)
    for reach, fine, terms in W.OPT['trace']:
        t, w, g = profile(v, T0, c, rad, reach, H=H)
        e = np.sqrt(w * g) if fine else w
        seen = see()
        alive &= seen.mean(1) >= .15
        j = (e * np.exp(-.5 * (t / (reach * .7)) ** 2))[..., 1:-1].argmax(2) + 1
        y, d = np.take_along_axis(e, j[..., None], 2)[..., 0], t[j]
        mid = np.array([np.median(p[q]) if q.any() else 1. for p, q in zip(y, seen)])
        w = np.minimum(y / (mid[:, None] + 1e-6), 1.5) * (y > 2) * seen
        A = np.c_[u, np.ones(90), wave][:, :terms]
        z = agreeing(A, d, w, .01, np.r_[1e-3, 1e-3, .05, [W.OPT['trace_stiff']] * 6][:terms])
        c, rad = c + z[:, :2], np.clip(rad + z[:, 2:] @ A[:, 2:].T, R * size * .93, R * size * 1.07)
    _, w, _ = profile(v, T0, c, rad, .03, 25, H=H)
    seen, on = see(), w[..., 8:17].max(2) > 8
    return [(c[k] - v.G[i], rad[k], float(seen[k].mean()), float(on[k][seen[k]].mean()) if seen[k].any() else 0.) if alive[k] else None for k in range(len(c))]
