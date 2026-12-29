"""Preview loop and final grid report. Uses numbers only, never a stored picture.

find  : locate the board in one frame          (first lock)
follow: move the grid to the next frame        (optical flow)
near  : quick look at the near printed outline (skip bad frames)
check : count matching artwork patches         (>= PASS means: capture)
report: after any capture, full grid refinement plus an error estimate for every cell
stacks: colour and height of every cell on that refined grid
"""
import pickle
import io, json, time, types
import numpy as np, cv2 as cv
import core, pair, sidenames, sideway, wholeboard
from core import m, geo

CP = 60            # flattened pixels per cell pitch during the check
PASS = 45          # frames above this were within 1.3% of a pitch after full refinement in tests
LOCK = 25
TILT = 30          # degrees away from straight down; below about 20 the disc heights could not be read
ABOVE = 20         # below this the picture is taken from above: no use for heights, good for the cards beside the board
ENOUGH = 30        # for such a picture: cards need the grid less exact than heights do
TURN = 25          # degrees round the board between the two pictures: from 20 on the tops told the heights apart in tests; from one side they tell nothing
DOUBT = .3        # below this lead over the next best reading a cell is marked for the player to confirm
FOCAL = .8         # focal length / long side of a phone's main camera video, uncropped
CHECK = core.CHECK  # side -> (positions in pitch, descriptors, angles)
_sift = cv.SIFT_create(nfeatures=2500, contrastThreshold=0.012)
_edges = {}


def features(image, mask, p=CP):
    k, d = _sift.detectAndCompute(image, mask)
    if d is None:
        return np.zeros((0, 2)), np.zeros((0, 128), 'f'), np.zeros(0)
    keep = np.array([q.size < p * .6 for q in k])
    x = np.array([q.pt for q in k])[keep]
    d = np.sqrt(d[keep] / (d[keep].sum(1, keepdims=True) + 1e-8))
    return x, d, np.array([q.angle for q in k])[keep]


def edges(G):
    k = G.tobytes()
    if k not in _edges:
        _edges[k] = core.edges_of(G)
    return _edges[k]


def matches(g, H, side, gate, p=CP):
    x, d, a = CHECK[side]
    q = x * p
    c = core.canvas(g, H, p)
    y, e, b = features(c, core.region(q, p, c.shape[:2]), p)
    if len(y) < 4:
        return np.zeros((0, 4))
    near = core.d2(q, y) < (gate * p) ** 2
    turn = np.abs((a[:, None] - b[None] + 180) % 360 - 180) < 25
    S = np.where(near & turn, core.dots(d, e), -1)
    i = S.argmax(1)
    r = np.arange(len(q))
    v = S[r, i]
    k = np.flatnonzero((v > .8) & (S.argmax(0)[i] == r))
    w = np.where(core.d2(y[i[k]], y) > 16, S[k], -1).max(1)
    k = k[np.sqrt(np.maximum(2 - 2 * v[k], 0)) < .9 * np.sqrt(np.maximum(2 - 2 * w, 1e-9))]
    o = np.array([core.X0, core.Y0])
    return np.c_[x[k] + o, m.project(H, y[i[k]] / p + o)]


def check(g, H, side, gates=(.1,)):
    """Returns refined pose and the number of quarter-pitch patches that agree within 3% of a pitch."""
    core.prepare(side)
    G = core.GRID[side]
    for gate in gates:
        q = matches(g, H, side, gate)
        if len(q) < 12:
            return None, 0
        H = core.fit(q, H, g.shape, bal=True)
        if not core.ok_pose(H, G, g.shape):
            return None, 0
    r = np.linalg.norm(m.project(np.linalg.inv(H), q[:, 2:]) - q[:, :2], axis=1)
    return H, len(np.unique(np.floor(q[r < .03, :2] / .25), axis=0))


def find(g, sides=('A', 'B')):
    best = (None, None, 0)
    f = 560 / g.shape[1]
    for s in sides:
        V = [v for i, v in enumerate(core.prepare(s)) if i % 13 in (9, 10, 11, 12)]
        for h in core.search(s, g, V, (f,))[:2]:
            H, n = check(g, h, s, (.2, .1))
            if H is not None and n > best[2]:
                best = (s, H, n)
            if best[2] >= LOCK:
                return best
    return best


