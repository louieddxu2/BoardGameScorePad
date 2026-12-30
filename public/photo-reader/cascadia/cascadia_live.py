"""Camera preview for loose tiles: finds them once, follows them from frame to frame and says when the photo is good.
The outlines are drawn tile by tile in the true perspective, each with its own small shift."""
import json, time
import cv2 as cv, numpy as np
import cascadia as C
from follow import follow, project

LOOK = .5         # so many seconds after the last look the tiles themselves are looked for again, once the hand is steady: it takes long, and outlines that lag behind a moving picture are of no use
LATE = 3.         # and after so many at the latest
SIZE = 960        # width in which the tiles are looked for
STILL = .05       # most movement per second, in shares of the width, for a sharp photo
FLAT = 62         # more slanted than this the far tiles become too thin to read


class Live:
    def __init__(self):
        self.reset()

    def second(self, *_):
        """One photo is all these boards need."""

    def reset(self):
        self.A = self.grey = self.drawn = None
        self.tiles, self.same, self.cut, self.bad = {}, 0, True, 0
        self.then = self.looked = self.took = 0.

    def frame(self, px, w, h):
        """For the app: a preview picture as red, green, blue, alpha bytes."""
        a = np.frombuffer(px.to_bytes() if hasattr(px, 'to_bytes') else bytes(px), np.uint8).reshape(h, w, 4)
        return json.dumps(self.see(a[..., 2::-1].copy()))

    def see(self, im, now=None):
        now = time.perf_counter() if now is None else now
        h, w = im.shape[:2]
        g = cv.cvtColor(im, cv.COLOR_BGR2GRAY)
        A, move = None, 1.
        if self.A is not None and self.grey.shape == g.shape:
            v = np.vstack([c + C.HEX * r for c in self.tiles.values() for r in (1, .5)])
            A = follow(self.grey, g, self.A, v)
            if A is not None:
                p = np.array(list(self.tiles.values()))
                move = float(np.median(np.hypot(*(project(A, p) - project(self.A, p)).T))) / w
                if move > .25:
                    A = None
                move /= max(now - self.then, .01)
        self.A, self.grey = A, g
        self.then, since = now, now - self.looked
        looked = A is None or since >= max(LATE, 4 * self.took) or move < STILL and since >= LOOK
        if looked:
            t = time.perf_counter()
            f = min(1, SIZE / max(w, h))
            F = np.diag([f, f, 1.])
            if self.A is not None:
                self.A = F @ self.A
            small = cv.resize(im, None, fx=f, fy=f, interpolation=cv.INTER_AREA)
            self.look(small, *small.shape[1::-1])
            if self.A is not None:
                self.A = np.linalg.inv(F) @ self.A
            self.took = time.perf_counter() - t
            self.looked = now + self.took
        if self.A is None:
            return dict(state='search', count=0, take=False)
        q = project(self.A, self.drawn) / [w, h]
        still = move < STILL
        slant = self.slant(w, h)
        return dict(state='follow', side='tiles', pose=self.A.tolist(), count=len(self.tiles), tilt=round(slant, 1), whole=not self.cut,
                    work='check' if still else 'near', take=bool(still and self.ready() and slant < FLAT),
                    tiles=[[*n, *c.round(4).tolist()] for n, c in self.tiles.items()],
                    hexes=q.reshape(-1, 6, 2).round(5).tolist())

    def ready(self):
        """Nothing but a steady hand is missing."""
        return bool(self.same and not self.cut and not self.bad)

    def look(self, im, w, h):
        """Finds the tiles, or corrects and completes the ones that are followed."""
        before = {n: project(self.A, c[None])[0] for n, c in self.tiles.items()} if self.A is not None else {}
        if self.A is None:
            b, T = C.find(im)
        else:
            b = C.known(im, self.A)
            T = C.grow(b, w, h, self.tiles)
            b2 = C.better(b, T, w, h) if len(T) >= 4 else b
            if b2 is not b:
                b, T = b2, C.grow(b2, w, h, {n: C.centre(*n, 1.) for n in T})
        A = []
        if len(T) >= 4:
            A, Hi, see = C.cells(im, b, T)
        self.bad = self.bad + 1 if len(A) < max(4, .7 * len(before)) else 0      # one poor look, such as a blurred frame, is not the end
        if self.bad:
            if len(A) < 4 and not before or self.bad > 3:
                self.reset()
            return
        V = C.seen(b, T)
        back = np.linalg.inv(V) @ Hi
        self.A, self.tiles = V, {a[0]: project(back, a[1][None])[0] for a in A}
        e, at, turn = C.exact(b, [a[1] for a in A], w, h, im)      # drawn as the tiles really lie; followed by their first places, which is steadier
        self.drawn = project(np.linalg.inv(V) @ np.linalg.inv(e['H']), np.vstack([c + C.HEX @ C.turned(t).T for c, t in zip(at, turn)]))
        now = np.array([project(V, c[None])[0] for c in self.tiles.values()])
        size = np.ptp(project(V, next(iter(self.tiles.values())) + C.HEX), 0).max()
        old = np.array(list(before.values())) if before else np.zeros((0, 2))
        stays = len(old) == len(now) and all(np.hypot(*(old - p).T).min() < .3 * size for p in now)
        self.same = self.same + 1 if stays else 0
        self.cut = self.leaves(im, V, see, w, h)

    def leaves(self, im, V, see, w, h):
        """Does the board go on beyond the picture? A fifth of a tile of table has to be in sight all round."""
        l = C.lab(im)
        for n, c in self.tiles.items():
            for m, d in zip(C.near(n), C.STEP):
                if m in self.tiles:
                    continue
                e = C.centre(*d, 1.)
                q = project(V, c + np.vstack([e * .7, e + np.vstack([[0, 0], C.HEX, C.HEX * .75, C.HEX * .5, C.HEX * .25])]))
                inside = ((q >= 0) & (q <= [w - 1, h - 1])).all(1)
                if not inside[0]:
                    return True
                if inside.all():
                    continue
                p = q[inside].round().astype(int)
                k = l[p[:, 1], p[:, 0]]
                if see['bare'].any() and see['bare'][C.key(k)].mean() < .35 and C.HUES[:, C.colour(k, see['light'])].max(0).mean() > .5:
                    return True      # what is cut off looks printed like a tile, not like the table
        return False

    def slant(self, w, h):
        """Degrees between straight down and the line of sight to the tiles."""
        k = C.F * max(w, h)
        M = np.linalg.inv(np.array([[k, 0, w / 2], [0, k, h / 2], [0, 0, 1]])) @ self.A
        n, r = np.cross(M[:, 0], M[:, 1]), M @ np.r_[np.mean(list(self.tiles.values()), 0), 1]
        return float(np.degrees(np.arccos(min(1, abs(n @ r) / np.linalg.norm(n) / np.linalg.norm(r)))))


live = Live()
