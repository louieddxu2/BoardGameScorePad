"""The photo with the lamp's shadows taken away, for whoever traces outlines on it.

A shadow belongs to a plane: what a stack or block shades on tops of height h is not what it shades on the board. So each height has its own mask,
and a sample taken for that height is brightened by the lamp's own strength where the mask says shadow."""
import copy
import numpy as np
import cv2 as cv
import batch
import wholeboard as W

CORNER = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]]) / 2


class Lit(W.View):
    @staticmethod
    def of(view, light):
        """A View whose colours are asked for by height. Without a lamp nothing is taken away."""
        s = copy.copy(view)
        s.__class__ = Lit
        s.lamp = light if light and light['ok'] else None
        s.raw = s.lab = cv.cvtColor(s.image, cv.COLOR_BGR2LAB).astype('f')
        if s.lamp:
            s.bright = np.uint8(np.clip(s.image * np.asarray(s.lamp['gain'], 'f'), 0, 255))
            s.bright_lab = cv.cvtColor(s.bright, cv.COLOR_BGR2LAB).astype('f')
            s.shade = np.zeros((5,) + s.image.shape[:2], 'f')
        return s

    def tip(s, x, H):
        L = s.lamp
        return x + H / (1 - H * L['z']) * (L['step'] + L['z'] * (x - L['centre']))

    def cast(s, x, low, high):
        """x: outline, on the board, of something that reaches from height low to height high"""
        if not s.lamp or high * s.lamp['z'] >= 1:
            return
        for h in range(5):
            if high > h:
                q = np.vstack([s.tip(x, max(low - h, 0)), s.tip(x, high - h)])
                cv.fillConvexPoly(s.shade[h], cv.convexHull(np.rint(W.proj(s.T0[h], q)).astype('i')), 1.)

    def cast_block(s, b, h):
        x, y, t, a, tall = b[1]
        c, n = np.cos(t), np.sin(t)
        s.cast(CORNER * a @ np.array([[c, n], [-n, c]]) + [x, y], h, h + tall)

    def colours(s, p, h, lab=True):
        """Colours at photo points p (..., 2), asked for height h"""
        q = p.reshape(-1, p.shape[-2], 2).astype('f')
        k = lambda im: cv.remap(im, q, None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
        z = k(s.raw if lab else s.image).astype('f')
        if s.lamp:
            m = k(s.shade[h])[..., None]
            if m.any():
                z = z * (1 - m) + k(s.bright_lab if lab else s.bright) * m
        return z.reshape(p.shape[:-1] + (3,))

    def profile(s, h, c, rad, reach, n=41):
        t, w, g = batch.profile(s, s.T0[h][None], c[None], rad[None], reach, n, [h])
        return t, w[0], g[0]

    def worths(s, i, H, C, size, clear):
        """`worth` for several outlines of one cell at once"""
        u, H, n = W.ring(90), np.asarray(H), len(C)
        c, rad, T0 = s.G[i] + np.array([r[0] for r in C]), np.array([r[1] for r in C]), np.asarray(s.T0)
        L = np.r_[H, H - 1]
        cc, rr = np.r_[c, c], np.r_[rad, rad]
        q = W.plane(T0[L], cc[:, None] + u * rr[..., None])
        seen = clear(q.reshape(-1, 2)).reshape(2 * n, 90)
        front = q[..., 1] > W.plane(T0[L], cc[:, None])[..., 1]
        w = batch.profile(s, T0[L], cc, rr, .03, 25, L)[1]
        x = W.plane(T0[H], (c[:, None, None] + u[None, :, None] * (rad[..., None] - [.03, .045, .06])[..., None]).reshape(n, -1, 2)).astype('f')
        x = batch.ask(s, x.reshape(n, 90, 3, 2), H, True).mean(2)
        out = []
        for a, r in enumerate(C):
            k = seen[a]
            top = np.minimum(w[a, :, 8:17].max(1), 40)[k].mean() if k.any() else 0
            q = x[a][k]
            even = (np.linalg.norm(q - np.median(q, 0), axis=1) < W.OPT['trace_even']).mean() if len(q) else 0
            k = seen[n + a] & front[n + a]
            side = np.minimum(w[n + a, :, 6:19].max(1), 30)[k].mean() if k.sum() > 10 else .6 * top
            out.append(.2 * top + 6 * r[3] + 6 * even + .2 * side - .5 * (r[0] @ r[0]) / .14 ** 2 - .7 * abs(rad[a].mean() / W.RADIUS / size - 1) / .015 - 2 * max(0, rad[a].std() / rad[a].mean() / .035 - 1))
        return out

    def worth(s, i, h, r, size, clear):
        """As View.worth, with the shadows taken away. How well an outline fits: it lies on an edge all round, its own side ends on an edge too, it is over its cell, as large and as round as discs are."""
        u, c, rad = W.ring(90), s.G[i] + r[0], r[1]
        def rim(l):
            q = W.proj(s.T0[l], c + u * rad[:, None])
            return s.profile(l, c, rad, .03, 25)[1], clear(q), q[:, 1] > W.proj(s.T0[l], c[None])[0, 1]
        w, k, _ = rim(h)
        top = np.minimum(w[:, 8:17].max(1), 40)[k].mean() if k.any() else 0
        q = W.proj(s.T0[h], (c + u[:, None] * (rad[:, None] - [.03, .045, .06])[..., None]).reshape(-1, 2)).astype('f')      # a face is flat: just inside its rim it has one colour all round
        q = s.colours(q.reshape(90, 3, 2), h).mean(1)[k]
        even = (np.linalg.norm(q - np.median(q, 0), axis=1) < W.OPT['trace_even']).mean() if len(q) else 0
        w, k, front = rim(h - 1)
        k = k & front
        side = np.minimum(w[:, 6:19].max(1), 30)[k].mean() if k.sum() > 10 else .6 * top
        return .2 * top + 6 * r[3] + 6 * even + .2 * side - .5 * (r[0] @ r[0]) / .14 ** 2 - .7 * abs(rad.mean() / W.RADIUS / size - 1) / .015 - 2 * max(0, rad.std() / rad.mean() / .035 - 1)