def follow(g0, g1, H, G, w=480):
    f = w / g0.shape[1]
    a, b = [cv.resize(q, None, fx=f, fy=f, interpolation=cv.INTER_AREA) for q in (g0, g1)]
    S = np.diag([f, f, 1.])
    v = np.vstack([G[:, None] + geo.unit(6) * r for r in (.577, .29)]).reshape(-1, 2)
    p = m.project(S @ H, v).astype('f')
    p = p[((p > 4) & (p < np.array(a.shape[::-1]) - 4)).all(1)]
    if len(p) < 8:
        return None
    q, st, _ = cv.calcOpticalFlowPyrLK(a, b, p[:, None], None, winSize=(21, 21), maxLevel=3)
    s = st.ravel() > 0
    if s.sum() < 8:
        return None
    W, _ = cv.findHomography(p[s], q[s, 0], cv.RANSAC, 1.5)
    return None if W is None else np.linalg.inv(S) @ W @ S @ H


def tilt(H, G, w, h, focal=None):
    """Degrees between straight down and the line of sight to the board centre.

    Preview frames use the usual phone focal length. Photos may be cropped, so
    theirs is estimated from the perspective of the grid when that is plausible.
    """
    size = max(w, h)
    if focal is None:
        K, _, _, _, ok = geo.camera_basis(H, np.empty((h, w)))
        focal = K[0, 0] / size if ok and K[0, 0] / size > .5 else FOCAL
    M = np.linalg.inv(np.array([[focal * size, 0, w / 2], [0, focal * size, h / 2], [0, 0, 1]])) @ H
    n, r = np.cross(M[:, 0], M[:, 1]), M @ np.r_[G.mean(0), 1]
    return float(np.degrees(np.arccos(min(1, abs(n @ r) / np.linalg.norm(n) / np.linalg.norm(r)))))


def whole(H, G, w, h):
    """Is every cell inside the picture?"""
    q = m.project(H, np.vstack([c + geo.unit(6) / np.sqrt(3) for c in G]))
    return bool((q >= 0).all() and (q <= [w - 1, h - 1]).all())


def near(color, H, G):
    """Share of the near outline that shows a printed edge, and its typical offset in pitch."""
    P, N, no = edges(G)
    P, N = P[:no], N[:no]
    c = m.project(H, P.mean(1))
    q = m.project(H, P.mean(1) + N * .02) - c
    q /= np.linalg.norm(q, axis=1, keepdims=True)
    k = (q[:, 1] > .3) & (c[:, 1] > np.percentile(m.project(H, G)[:, 1], 35))
    d, w = core.measure(color, H, P[k], N[k], int(k.sum()), .1, .03)
    f = w > .1
    return float(f.mean()), float(np.sqrt(np.mean(d[f] ** 2))) if f.sum() > 2 else 9.


FULL = dict(short=False, edges=((.1, .04), (.07, .03), (.05, .02), (.04, .02)))      # how often artwork and printed edges are measured anew
ROUNDS = dict(FULL)


