"""Finds the purple cubes on the stacks of a board that was just read, and tells whether another cube stands beside each.

The purple patch is taken away first; then the block model of the reader (stand.py) is asked for another cube. Stacks are gone through from front to back, so that nobody counts the cube of a nearer one."""
import cv2
import numpy as np
import stand
import wholeboard as W

SET = dict(purple=.12, more=.15,        # how purple a cube is at least, and how much more than the top under it
           small=.05, large=.35,        # its size, in cells squared
           foot=.2, grow=.02,           # share of the patch on the top's own face; how much wider than the patch it is taken to be
           mark=.55, apart=.45,         # another cube: how well a block fits there, and how much of it is not covered by the purple one
           alone=.62, span=.36,         # below this one block does not explain all there is; edge of a cube
           weak=.03)
BOX = np.ones((3, 3), 'u1')


class _View:
    pass


def purple(bgr):
    L = cv2.cvtColor(cv2.GaussianBlur(bgr, (0, 0), 1).astype('f4') / 255, cv2.COLOR_BGR2LAB)
    a, b = L[..., 1], L[..., 2]
    return (a > 14) & (b < -14) & (a > -.55 * b)


def _hull(mask, left=0, top=0):
    ys, xs = np.nonzero(mask)
    return cv2.convexHull(np.c_[xs + left, ys + top].astype('i4'))


