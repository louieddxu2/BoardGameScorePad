"""How many discs, told by how long the shadow on the board is. Asked last, once every height has been read.

The lamp is the one whose shadows end where the board turns light again, for the heights just read. Then the cells are settled against the light:
the stack farthest from the lamp first, for its shadow lies in the open, and so on back towards the lamp. What a settled shadow explains is nobody else's.
The answer counts one point, so it decides only between heights that were nearly level."""
import cv2 as cv
import numpy as np
import wholeboard as W

SET = dict(step=.05, front=.35, seen=.3, mark=.3, second=.5, near=1., wide=.06, least=4)
ANGLES, LENGTHS = range(-180, 180, 15), (.08, .13, .18, .24, .31, .4, .5)


class Shadows:
    def __init__(s, w):
        s.w, v = w, w.v
        s.T, s.G, s.mid = v.T0, w.G, w.G.mean(0)
        s.tall, s.wide = v.image.shape[:2]
        s.light = np.log(cv.GaussianBlur(v.image.astype('f').mean(2) + 8, (0, 0), 1.5))
        s.cells = sorted(w.show)
        s.read = np.array([w.show[i][0] for i in s.cells])
        s.feet = np.zeros((len(s.cells), 4, len(w.u), 2))       # the outline found, laid on the board as the top of 1..4 discs
        hidden = np.zeros((s.tall, s.wide), 'u1')
        for k, i in enumerate(s.cells):
            h, at, rad = w.show[i]
            top = W.proj(s.T[h], s.G[i] + at + w.u * rad[:, None])
            for n in range(4):
                s.feet[k, n] = W.proj(np.linalg.inv(s.T[n + 1]), top)
            cv.fillConvexPoly(hidden, cv.convexHull(np.rint(np.vstack([top, W.proj(s.T[0], s.feet[k, h - 1])])).astype('i')), 1)
        s.open = cv.erode(1 - hidden, np.ones((5, 5), 'u1')) > 0

    def tips(s, r, h, step, z):
        return r + h * (step + z * (r - s.mid)) / (1 - h * z)

    def ends(s, r, h, step, z, taken=None):
        """r: outlines on the board (n, points, 2), h: their heights. -> how much lighter it is just beyond the end of each shadow, and how much of that end is in sight"""
        h, e = h[:, None, None], step / np.linalg.norm(step)
        d = r - r.mean(1, keepdims=True)
        front = d @ e / np.linalg.norm(d, axis=-1) > SET['front']
        tip, see, light = s.tips(r, h, step, z), front.copy(), []
        for k in (-SET['step'], SET['step']):
            q = np.rint(W.proj(s.T[0], (tip + k * e).reshape(-1, 2))).astype(int)
            ok = (q >= 0).all(1) & (q[:, 0] < s.wide) & (q[:, 1] < s.tall)
            q[~ok] = 0
            ok &= s.open[q[:, 1], q[:, 0]]
            if taken is not None:
                ok &= taken[q[:, 1], q[:, 0]] == 0
            see &= ok.reshape(see.shape)
            light.append(s.light[q[:, 1], q[:, 0]].reshape(see.shape))
        n = see.sum(1)
        mark = (np.clip(light[1] - light[0], -.8, .8) * see).sum(1) / np.maximum(n, 1)
        return mark, np.where(n >= SET['least'], n / front.sum(1), 0.)

    def many(s, r, h, Q):
        """`ends` for every way (angle, length, slant) the lamp may stand -> marks (ways, cells), shares in sight"""
        a, z = np.radians([q[0] for q in Q]), np.array([q[2] for q in Q])[:, None, None, None]
        e = np.stack([np.cos(a), np.sin(a)], 1)
        step = (np.array([q[1] for q in Q])[:, None] * e)[:, None, None]
        d = r - r.mean(1, keepdims=True)
        front = np.einsum('npk,wk->wnp', d / np.linalg.norm(d, axis=-1, keepdims=True), e) > SET['front']
        w, n, p = np.nonzero(front)     # only the points at the far end of a shadow are looked at
        x, k, zz = r[n, p], h[n, None], z[w, 0, 0]
        tip = x + k * (step[w, 0, 0] + zz * (x - s.mid)) / (1 - k * zz)
        see, light = np.ones(len(w), bool), []
        for t in (-SET['step'], SET['step']):
            q = np.rint(W.proj(s.T[0], tip + t * e[w])).astype(int)
            ok = (q >= 0).all(1) & (q[:, 0] < s.wide) & (q[:, 1] < s.tall)
            q[~ok] = 0
            see &= ok & s.open[q[:, 1], q[:, 0]]
            light.append(s.light[q[:, 1], q[:, 0]])
        at, size = w * len(r) + n, len(Q) * len(r)
        m = np.bincount(at, see, size)
        mark = np.bincount(at, np.clip(light[1] - light[0], -.8, .8) * see, size) / np.maximum(m, 1)
        return mark.reshape(len(Q), -1), np.where(m >= SET['least'], m / np.maximum(np.bincount(at, minlength=size), 1), 0.).reshape(len(Q), -1)

    def lamp(s):
        """-> (mark, angle, length of the shadow of one disc, slant) or None"""
        r = s.feet[np.arange(len(s.cells)), s.read - 1]

        def best(Q):
            mark, seen = s.many(r, s.read, Q)
            ok = seen > SET['seen']
            v = np.where(ok.sum(1) >= SET['least'], (mark * ok).sum(1) / (ok.sum(1) + 3), -9.)
            return max((float(x),) + q for x, q in zip(v, Q))
        b = best([(a, n, z) for z in (0, .03) for a in ANGLES for n in LENGTHS])
        b = best([(b[1] + a, b[2] * n, z) for z in (0, .01, .02, .04, .06) for a in (-10, -5, 0, 5, 10) for n in (.85, .92, 1, 1.08, 1.17)])
        return b if b[0] > 0 else None

    def answers(s):
        """-> {cell: number of discs}, only where the end of a shadow tells it clearly"""
        out, b = {}, s.lamp() if s.cells else None
        s.w.lamp = s, b
        if b is None:
            return out
        z, step = b[3], b[2] * np.array([np.cos(np.radians(b[1])), np.sin(np.radians(b[1]))])
        at = np.array([s.feet[k, h - 1].mean(0) for k, h in enumerate(s.read)])
        far = np.linalg.norm(at - (s.mid - step / z), axis=1) if z else at @ step
        pitch = np.median(np.linalg.norm(W.proj(s.T[0], s.G + [.5, 0]) - W.proj(s.T[0], s.G - [.5, 0]), axis=1))
        taken, more = np.zeros(s.open.shape, 'u1'), np.ones((2 * int(round(SET['wide'] * pitch)) + 1,) * 2, 'u1')
        for k in np.argsort(-far, kind='stable'):
            i, h = s.cells[k], int(s.read[k])
            mark, seen = s.ends(s.feet[k], np.arange(1, 5), step, z, taken)
            mark = np.where(seen > SET['seen'], mark, -9.)
            a, c = np.argsort(-mark)[:2]
            sc = s.w.score[i]
            if mark[a] >= SET['mark'] and max(mark[c], 0) <= SET['second'] * mark[a] and sc[h] - sc[a + 1] <= SET['near']:
                h = out[i] = int(a + 1)
            r = s.feet[k, h - 1]
            q = cv.convexHull(np.rint(W.proj(s.T[0], np.vstack([r, s.tips(r, h, step, z)]))).astype('i'))
            x, y, wide, tall = cv.boundingRect(q)       # drawn and widened on its own small sheet
            e = len(more)
            x0, y0, x1, y1 = max(x - e, 0), max(y - e, 0), min(x + wide + e, s.wide), min(y + tall + e, s.tall)
            if x1 > x0 and y1 > y0:
                m = np.zeros((y1 - y0, x1 - x0), 'u1')
                cv.fillConvexPoly(m, q - np.array([x0, y0], 'i'), 1)
                taken[y0:y1, x0:x1] |= cv.dilate(m, more)
        return out


def settle(w):
    """Heights the shadows tell are taken over: the outline in the photo stays, only its height changes."""
    s = Shadows(w)
    w.shadow = s.answers()
    for i, n in w.shadow.items():
        w.score[i][n] += SET['near']
        if n != w.show[i][0]:
            take(w, i, n)
    return w


def take(w, i, n):
    """The outline in the photo stays, as the top of n discs."""
    h, at, rad = w.show[i]
    r = W.proj(np.linalg.inv(w.v.T0[n]), W.proj(w.v.T0[h], w.G[i] + at + w.u * rad[:, None])) - w.G[i]
    at = r.mean(0)
    w.out[i], w.at[i], w.show[i] = n, at, (n, at, np.linalg.norm(r - at, axis=1))
    q = w.f.state[i] = dict(h=n, o=at)
    q['f'] = w.f.v.masks(i, n, at)