def report(color, g, H, side, rounds=ROUNDS):
    """Full grid refinement with every printed edge, then per-cell error evidence in pitch."""
    core.prepare(side)
    G = core.GRID[side]
    if rounds['short']:     # the preview laid the grid well already: the artwork is matched once
        z = core.pairs(g, H, .08, (80,))
        art = core.fit(z, H, g.shape, bal=True) if len(z) >= 20 else None
        if art is None or not core.ok_pose(art, G, g.shape):
            return None
        r = np.linalg.norm(m.project(np.linalg.inv(art), z[:, 2:]) - z[:, :2], axis=1)
        count = len(np.unique(np.floor(z[r < .03, :2] / .25), axis=0))
    else:
        q = core.refine(g, H, G, (.12, .08), (80,))
        if q is None:
            return None
        art, count, _ = q
    P, N, no = edges(G)
    vis = core.visib(art, G, P, N, no)
    if not rounds['short']:
        z = core.pairs(g, art, .08, (80,))
    _, iv, ct = np.unique(np.floor(z[:, :2] / .5).astype(int), axis=0, return_inverse=True, return_counts=True)
    wz = np.sqrt(1 / ct[iv.ravel()])
    H = art / art[2, 2]
    for span, width in rounds['edges']:
        d, w = core.measure(color, H, P, N, no, span, width)
        w = w * vis
        k = np.flatnonzero(w > .03)
        ends = P[k][:, [0, -1]].reshape(-1, 2)
        ne = np.repeat(N[k], 2, axis=0)
        tar = m.project(H, ends + np.repeat(d[k], 2)[:, None] * ne)
        we = np.sqrt(np.repeat(w[k], 2) / 2)

        def res(t, H=H):
            A = np.linalg.inv(H @ (np.eye(3) + np.r_[t, 0].reshape(3, 3)))
            a = ((m.project(A, tar) - ends) * ne).sum(1) * we / .012
            return np.r_[a, ((m.project(A, z[:, 2:]) - z[:, :2]) * wz[:, None]).ravel() * .35 / .012]
        t = core.least_squares(res, np.zeros(8), loss='cauchy', f_scale=1.).x
        last = H
        H = H @ (np.eye(3) + np.r_[t, 0].reshape(3, 3))
        H /= H[2, 2]
    # Leave-one-region-out: how far does each cell move when one part of the evidence is missing?
    r0 = res(t)
    J = np.stack([(res(t + 1e-6 * e) - r0) / 1e-6 for e in np.eye(8)], 1)
    w = 1 / (1 + r0 ** 2)
    where = np.r_[ends, np.repeat(z[:, :2], 2, axis=0)]
    kind = np.r_[np.zeros(len(ends)), np.ones(2 * len(z))]
    group = np.unique(np.c_[np.floor(where / 1.), kind], axis=0, return_inverse=True)[1].ravel()
    A = J.T @ (w[:, None] * J) + 1e-9 * np.eye(8)
    parts = [J[group == i].T @ (w * r0)[group == i] for i in range(group.max() + 1)]
    I = np.linalg.inv(A)

    def cells(t):
        return m.project(np.linalg.inv(H) @ last @ (np.eye(3) + np.r_[t, 0].reshape(3, 3)), G)
    base = cells(t)
    move = np.array([cells(t + I @ p) - base for p in parts])
    spread = np.sqrt((move ** 2).sum((0, 2)))
    gap = np.linalg.norm(m.project(np.linalg.inv(H), m.project(art, G)) - G, axis=1)
    return dict(H=H, count=count, spread=spread, gap=gap, edges=int(len(k)), found=float((w[:len(ends)].size / 2) / max(1, (vis > .3).sum())))


COLOURS = None      # colour counts per disc colour, learned beforehand (numbers only)


def load_colours(buf):
    global COLOURS
    b = bytes(buf.to_py() if hasattr(buf, 'to_py') else buf)
    COLOURS = wholeboard.model(np.load(io.BytesIO(b))['H'])


def exposed(color, H, G, bright=235, most=2.5):
    """Bring an underexposed board up to normal brightness; a normal photo stays as it is."""
    mask = np.zeros(color.shape[:2], 'u1')
    for c in G:
        cv.fillConvexPoly(mask, np.rint(m.project(H, c + wholeboard.HEX)).astype('i'), 1)
    light = color.max(2)[mask > 0]
    gain = bright / max(np.percentile(light, 97), 1) if len(light) else 1
    return color if gain <= 1.03 else np.uint8(np.minimum(color * min(gain, most), 255))


_A = np.arange(24) * np.pi / 12
RIM = np.c_[np.cos(_A), np.sin(_A)]
AFTER, BEFORE = np.roll(np.arange(len(_A)), -1), np.roll(np.arange(len(_A)), 1)
PLACE = np.array([[a, b] for a in (-.08, 0, .08) for b in (-.08, 0, .08)])


