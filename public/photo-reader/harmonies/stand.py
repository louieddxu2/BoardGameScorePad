"""Something small standing on a top, anywhere on it and turned any way: an upright block. Its place, turn, side and height are fitted
to the photo's edges, the way a top's outline is. Front to back: what a nearer stack or block hides says nothing."""
import numpy as np
import cv2 as cv
import wholeboard as W

SET = dict(side=.33, tall=1.05, reach=.3, step=.06, turns=6, full=26., apart=.03, unlike=15.)
FOOT = np.stack(np.meshgrid(*[np.linspace(-.38, .38, 4)] * 2), -1).reshape(-1, 2)
CORNER = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]]) / 2


class Stand:
    def __init__(s, v, clear, **k):
        s.v, s.clear, s.o = v, clear, dict(SET, **k)
        s.A, s.V = np.asarray(v.T0[0], float), np.asarray(v.T0[1], float)[:, 2] - np.asarray(v.T0[0], float)[:, 2]
        if not hasattr(v, 'lab'):
            v.lab = cv.cvtColor(v.image, cv.COLOR_BGR2LAB).astype('f')
        s.lab = cv.GaussianBlur(v.lab, (0, 0), 1.)
        s.pit = float(np.linalg.norm(np.diff(W.proj(v.T0[0], v.G.mean(0) + np.array([[-.5, 0], [.5, 0]])), axis=0)))

    def at(s, x, z):
        """Photo points of places x (..., 2) at height z in discs."""
        z = np.broadcast_to(np.asarray(z, float), x.shape[:-1])
        q = x @ s.A[:, :2].T + s.A[:, 2] + z[..., None] * s.V
        return q[..., :2] / q[..., 2:]

    def pick(s, p):
        q = p.reshape(-1, 2).astype('f')
        n, k = len(q), -len(q) % 1024
        q = np.concatenate([q, np.zeros((k, 2), 'f')]).reshape(-1, 1024, 2)
        return cv.remap(s.lab, q, None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE).reshape(-1, 3)[:n].reshape(p.shape[:-1] + (3,))

    def boxes(s, h, P):
        """P: rows of x, y, turn, side, height -> the outline of each in the photo, 6 corners in order (a block seen from above shows six)."""
        c, n = np.cos(P[:, 2]), np.sin(P[:, 2])
        k = CORNER[None] * P[:, 3, None, None]
        x = np.stack([k[..., 0] * c[:, None] - k[..., 1] * n[:, None], k[..., 0] * n[:, None] + k[..., 1] * c[:, None]], -1) + P[:, None, :2]
        lo, hi = s.at(x, h), s.at(x, h + P[:, 4, None])
        # seen from any side the outline is the largest of the four ways round
        r, best, size = np.arange(4), None, None
        Q = np.stack([np.stack([lo[:, j], lo[:, (j + 1) % 4], hi[:, (j + 1) % 4], hi[:, (j + 2) % 4], hi[:, (j + 3) % 4], lo[:, (j + 3) % 4]], 1) for j in r]
                     + [np.stack([lo[:, j], lo[:, (j + 1) % 4], hi[:, (j + 1) % 4], hi[:, (j + 2) % 4], hi[:, (j + 3) % 4], hi[:, j]], 1) for j in r], 1)
        n = np.roll(Q, -1, 2)
        area = np.abs((Q[..., 0] * n[..., 1] - Q[..., 1] * n[..., 0]).sum(-1))
        j = area.argmax(1)
        return Q[np.arange(len(P)), j], None

    def mark(s, h, P, face, inside, spots):
        """How well each block fits: its outline on edges; what lies in it unlike the face it stands on."""
        q, near = s.boxes(h, P)
        t = np.linspace(.08, .92, 8)[None, None, :, None]
        e = np.roll(q, -1, 1) - q
        p = (q[:, :, None] * (1 - t) + np.roll(q, -1, 1)[:, :, None] * t)
        n = np.stack([e[..., 1], -e[..., 0]], -1)
        n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
        n *= np.where(((p.mean(2) - q.mean(1)[:, None]) * n).sum(-1) < 0, -1, 1)[..., None]
        g = s.o['apart'] * s.pit * n[:, :, None]
        out, inn = s.pick(p + g), s.pick(p - g)
        see = s.clear((p + g * 0).reshape(-1, 2)).reshape(p.shape[:3])
        w = np.linalg.norm(e, axis=-1)[..., None] * see
        d = np.linalg.norm(out - inn, axis=-1)
        on = (inside(p + g * 1.) if inside else np.zeros(p.shape[:3], bool))
        good = np.minimum(d / s.o['full'], 1)
        f = np.minimum(np.linalg.norm(out - face, axis=-1) / s.o['full'], 1)
        good = np.where(on, good - .5 * f, good)           # over its own face the other side is that face
        # what on the top is unlike the face lies in the block, the rest of the top is clean
        y, odd = spots
        g2 = np.roll(q, -1, 1) - q
        side = g2[:, :, None, 0] * (y[None, None, :, 1] - q[:, :, None, 1]) - g2[:, :, None, 1] * (y[None, None, :, 0] - q[:, :, None, 0])
        in_ = (side >= 0).all(1) | (side <= 0).all(1)
        ni, no = in_.sum(1), (~in_).sum(1)
        tell = (in_ @ odd) / np.maximum(ni, 1) - (~in_ @ odd) / np.maximum(no, 1)
        tell = np.where((ni < 6) | (no < 6), 0, tell)
        # it covers the spot it stands on: the foot and the body above it do not look like the face
        k = (FOOT[None] * P[:, 3, None, None])
        ca, sa = np.cos(P[:, 2])[:, None], np.sin(P[:, 2])[:, None]
        k = np.stack([k[..., 0] * ca - k[..., 1] * sa, k[..., 0] * sa + k[..., 1] * ca], -1) + P[:, None, :2]
        k = np.concatenate([s.at(k, h), s.at(k, h + .5 * P[:, 4, None]), s.at(k, h + P[:, 4, None])], 1)
        sk = s.clear(k.reshape(-1, 2)).reshape(k.shape[:2])
        off = np.linalg.norm(s.pick(k) - face, axis=-1) > s.o['unlike']
        nf = len(FOOT)
        foot = (off * sk)[:, :nf].sum(1) / np.maximum(sk[:, :nf].sum(1), 1)
        foot = np.where(sk[:, :nf].sum(1) < 4, .6, foot)
        ws = w.sum((1, 2))
        full = (np.linalg.norm(e, axis=-1)[..., None] * np.ones(8)).sum((1, 2))
        each = (good * see).sum(2) / np.maximum(see.sum(2), 1)
        each = np.where(see.sum(2) > 2, each, np.nan)
        m = (good * w).sum((1, 2)) / np.maximum(ws, 1e-6)
        sort = np.sort(np.where(np.isnan(each), 9, each), 1)
        weak = np.where(sort[:, 1] < 9, sort[:, :2].mean(1), 0)     # all sides count: two lucky lines are no block
        o = (off * sk).sum(1) / np.maximum(sk.sum(1), 1)
        return .6 * m + .4 * weak + .3 * (o - 1) + .3 * (foot - 1) + .8 * (tell - .6) - np.where(ws < .3 * full, .3, 0), ws / np.maximum(full, 1e-6), q

    def find(s, i, h, c, rad, side=None, tall=None):
        """The best block on the top of cell i (outline: place c from the cell, radius rad per spoke) -> mark, parameters, outline, share seen"""
        G, u = s.v.G[i] + c, W.ring(len(rad))
        rim = s.at(G + u * rad[:, None], h)
        H = np.linalg.inv(s.A + np.outer(s.V * h, [0, 0, 1]))
        mean = rad.mean()

        def inside(p):
            z = W.proj(H, p.reshape(-1, 2)) - G
            return (np.linalg.norm(z, axis=1) < mean * .95).reshape(p.shape[:-1])
        ang = np.arange(len(rad)) * 2 * np.pi / len(rad)

        def on(P):
            c_, n_, k = np.cos(P[:, 2]), np.sin(P[:, 2]), CORNER[None] * P[:, 3, None, None]
            x = np.stack([k[..., 0] * c_[:, None] - k[..., 1] * n_[:, None], k[..., 0] * n_[:, None] + k[..., 1] * c_[:, None]], -1) + P[:, None, :2] - G
            lim = np.interp(np.arctan2(x[..., 1], x[..., 0]) % (2 * np.pi), np.r_[ang, 2 * np.pi], np.r_[rad, rad[0]])
            return (np.linalg.norm(x, axis=-1) <= lim * 1.02).all(1)
        a = np.stack(np.meshgrid(*[np.linspace(-.46, .46, 21)] * 2), -1).reshape(-1, 2)
        a = a[np.linalg.norm(a, axis=1) < .94 * np.interp(np.arctan2(a[:, 1], a[:, 0]) % (2 * np.pi), np.r_[ang, 2 * np.pi], np.r_[rad, rad[0]])]
        far = np.linalg.norm(a, axis=1) / np.interp(np.arctan2(a[:, 1], a[:, 0]) % (2 * np.pi), np.r_[ang, 2 * np.pi], np.r_[rad, rad[0]])
        a = s.at(G + a, h)
        k = s.clear(a)
        a, far = a[k], far[k]
        if len(a) < 40:
            return None
        z = s.pick(a)
        d = np.linalg.norm(z[:, None] - z[None, ::3], axis=2)
        # the face shows its colour round the rim, most of all at the front: what stands on it rises away from there
        y = (a[:, 1] - rim[:, 1].min()) / np.ptp(rim[:, 1])
        y = np.where(far > .6, .3 + 1.4 * np.clip(y, 0, 1), .25)
        face = np.median(z[d[:, ((d < 14) * y[:, None]).sum(0).argmax()] < 14], 0)
        spots = a, np.clip((np.linalg.norm(z - face, axis=1) - 10) / 14, 0, 1)
        t = np.arange(-s.o['reach'], s.o['reach'] + 1e-6, s.o['step'])
        x = np.stack(np.meshgrid(t, t), -1).reshape(-1, 2)
        x = x[np.linalg.norm(x, axis=1) <= s.o['reach']]
        S = [side or s.o['side']]
        Z = [tall or s.o['tall']]
        P = np.array([[*(G + y), r, a_, b_] for y in x for r in np.arange(s.o['turns']) * np.pi / 2 / s.o['turns'] for a_ in S for b_ in Z])
        P = P[on(P)]
        m, _, _ = s.mark(h, P, face, inside, spots)
        P = P[np.argsort(-m)[:12]]
        rg = np.random.default_rng(0)
        for w in (1., .6, .35, .2):
            D = rg.normal(size=(40, 5)) * [.03, .03, .13, .0 if side else .02, .0 if tall else .06] * w
            D[0] = 0
            Q = (P[:, None] + D).reshape(-1, 5)
            Q[:, 3], Q[:, 4] = np.clip(Q[:, 3], .2, .5), np.clip(Q[:, 4], .5, 1.8)
            Q = Q[on(Q)]
            m, _, _ = s.mark(h, Q, face, inside, spots)
            m = m.reshape(-1)
            P = Q[np.argsort(-m)[:12]]
        m, seen, q = s.mark(h, P[:1], face, inside, spots)
        return float(m[0]), P[0], q[0], float(seen[0]), face