def find(shown, T, G, image):
    """shown: cell -> (height, place, outline) of every top the reader found; T: board planes of every height.
    -> (cubes, lost): cubes as dict(cell, two, ask, seen, at=outlines of the cubes in the photo), and purple cubes that stand on no top that was found, as dict(cell, at)"""
    o, shape = SET, image.shape[:2]
    cover, claimed, bodies = [np.zeros(shape, 'u1') for _ in range(3)]
    view = _View()
    view.T0, view.G, view.image = T, G, image

    def clear(p):
        q = np.rint(p).astype(int)
        ok = (q >= 0).all(1) & (q[:, 0] < shape[1]) & (q[:, 1] < shape[0])
        ok[ok] = cover[q[ok, 1], q[ok, 0]] == 0
        return ok
    blocks = stand.Stand(view, clear)
    pit = blocks.pit

    def mask(points):
        return cv2.fillConvexPoly(np.zeros(shape, 'u1'), cv2.convexHull(np.rint(np.asarray(points)).astype('i4')), 1)

    # Green is the weakest colour of purple. How much weaker, against the light of this photo, told by the pale floor.
    lg = np.log(cv2.GaussianBlur(image, (0, 0), 1).astype('f4') + 4)
    tint = np.minimum(lg[..., 0], lg[..., 2]) - lg[..., 1]
    blue = lg[..., 0] - lg[..., 2]
    vivid = purple(image)
    grow = max(1, round(o['grow'] * pit))
    floor = mask(blocks.at((G[:, None] + W.ring(24) * .35).reshape(-1, 2), 0)) > 0
    pale = (lg.mean(-1) > np.percentile(lg.mean(-1)[floor], 60)) & floor & (np.ptp(lg, axis=-1) < .45)
    light = float(np.median(tint[pale])) if pale.sum() > 200 else 0.
    grid = np.stack(np.meshgrid(*[np.linspace(-.42, .42, 25)] * 2), -1).reshape(-1, 2)

    out = []
    for i in sorted(shown, key=lambda i: (T[0] @ np.r_[G[i], 1])[2]):
        h, at, rad = shown[i]
        u, c = W.ring(len(rad)), G[i] + at
        rim = blocks.at(c + u * rad[:, None], h)
        body = mask(np.vstack([rim, blocks.at(c + u * rad[:, None], 0)]))
        inside = (mask(rim) > 0) & (cover == 0)
        bodies |= body

        # The colour of the top itself, most of it told by its front.
        p = blocks.at(c + grid[np.linalg.norm(grid, axis=1) < .9 * rad.mean()], h)
        q = np.rint(p[clear(p)]).astype(int)
        if len(q) < 12:
            cover |= body
            continue
        plain = ~vivid[q[:, 1], q[:, 0]]
        q = q[plain] if plain.sum() >= 12 and plain.mean() > .3 else q      # no top is purple; if all of it is, that is the light
        z = lg[q[:, 1], q[:, 0]]
        D = np.linalg.norm(z[:, None] - z[None], axis=2)
        front = .3 + np.clip((q[:, 1] - rim[:, 1].min()) / np.ptp(rim[:, 1]), 0, 1)
        face = np.median(z[D[:, ((D < .2) * front[:, None]).sum(0).argmax()] < .2], 0)
        own = float(min(face[0], face[2]) - face[1])

        # Purple around it, up to where a cube on it can reach.
        x, y, w, l = cv2.boundingRect(np.rint(np.vstack([rim, blocks.at(c + u * rad[:, None], h + 1.2)])).astype('i4'))
        x0, y0 = max(x, 0), max(y, 0)
        cut = np.s_[y0:y + l, x0:x + w]
        size = float(np.ptp(rim[:, 0])) / (2 * rad.mean())
        reddish = own > -.02
        if reddish and face[2] - face[1] > .3:      # on red the blue in it tells
            full = (tint[cut] > o['purple']) & (blue[cut] - (face[0] - face[2]) > .35)
        else:
            full = (tint[cut] > max(o['purple'], own + o['more'])) | (vivid[cut] & (tint[cut] > own + o['more']))
        faint = (tint[cut] > max(light, own + .08) + o['weak']) & (lg[cut].mean(-1) < face.mean() + .35) & (not reddish)
        full &= blue[cut] > -.6      # red lets no blue through
        patch = (full & (cover[cut] == 0)).astype('u1')
        hard = patch.sum() >= o['small'] * size ** 2
        if not hard:
            patch = (faint & (cover[cut] == 0)).astype('u1')
        patch = cv2.morphologyEx(cv2.morphologyEx(patch, cv2.MORPH_CLOSE, BOX, iterations=grow), cv2.MORPH_OPEN, BOX, iterations=grow)
        n, lab, st, _ = cv2.connectedComponentsWithStats(patch)
        best = None
        for j in range(1, n):
            area = st[j, 4] / size ** 2
            foot = float(inside[cut][lab == j].mean())
            if area < o['small'] * (1 if hard else 2) or foot < (o['foot'] if hard else .5):
                continue
            if not hard and st[j, 4] < .75 * cv2.contourArea(_hull(lab == j)):
                continue
            if best is None or st[j, 4] > best[0]:
                best = st[j, 4], j
        cubes = None
        if best:
            on = lab == best[1]
            for j in range(1, n):       # what shines through the middle of a cube may part it in two
                if j != best[1] and st[j, 4] >= .008 * size ** 2:
                    both = on | (lab == j)
                    e = _hull(both)
                    area = cv2.contourArea(e)
                    if max(cv2.minAreaRect(e)[1]) <= 1.55 * o['span'] * size and area <= 1.6 * (o['span'] * size) ** 2 and area <= 1.9 * both.sum():
                        on = both
            one = blocks.find(i, h, at, rad)
            outline = _hull(on, x0, y0)[:, 0]
            first = cv2.dilate(mask(outline), BOX, iterations=grow) & (cover == 0)
            before = cover.copy()
            cover |= first
            other = blocks.find(i, h, at, rad)
            fits, seen, beside = -9., 0., 0.
            if other:
                m = mask(other[2]) > 0
                sight = m & (before == 0)
                fits, seen = other[0], float(sight.sum() / m.sum())
                beside = float((sight & (first == 0)).sum() / max(1, sight.sum()))
            stands, unexplained = round(fits, 2) >= o['mark'] and round(beside, 2) >= o['apart'], bool(one) and round(one[0], 2) < o['alone']
            two = bool(stands or unexplained)
            out.append(dict(cell=int(i), two=two, ask=bool(stands != unexplained or not hard), seen=seen, at=[outline] + ([other[2]] if other and two else [])))
            claimed |= cv2.dilate(first, BOX, iterations=grow)
            cubes = first | (mask(other[2]) if two and other else 0)
        cover |= body
        if cubes is not None:
            cover |= cubes

    # A purple cube no top could claim: the stack under it was misread.
    patch = ((vivid | (tint > .25)) & (blue > -.4) & (claimed == 0) & (bodies > 0)).astype('u1')
    n, lab, st, mid = cv2.connectedComponentsWithStats(cv2.morphologyEx(patch, cv2.MORPH_OPEN, BOX, iterations=grow))
    lost = []
    for j in range(1, n):
        if not o['small'] * 1.8 <= st[j, 4] / pit ** 2 <= o['large']:
            continue
        far = [min(np.linalg.norm(blocks.at(G[i][None], z)[0] - mid[j]) for z in (1, 2, 3, 4)) if i in shown else 1e9 for i in range(len(G))]
        i = int(np.argmin(far))
        if far[i] < .35 * pit:
            lost.append(dict(cell=i, at=_hull(lab == j)[:, 0]))
    return out, lost