def impossible(H, w, h):
    """The flat grid also tells which camera took it. Stretched or heavily cropped pictures give one that cannot exist."""
    K, A, B, _, ok = geo.camera_basis(H, np.empty((h, w)))
    return not ok or K[0, 0] / max(w, h) < .55 or abs(np.log(np.linalg.norm(A) / np.linalg.norm(B))) > .12


def empty_cells(im, H, G):
    floor = m.sample_floor(im, H, G)
    if floor is None:
        return np.zeros(len(G), bool)
    pts = np.vstack([RIM[::2] * r for r in (.1, .2, .3)])
    q = np.clip(np.rint(m.project(H, (G[:, None] + pts).reshape(-1, 2))).astype(int), 0, np.array(im.shape[1::-1]) - 1)
    c = im[q[:, 1], q[:, 0]].astype(float).reshape(len(G), -1, 3)
    gain = np.clip((c @ floor) / (floor @ floor), .5, 1.25)
    return (np.sqrt(((c - gain[..., None] * floor) ** 2).mean(-1)) < 13).mean(1) > .7


def layer_step(im, H, v, G):
    """Image step of one layer, measured: the one step that puts disc outlines on real edges in the most cells."""
    full = ~empty_cells(im, H, G)
    G = G[full] if full.sum() > 2 else G
    n, pitch = len(G), np.median(np.linalg.norm(m.project(H, G + [.5, 0]) - m.project(H, G - [.5, 0]), axis=1))
    f = 26 / pitch
    g = cv.GaussianBlur(cv.resize(im, None, fx=f, fy=f, interpolation=cv.INTER_AREA), (0, 0), .8).astype('f')
    dx, dy = cv.Sobel(g, cv.CV_32F, 1, 0) / 8, cv.Sobel(g, cv.CV_32F, 0, 1) / 8
    k = (np.abs(dx) + np.abs(dy)).argmax(2)[..., None]
    dx, dy = np.take_along_axis(dx, k, 2)[..., 0], np.take_along_axis(dy, k, 2)[..., 0]
    depth, mid = H[2] @ np.r_[G.mean(0), 1], m.project(H, G.mean(0)[None])[0]
    P = (G[:, None, None] + PLACE[None, :, None] + .425 * RIM[None, None]).reshape(-1, 2)
    P = (np.c_[P, np.ones(len(P))] @ H.T).astype('f')
    cost = (PLACE ** 2).sum(1) / (2 * .09 ** 2) * .12

    def step(d):    # right and down in cells, then growth
        return depth * np.array([pitch * d[0] + mid[0] * d[2], pitch * d[1] + mid[1] * d[2], d[2]])

    def score(D):
        u, best = np.array([step(d) for d in D], 'f'), []
        for layer in (1, 2, 3):
            q = P[None] + layer * u[:, None]
            w = np.float32(f) / q[..., 2]
            x, y = [(q[..., k] * w).reshape(len(D), n, len(PLACE), len(RIM)) for k in (0, 1)]
            tx, ty = x[..., AFTER] - x[..., BEFORE], y[..., AFTER] - y[..., BEFORE]
            wide = (len(D) * n, -1)
            a = np.abs(cv.remap(dx, x.reshape(wide), y.reshape(wide), 1).reshape(x.shape) * ty - cv.remap(dy, x.reshape(wide), y.reshape(wide), 1).reshape(x.shape) * tx) / (np.sqrt(tx * tx + ty * ty) + 1e-6)
            best.append(((a / (a + 12)).mean(-1) - cost).max(2) - .05 * (layer - 1))
        return np.max(best, 0).sum(1)

    k = v[2] / depth
    old = np.r_[(v[:2] - mid * v[2]) / pitch / depth, k]
    D = [old] + [np.array([a, b, k]) for a in np.arange(-3, 4) * .05 for b in np.arange(-9, 1) * .05]
    s = score(D)
    top, new = s[0], old
    for i in [0] + sorted(range(1, len(D)), key=lambda i: -s[i])[:3]:
        d, b = D[i], s[i]
        for size in (.025, .025, .0125, .0125):
            E = [d + np.array([a, c, e * .4]) * size for a in (-1, 0, 1) for c in (-1, 0, 1) for e in (-1, 0, 1)]
            q = score(E)
            if q.max() > b:
                b, d = q.max(), E[q.argmax()]
        if b > top:
            top, new = b, d
    return step(new) if np.linalg.norm((new - old)[:2]) > .05 else v


def layers(color, H, G):
    """The board plane and the planes on top of one, two and three discs."""
    T = m.transforms(H, np.empty(color.shape[:2]))
    if impossible(H, color.shape[1], color.shape[0]):
        T[:, :, 2] = H[:, 2] + np.arange(4)[:, None] * layer_step(color, H, (T[1] - T[0])[:, 2], G)
    return T if sideway.WAY is None else sideway.turn(T, G, sideway.WAY)


def outline(color, H, side):
    """Step 0: the outline reader's first answer and its lamp, with everything the comparison needs."""
    G = core.GRID[side]
    w = color.shape[1]
    if w != 1600:
        color = m.resized(color)
        H = np.diag([1600 / w, 1600 / w, 1]) @ H
    color = exposed(color, H, G)
    g = cv.cvtColor(color, cv.COLOR_BGR2GRAY)
    T = layers(color, H, G)
    T = geo.register_translation(color, np.concatenate([T, [2 * T[-1] - T[-2]]]), G)
    x, rims = core.prep(types.SimpleNamespace(shape=(0, w, 3)), color, g, T, G, False)
    pal = m.sample_floor(color, T[0], G)
    known = pal is not None
    pal = m.refcol if pal is None else pal
    seen, fit = [], core.pl.fit

    def keep(image, owner, plane, st, centre):
        seen.append((fit(image, owner, plane, st, centre), st, owner))
        return seen[-1][0]
    core.pl.fit = keep
    try:
        r = core.two.predict(*x, rim_samples=rims, floor_palette=pal, **core.two.floor_checked_options())
    finally:
        core.pl.fit = fit
    floor = wholeboard.floor_colour(color, T[0], G, r['faces'], pal)
    return color, T, G, floor, known, np.array(r['votes']), (r['faces'], r['heights']), seen[0] if seen else None, impossible(H, color.shape[1], color.shape[0])


def answer(color, T, G, faces, heights, sure, first):
    top = [m.project(T[int(h) if h in '1234' else 0], [c])[0] / color.shape[1::-1] for h, c in zip(heights, G)]
    return dict(faces=faces, heights=heights, doubt=[bool(q < DOUBT) for q in sure], sure=np.round(sure, 2).tolist(), top=np.round(top, 5).tolist(), first=list(first))


def stacks(color, H, side, run=wholeboard.straight):
    """Colour and height of every cell: the outline reader starts, the whole-board comparison decides."""
    color, T, G, floor, known, votes, first, lamp, loose = run(outline, color, H, side)
    more = {} if run is wholeboard.straight else dict(run=run)
    faces, heights, sure = wholeboard.solve(color, T, G, floor, COLOURS, votes, first, known=known, lamp=lamp, loose=loose, **more)
    return run(answer, color, T, G, faces, heights, sure, first)


def _photo(rgba, w, h):
    a = np.asarray(rgba.to_py() if hasattr(rgba, 'to_py') else rgba, dtype='u1').reshape(h, w, 4)
    color = cv.cvtColor(a, cv.COLOR_RGBA2BGR)
    return color, cv.cvtColor(color, cv.COLOR_BGR2GRAY)


def _hexes(H, G, w, h):
    return [np.round(m.project(H, c + geo.unit(6) / np.sqrt(3)) / [w, h], 5).tolist() for c in G]


def bearing(H, G):
    """The side of the board the camera stands on, in degrees: the direction on the board that leads straight down in the picture."""
    g = G.mean(0)
    a, b, c = m.project(H, np.array([g, g + [.01, 0], g + [0, .01]]))
    d = np.linalg.solve(np.array([b - a, c - a]).T, [0, 1.])
    return float(np.degrees(np.arctan2(d[1], d[0])))


def turned(a, b):
    return abs((a - b + 180) % 360 - 180)


class Live:
    """Carries the grid between preview frames and says when a frame is good enough."""

    def __init__(self):
        self.reset()
        self.first, self.reads = None, []

    def second(self, pose, above=False):
        """The next picture is to be taken from another side than this one (side and pose as JSON, '' for none), or, if `above`, from above."""
        side, H = json.loads(pose) if pose else (None, None)
        self.first = side and (side, bearing(np.array(H), core.GRID[side]), above)

    def reset(self):
        self.side = self.H = self.gray = self.shot = None
        self.miss = 0

    def frame(self, rgba, w, h):
        t = time.perf_counter()
        color, g = _photo(rgba, w, h)
        out = dict(state='search', count=0, take=False)
        if self.H is not None and self.gray.shape == g.shape:
            core.prepare(self.side)
            H = follow(self.gray, g, self.H, core.GRID[self.side])
        else:
            H = None
        if H is None:
            self.side, H, n = find(g)
            out['work'] = 'find'
            if n < LOCK:
                H = None
        else:
            found, off = near(color, H, core.GRID[self.side])
            out['work'] = 'near'
            n = 0
            if found >= .5 and off <= .03:
                out['work'] = 'check'
                K, n = check(g, H, self.side)
                if K is not None and n >= 15:
                    H = K
            self.miss = 0 if n >= 15 else self.miss + 1
            if self.miss > 4:
                H = None
        self.H, self.gray = H, g
        if H is None:
            self.reset()
        else:
            a = tilt(H, core.GRID[self.side], w, h, FOCAL)
            out.update(state='follow', pose=H.tolist(), side=self.side, count=int(n), tilt=round(a, 1), oblique=a >= TILT, whole=whole(H, core.GRID[self.side], w, h), take=bool(n >= PASS and a >= TILT and whole(H, core.GRID[self.side], w, h)), hexes=_hexes(H, core.GRID[self.side], w, h))
            if self.first:
                out['turn'] = turned(self.first[1], bearing(H, core.GRID[self.side])) if self.side == self.first[0] else None
                out['above'] = bool(self.first[2] and out['turn'] is not None and a < ABOVE)
                out['take'] = bool(out['whole'] and out['turn'] is not None and (out['above'] and n >= ENOUGH or n >= PASS and a >= TILT and out['turn'] >= TURN))
        out['ms'] = (time.perf_counter() - t) * 1000
        return json.dumps(out)

    def final(self, rgba, w, h, keep, pose=None):
        """Report for a captured frame (keep the followed pose, or the one it had then: side and pose as JSON) or for any other photo."""
        t = time.perf_counter()
        color, g = _photo(rgba, w, h)
        if max(w, h) < 1000:    # small pictures: enlarge, or the artwork is too fine to match
            f = 1600 / max(w, h)
            color = cv.resize(color, None, fx=f, fy=f, interpolation=cv.INTER_CUBIC)
            g = cv.cvtColor(color, cv.COLOR_BGR2GRAY)
            h, w = g.shape
        self.shot = r = None
        side, H = (self.side, self.H) if keep and self.H is not None else (None, None)
        if pose:
            side, H = json.loads(pose)
            H = np.array(H)
            core.prepare(side)
        if H is None:
            side, H, n = find(g)
            r = report(color, g, H, side, FULL) if H is not None and n < LOCK else None     # nearly found: a full refinement tells whether it is the board
            if n < LOCK and (r is None or r['count'] < core.OKAY):
                r = None
                b = core.find_board(g, core.LV[1:])      # its first level is what `find` has just tried
                if (b is None or b[2] < 20) and w < 1600:    # the artwork may still be too fine: once more, enlarged
                    color, g = m.resized(color), m.resized(g)
                    h, w = g.shape
                    side, H, n = find(g)
                    b = (side, H, n) if n >= LOCK else core.find_board(g)
                if b is not None and b[2] >= 20:
                    side, H = b[0], b[1]
        t1 = time.perf_counter()
        r = r or (report(color, g, H, side) if H is not None else None)
        out = dict(found=False, findMs=(t1 - t) * 1000)
        if r is not None and r['count'] >= 20:
            # 1.85: in tests on held-out photos about 9 in 10 cells were within this distance
            est = 1.85 * np.sqrt(r['spread'] ** 2 + (r['gap'] / 2) ** 2) * 100
            a = tilt(r['H'], core.GRID[side], w, h, FOCAL if keep else None)
            self.shot = color, r['H'], side
            out.update(found=True, pose=r['H'].tolist(), size=[w, h], tilt=round(a, 1), oblique=a >= TILT, whole=whole(r['H'], core.GRID[side], w, h), side=side, count=int(r['count']), edges=r['edges'], estimate=np.round(est, 2).tolist(), hexes=_hexes(r['H'], core.GRID[side], w, h))
        out['ms'] = (time.perf_counter() - t) * 1000
        return json.dumps(out)

    def stacks(self, fresh=True):
        """Read the photo of the last report. fresh: a new board; otherwise the same board once more, for `pair`."""
        t, held = time.perf_counter(), {}

        def run(step, *a):
            y = step(*a)
            if step.__name__ == 'outline':
                held.update(T=y[1], G=y[2], shape=y[0].shape)
            if step.__name__ == 'ahead':
                held.update(board=a[0])
            return y
        cv.setRNGSeed(42)
        try:
            out = stacks(*self.shot, run=run)
        except sideway.Turned as e:         # the sides run another way than reckoned: once more, with the way they run
            sideway.WAY = e.args[0]
            cv.setRNGSeed(42)
            try:
                out = stacks(*self.shot, run=run)
            finally:
                sideway.WAY = None
        f = held.pop('board')
        read = dict(held, z=(out['faces'], out['heights'], np.array(out['sure']), pair.evidence(f, f.walked)), side=self.shot[2], bearing=bearing(self.shot[1], held['G']))
        if sidenames.MODEL and getattr(f, 'walked', None) is not None:
            read['sides'] = sidenames.read(f.walked, out['faces'], out['sure'])
            out['layers'] = sidenames.names(out['faces'], out['heights'], read['sides'])
        self.reads = [read] if fresh else self.reads[-1:] + [read]
        out['ms'] = (time.perf_counter() - t) * 1000
        return json.dumps(out)

    def hand_over(self):
        """The last photo read, to be paired in another copy of this program."""
        return pickle.dumps(self.reads[-1])

    def take(self, data):
        self.reads = self.reads[-1:] + [pickle.loads(bytes(data.to_py() if hasattr(data, 'to_py') else data))]

    def pair(self, on=0):
        """The last two photos, one board seen from two sides, read together. Shown on photo `on`, unless only one of them is believed."""
        a, b = self.reads
        if a['side'] != b['side']:
            return json.dumps(dict(same=False))
        faces, heights, sure, apart, one = pair.merge(a['z'], b['z'])
        on = one if one is not None else on
        doubt = [bool(s < DOUBT or d is not None and d > pair.SET['tell']) for s, d in zip(sure, apart)]
        own = [[a['z'][0][i] + str(a['z'][1][i]), b['z'][0][i] + str(b['z'][1][i])] for i in range(len(faces))]
        z = answer(np.empty(self.reads[on]['shape'], 'u1'), self.reads[on]['T'], a['G'], faces, heights, sure, ('', ''))
        if 'sides' in a and 'sides' in b:       # only a photo that shows the stack as high as decided can name its layers
            z['layers'] = sidenames.names(faces, heights, sidenames.joined(*[[q if r['z'][1][i] == heights[i] else {} for i, q in enumerate(r['sides'])] for r in (a, b)]))
        return json.dumps(dict(z, doubt=doubt, same=True, one=one, on=on, own=own, turn=turned(a['bearing'], b['bearing']), agree=pair.agree(a['z'][3], b['z'][3])[0],
                               apart=[None if d is None else round(d * 100, 1) for d in apart]))


live = Live()
