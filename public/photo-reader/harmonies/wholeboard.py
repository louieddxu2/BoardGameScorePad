"""Read every stack by explaining the whole board at once. Numbers only, no game rules.

A cell is a guess: height, place of the top disc, lean of the stack, disc colours. Guesses are drawn near over far and
compared with the photo pixel by pixel; a guess changes only when the whole board fits better.
The top disc of each cell is also located on its own; its measured size has to fit the height.
Light is part of the picture: overall colour cast, cast shadows of every height, white gloss on tops, crushed channels.
"""
import numpy as np, cv2 as cv
import harmonies_point_light as pl, harmonies_shadow_probe as sp

COL = 'BYRGSN'
RADIUS = .425
BINS = (12, 20, 20)
NB = BINS[0] * BINS[1] * BINS[2]
FLOOR, OUTSIDE = 12, 13
STEP = np.arange(-5, 6) * .06
OFFSETS = np.array([(x, y) for x in STEP for y in STEP if x * x + y * y <= .0901])
OFFSETS = OFFSETS[np.argsort((OFFSETS ** 2).sum(1), kind='stable')]
STARTS = np.array([(x, y) for x in (0, -.18, .18) for y in (0, -.18, .18)])     # a top is snapped to its edge from one of these
LEAN = np.array([[r * np.cos(a), r * np.sin(a)] for r in (.12, .22) for a in np.arange(8) * np.pi / 4])
NEAR = np.array([(x, y) for x in (-.06, 0, .06) for y in (-.06, 0, .06)])
OPT = dict(walk=0, like_floor=.12, front=0., snap_fixed=0., snap_off=.1, rims=False, trace_retry=1., trace_own=0, trace_even=18., trace=((.06, 0, 3), (.06, 0, 3), (.035, 0, 3), (.035, 0, 9), (.035, 1, 9), (.035, 1, 9)), trace_stiff=.05, own_far=.6, own_base=.22, round=1.5, step_lean=1, foot_slack=0., keep_base=0, snap_agree=.38, step_gain=4., snap_size=.02, snap=2, snap_add=3, first_light=1, below=1, far=2., far_base=.4, lean_of=3, margin=.8, share_margin=2., crush=25, room=1., gloss=(), gloss_cost=.5, cast=True, light=True, lean=True, near=.6, edge=1., edge_base=.35, teach=0., votew=.5, foot=2., fine=32, coarse=16, speck=.2, specks=(.15, .3, .45), share=.5, again=.3, again_share=.7, size=.25, size_sd=.02, size_bias=-.011, size_near=.12, size_cap=9., size_soft=.25)


def proj(H, x):
    q = x @ H[:, :2].T + H[:, 2]
    return q[:, :2] / q[:, 2:]


def plane(H, c):
    """c: (n, m, 2) points on the board; H: one plane for all or one for each of the n"""
    q = c @ np.swapaxes(H[..., :2], -1, -2) + (H[:, 2] if H.ndim == 2 else H[:, None, :, 2])
    return q[..., :2] / q[..., 2:]


def ring(n=40):
    a = np.arange(n) * 2 * np.pi / n
    return np.c_[np.cos(a), np.sin(a)]


HEX = ring(6) / 3 ** .5     # corners of a cell, neighbours share its edges
DISC = ring() * RADIUS
RING64 = ring(64) * RADIUS


def bins(f):
    """Index of the colour bin of floor-normalised colours (..., 3 in BGR)."""
    light = np.log(f.mean(-1) + .03)
    red = np.log((f[..., 2] + .05) / (f[..., 1] + .05))
    blue = np.log((f[..., 0] + .05) / (f[..., 1] + .05))
    i = np.clip((light + 2.6) / 3.1 * BINS[0], 0, BINS[0] - 1e-3).astype(int)
    j = np.clip((red + 1.1) / 2.6 * BINS[1], 0, BINS[1] - 1e-3).astype(int)
    k = np.clip((blue + 2.2) / 3.4 * BINS[2], 0, BINS[2] - 1e-3).astype(int)
    return (i * BINS[1] + j) * BINS[2] + k


def model(H, mix=.05):
    """Log-likelihood tables from colour counts, with a share of 'anything' for cubes, glare and prints."""
    P = np.zeros_like(H, dtype=float)
    k = np.exp(-.5 * (np.arange(-3, 4) / .8) ** 2)
    for c in range(14):
        h = H[c].reshape(BINS)
        for ax in range(3):
            v = np.pad(np.moveaxis(h, ax, -1), ((0, 0), (0, 0), (3, 3)))
            h = np.moveaxis(sum(v[..., j:v.shape[-1] - 6 + j] * (k[j] / k.sum()) for j in range(7)), -1, ax)
        P[c] = h.ravel() / max(h.sum(), 1)
    anything = P[:13].mean(0) * .5 + .5 / P.shape[1]
    P = (1 - mix) * P + mix * anything
    P[OUTSIDE] = .6 * P[OUTSIDE] + .4 * anything
    return np.log(P)


def fixed_kernel(sigma):
    """The weights cv.GaussianBlur uses for bytes, in 256ths: the rounding left over is handed on from the ends to the middle"""
    n = int(np.rint(sigma * 6 + 1)) | 1
    x = np.arange(n) - (n - 1) / 2
    k = np.exp(-.5 * (x / sigma) ** 2)
    k, out, err = k / k.sum() * 256, np.zeros(n), 0.
    for i in range(n // 2):
        v = k[i] + err
        out[i] = out[n - 1 - i] = np.rint(v)
        err = v - out[i]
    out[n // 2] = 256 - out.sum()
    return out.astype('f')


def softened(image, sigma, a, e):
    """cv.GaussianBlur of a byte photo, only where the board lies (between corners a and e): the same bytes, but summed as floats, which hold these sums exactly and are far quicker in a browser"""
    k = fixed_kernel(sigma)
    r = len(k) // 2 + 3
    x0, y0 = np.maximum(np.floor(a).astype(int) - r, 0)
    x1, y1 = np.minimum(np.ceil(e).astype(int) + r, [image.shape[1], image.shape[0]])
    out = np.zeros_like(image)
    if x1 > x0 and y1 > y0:
        z = cv.sepFilter2D(image[y0:y1, x0:x1], cv.CV_32F, k / 256, k / 256, delta=.5)
        out[y0:y1, x0:x1] = z.astype('u1')
    return out


class View:
    """The board cut out so that a cell is `size` pixels wide."""

    def __init__(s, image, T, G, floor, size):
        s.image, s.T0, s.G, s.size, s.floor_bgr = image, T, G, size, np.asarray(floor, 'f')
        q = np.vstack([proj(T[0], np.vstack([c + HEX for c in G])), proj(T[4], G + 0.)])
        pitch = np.median(np.linalg.norm(proj(T[0], G + [.5, 0]) - proj(T[0], G - [.5, 0]), axis=1))
        z, a, e = size / pitch, q.min(0) - pitch * .6, q.max(0) + pitch * .3
        s.w, s.h = np.ceil((e - a) * z).astype(int)
        A = np.array([[z, 0, -a[0] * z], [0, z, -a[1] * z], [0, 0, 1]])
        soft = softened(image, max(.01, .45 / z), a, e) if z < .9 else image
        s.bgr = cv.warpAffine(soft, A[:2], (s.w, s.h), flags=cv.INTER_LINEAR).reshape(-1, 3).astype('f')
        s.ok = (cv.warpAffine(np.ones(image.shape[:2], 'u1'), A[:2], (s.w, s.h), flags=cv.INTER_NEAREST) > 0).ravel()
        s.T = [A @ t for t in T]
        s.pairs = np.stack([np.concatenate([np.repeat(s.T[l - 1][None], len(DISC), 0), np.repeat(s.T[l][None], len(DISC), 0)]) for l in range(1, 5)])
        m = np.zeros((s.h, s.w), 'u1')
        for c in G:
            cv.fillConvexPoly(m, np.int32(np.rint(proj(s.T[0], c + HEX))), 1)
        s.floor = (m > 0).ravel()
        s.order = np.argsort(proj(s.T[0], G)[:, 1])  # far first
        s.low = [s.bgr[:, 0] < OPT['crush'], s.bgr[:, 2] < OPT['crush']]

    def index(s, gain=1., gloss=0.):
        return bins(np.maximum(s.bgr / (np.maximum(s.floor_bgr, 20) / gain) - gloss, 0))

    def look(s, M, ix):
        """Table lookup. Of a channel crushed to nearly nothing only 'it is low' is used."""
        L = M[:, ix].astype('f')
        b, r = s.low[0] & ~s.low[1], s.low[1]
        if b.any() or r.any():
            P = np.exp(M).reshape(len(M), *BINS)
            i, j, k = ix // (BINS[1] * BINS[2]), ix // BINS[2] % BINS[1], ix % BINS[2]
            t = np.minimum(k[b] + int(round(OPT['room'] / 3.4 * BINS[2])), BINS[2] - 1)
            L[:, b] = np.log(P.cumsum(3)[:, i[b], j[b], t] / BINS[2] + 1e-9)
            t = np.minimum(j[r] + int(round(OPT['room'] / 2.6 * BINS[1])), BINS[1] - 1)
            L[:, r] = np.log(P.cumsum(2)[:, i[r], t, k[r]] / BINS[1] + 1e-9)
        return L

    def rims(s, i, h, places):
        """How well the photo has an edge exactly along the top ellipse, point by point (the outline reader's own test)."""
        if not hasattr(s, 'grad'):
            g = cv.GaussianBlur(cv.cvtColor(s.image, cv.COLOR_BGR2GRAY).astype('f'), (0, 0), 1.35)
            s.grad = cv.Sobel(g, cv.CV_32F, 1, 0, ksize=3) / 8, cv.Sobel(g, cv.CV_32F, 0, 1, ksize=3) / 8
        c, n = (s.G[i] + places)[:, None] + RING64, len(places)
        H, V = (s.T0[h], s.T[h]) if np.ndim(h) == 0 else (np.asarray(s.T0)[h], np.asarray(s.T)[h])     # one height for all, or one for each place
        p = plane(H, c)
        t = np.roll(p, -1, 1) - np.roll(p, 1, 1)
        x, y = t[..., 1], -t[..., 0]
        d = np.sqrt(y * y + x * x)
        x, y, m = x / d, y / d, np.empty(p.shape, 'f')
        best = 0
        for r in (-1.6, 0, 1.6):
            m[..., 0], m[..., 1] = p[..., 0] + x * r, p[..., 1] + y * r
            a, b = [cv.remap(q, m, None, cv.INTER_LINEAR) for q in s.grad]
            z = np.abs(a * x + b * y)
            best = np.maximum(best, np.minimum(z / 15, 1) * z / (np.hypot(a, b) + 1.5))
        q = np.rint(plane(V, c)).astype(int)
        return best, np.clip(q[..., 1], 0, s.h - 1) * s.w + np.clip(q[..., 0], 0, s.w - 1)

    def grown(s, i, h, o, free, size=None):
        """Fit the top ellipse with free place and size (or only its place, when the size is given). Returns its size against a disc at height h, and how much to trust it."""
        u, c, k = ring(72), s.G[i] + o[:2], size or 1.
        q = np.rint(proj(s.T[h], c + u * RADIUS)).astype(int)
        seen = free[np.clip(q[:, 1], 0, s.h - 1) * s.w + np.clip(q[:, 0], 0, s.w - 1)]
        if seen.mean() < .4:
            return None
        for turn in range(6):
            reach = .09 if turn < 2 else .054
            t = np.linspace(-reach, reach, 37)
            p = proj(s.T0[h], (c + u[:, None] * (RADIUS * k + t[None, :, None])).reshape(-1, 2)).reshape(72, 37, 2)
            v = cv.GaussianBlur(cv.remap(s.image, p.astype('f'), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE).astype('f'), (0, 0), 1.6)
            e = np.sqrt((np.gradient(v, axis=1) ** 2).sum(-1)) * np.exp(-.5 * (t / (reach * .7)) ** 2)
            j = e[:, 1:-1].argmax(1) + 1
            y, d = e[np.arange(72), j], t[j]
            w = np.minimum(y / (np.median(y) + 1e-6), 1.5) * (y > 1) * seen
            A, z = np.c_[u, np.ones(72)], np.zeros(3)
            for _ in range(8):      # points that disagree with the common ellipse lose their say
                r = w / (1 + ((d - A @ z) / .012) ** 2) ** 2
                z = np.linalg.solve(A.T @ (A * r[:, None]) + np.diag([1, 1, 1e9 if size else 1]) * (1e-3 * r.sum() + 1e-6), A.T @ (r * d))
            c, k = c + z[:2], k + z[2] / RADIUS
        agree = ((np.abs(d - A @ z) < .015) & (w > 0)).sum() / max((w > 0).sum(), 1)
        ring_ = proj(s.T0[h], c + u * RADIUS * k)
        at = np.array([proj(np.linalg.inv(s.T0[g]), ring_).mean(0) - s.G[i] for g in (1, 2, 3, 4)])
        size = [np.linalg.norm(proj(np.linalg.inv(s.T0[g]), ring_) - s.G[i] - at[g - 1], axis=1).mean() / RADIUS for g in (1, 2, 3, 4)]
        near = (np.abs(d - A @ z) < .015) & (w > 0)
        return dict(size=np.array(size), at=at, agree=near.sum() / max((w > 0).sum(), 1), seen=seen.mean(), edge=float((y * near).sum() / 72), start=h)

    def profile(s, h, c, rad, reach, n=41):
        """Colour step across the outline, along each spoke, for shifts up to reach. A step counts by the whole bands on both sides, so thin artwork is no edge."""
        if not hasattr(s, 'lab'):
            s.lab = cv.cvtColor(s.image, cv.COLOR_BGR2LAB).astype('f')
        m, t = len(rad), np.linspace(-reach, reach, n)
        dt = t[1] - t[0]
        pad = int(np.ceil(.07 / dt))
        q = t[0] + dt * (np.arange(n + 2 * pad) - pad)
        p = proj(s.T0[h], (c + ring(m)[:, None] * (rad[:, None] + q)[..., None]).reshape(-1, 2)).reshape(m, len(q), 2)
        z = cv.remap(s.lab, p.astype('f'), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
        z = cv.GaussianBlur(np.concatenate([z[-3:], z, z[:3]]), (0, 0), 1.3)[3:-3]
        C = np.concatenate([np.zeros((m, 1, 3)), z.cumsum(1)], 1)
        a, b, k = max(1, round(.012 / dt)), round(.065 / dt), np.arange(pad, pad + n)
        w = np.linalg.norm((C[:, k - a + 1] - C[:, k - b + 1]) / (b - a) - (C[:, k + b] - C[:, k + a]) / (b - a), axis=-1)
        return t, w, np.sqrt((np.gradient(z, axis=1) ** 2).sum(-1))[:, k] / dt * .004

    def contour(s, i, h, o, size, clear):
        """The outline of one top: first its place, then its size, then its own shape. What is hidden keeps the ellipse of a round disc.
        clear: is a photo point free of nearer pieces. Returns place, radius along each spoke, share seen, share on an edge."""
        u, a = ring(90), np.arange(90) * np.pi / 45
        c, rad = s.G[i] + o[:2], np.full(90, RADIUS * size)
        wave = np.stack([f(k * a) for k in (2, 3, 4) for f in (np.cos, np.sin)], 1)
        for reach, fine, terms in OPT['trace']:
            t, w, g = s.profile(h, c, rad, reach)
            e = np.sqrt(w * g) if fine else w
            seen = clear(proj(s.T0[h], c + u * rad[:, None]))
            if seen.mean() < .15:
                return None
            j = (e * np.exp(-.5 * (t / (reach * .7)) ** 2))[:, 1:-1].argmax(1) + 1
            y, d = e[np.arange(90), j], t[j]
            w = np.minimum(y / (np.median(y[seen]) + 1e-6), 1.5) * (y > 2) * seen
            A = np.c_[u, np.ones(90), wave][:, :terms]
            stiff, z = np.r_[1e-3, 1e-3, .05, [OPT['trace_stiff']] * 6][:terms], np.zeros(terms)
            for _ in range(8):      # points that disagree with the common outline lose their say
                q = w / (1 + ((d - A @ z) / .01) ** 2) ** 2
                z = np.linalg.solve(A.T @ (A * q[:, None]) + np.diag(stiff) * q.sum() + np.eye(terms) * 1e-6, A.T @ (q * d))
            c, rad = c + z[:2], np.clip(rad + A[:, 2:] @ z[2:], RADIUS * size * .93, RADIUS * size * 1.07)
        t, w, _ = s.profile(h, c, rad, .03, 25)
        seen = clear(proj(s.T0[h], c + u * rad[:, None]))
        return c - s.G[i], rad, float(seen.mean()), float((w[:, 8:17].max(1) > 8)[seen].mean()) if seen.any() else 0.

    def worth(s, i, h, r, size, clear):
        """How well an outline fits: it lies on an edge all round, its own side ends on an edge too, it is over its cell, as large and as round as discs are."""
        u, c, rad = ring(90), s.G[i] + r[0], r[1]
        def rim(l):
            q = proj(s.T0[l], c + u * rad[:, None])
            return s.profile(l, c, rad, .03, 25)[1], clear(q), q[:, 1] > proj(s.T0[l], c[None])[0, 1]
        w, k, _ = rim(h)
        top = np.minimum(w[:, 8:17].max(1), 40)[k].mean() if k.any() else 0
        q = proj(s.T0[h], (c + u[:, None] * (rad[:, None] - [.03, .045, .06])[..., None]).reshape(-1, 2)).astype('f')      # a face is flat: just inside its rim it has one colour all round
        q = cv.remap(s.lab, q.reshape(90, 3, 2), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE).mean(1)[k]
        even = (np.linalg.norm(q - np.median(q, 0), axis=1) < OPT['trace_even']).mean() if len(q) else 0
        w, k, front = rim(h - 1)
        k = k & front
        side = np.minimum(w[:, 6:19].max(1), 30)[k].mean() if k.sum() > 10 else .6 * top
        return .2 * top + 6 * r[3] + 6 * even + .2 * side - .5 * (r[0] @ r[0]) / .14 ** 2 - .7 * abs(rad.mean() / RADIUS / size - 1) / .015 - 2 * max(0, rad.std() / rad.mean() / .035 - 1)

    def fill(s, polys):
        """Pixels of convex polygons painted in order; the last one on top. Returns one index list per polygon."""
        q = np.vstack(polys)
        a = np.maximum(np.floor(q.min(0)).astype(int) - 1, 0)
        e = np.minimum(np.ceil(q.max(0)).astype(int) + 2, [s.w, s.h])
        if (e <= a).any():
            return [np.zeros(0, int)] * len(polys)
        m = np.zeros((e[1] - a[1], e[0] - a[0]), 'u1')
        for l, p in enumerate(polys, 1):
            cv.fillConvexPoly(m, cv.convexHull(np.rint(p - a).astype('i')), l)
        y, x = np.nonzero(m)
        v, f = m[y, x], (y + a[1]) * s.w + x + a[0]
        k = s.ok[f]
        return [f[k & (v == l)] for l in range(1, len(polys) + 1)]

    def masks(s, i, h, o):
        """o: place of the top disc, then the shift of the bottom disc from it; discs between share it evenly.
        Pixels of the top face, then of each visible side from the top disc down."""
        d = o[2:] if len(o) == 4 else np.zeros(2)
        l = np.arange(1, h + 1)
        c = (s.G[i] + o[:2] + DISC)[None] + d * ((h - l) / max(h - 1, 1))[:, None, None]
        c = np.concatenate([c, c], 1)
        M = s.pairs[:h]
        q = np.einsum('lpk,lpjk->lpj', c, M[..., :2]) + M[..., 2]
        P = list(q[..., :2] / q[..., 2:])
        P.append(P[-1][len(DISC):])
        return s.fill(P)[::-1]

    def all_masks(s, i, places):
        """`masks` for many (height, place) of one cell at once: all drawn on sheets of one size and read off together."""
        n = len(places)
        H = np.array([h for h, _ in places])
        o = np.array([(o[0], o[1], o[2], o[3]) if len(o) == 4 else (o[0], o[1], 0., 0.) for _, o in places])
        l = np.arange(1, 5)
        c = (s.G[i] + o[:, None, None, :2] + DISC) + o[:, None, None, 2:] * ((H[:, None] - l) / np.maximum(H - 1, 1)[:, None])[..., None, None]
        c = np.concatenate([c, c], 2)
        q = np.einsum('nlpk,lpjk->nlpj', c, s.pairs[..., :2]) + s.pairs[..., 2]
        q = q[..., :2] / q[..., 2:]
        used = q[l[None] <= H[:, None]]
        a = np.maximum(np.floor(used.min((0, 1))).astype(int) - 1, 0)
        e = np.minimum(np.ceil(used.max((0, 1))).astype(int) + 2, [s.w, s.h])
        if (e <= a).any():
            return [s.masks(i, h, x) for h, x in places]
        w, t = e - a
        sheets = np.zeros((n, t, w), 'u1')
        r = np.rint(q - a).astype('i')
        for m, x, h in zip(sheets, r, H.tolist()):
            for k in range(h):
                cv.fillConvexPoly(m, cv.convexHull(x[k]), k + 1)
            cv.fillConvexPoly(m, cv.convexHull(x[h - 1, len(DISC):]), h + 1)
        z = np.flatnonzero(sheets)
        v, page = sheets.ravel()[z], z // (t * w)
        z = z - page * (t * w)
        f = z + z // w * (s.w - w) + a[1] * s.w + a[0]
        k = s.ok[f]
        f, page = f[k], page[k]
        part = page * 5 + (H[page] + 1 - v[k])      # the top first, then its sides downward
        f = f[np.argsort(part, kind='stable')]
        f = np.split(f, np.cumsum(np.bincount(part, minlength=n * 5))[:-1])
        return [f[j * 5:j * 5 + h + 1] for j, h in enumerate(H.tolist())]


class Board:
    def __init__(s, view, M, votes, light=None, cells=None):
        """votes: outline evidence per height. An empty cell has to win on the picture alone."""
        s.v, s.M, s.unit, s.empty = view, M, view.size ** 2, [0.] * len(view.G)
        s.light, s.memo, s.n = light if light and light['ok'] else None, {}, len(view.G)
        s.rank = np.empty(s.n, int)
        s.rank[view.order] = np.arange(s.n)
        s.state, s.cand, s.zones, s.back = [None] * s.n, [], {}, {}
        s.ng, s.fits = len(OPT['gloss']), np.zeros((s.n, 5))
        s.tables(M)
        s.votes = votes
        for i in range(s.n):
            s.cand.append(s.pack(i, s.rows(i, [(h, o) for h in (1, 2, 3, 4) for o in (OFFSETS if cells is None else cells[i][h])])))
        cover = [set(np.unique(c['ix'] // 7).tolist()) for c in s.cand]
        s.reach = [[j for j in range(s.n) if j != i and np.linalg.norm(view.G[i] - view.G[j]) < 2.7
                    and len(cover[i] & cover[j]) > 12] for i in range(s.n)]

    def rows(s, i, places):
        return [s.row(i, h, o, f) for (h, o), f in zip(places, s.v.all_masks(i, places))] if places else []

    def row(s, i, h, o, f=None, vote0=.3, layer=.08, spread=.08, off=.1):
        return h, o, f or s.v.masks(i, h, o), OPT['votew'] * (s.votes[i][h - 1] - vote0) - layer * (h - 1) - .5 * (o @ o) / spread ** 2 * off

    def pack(s, i, rows):
        parts = [q for r in rows for q in r[2]]
        cut = np.r_[0, np.cumsum([len(q) for q in parts])]
        c = dict(rows=rows, ix=np.concatenate(parts + [np.zeros(1, int)]), cut=cut[:-1], none=np.diff(cut) == 0,
                 prior=np.array([r[3] for r in rows]), h=np.array([r[0] for r in rows]),
                 at=np.r_[0, np.cumsum([r[0] + 1 for r in rows])][:-1])
        c['top'] = np.r_[np.repeat([r[0] if k == 0 else 0 for r in rows for k in range(r[0] + 1)], np.diff(cut)), 0].astype(int)
        if OPT['edge']:
            c['rim'], c['rimat'] = np.zeros((len(rows), 64), 'f'), np.zeros((len(rows), 64), int)
            # the rim of every top, the foot and what a disc hides of the rims below it, all asked in one go
            tops, back = np.unique(np.array([(r[0], *r[1][:2]) for r in rows]), axis=0, return_inverse=True)
            ask = [(tops[:, 0].astype(int), tops[:, 1:])]
            if OPT['foot']:
                o = np.array([r[1][:2] + (r[1][2:] if len(r[1]) == 4 else 0) for r in rows])
                u, foot = np.unique(o, axis=0, return_inverse=True)
                near = NEAR * OPT['foot_slack'] / .06 if OPT['foot_slack'] else np.zeros((1, 2))
                x = (u[:, None] + near).reshape(-1, 2)      # the top leads: the foot may be a little off
                ask.append((np.zeros(len(x), int), x))
            if OPT['far'] and s.v.size >= OPT['fine']:
                x = s.hides(c, rows)
                ask.append((np.repeat([1, 2, 3], len(x)), np.tile(x, (3, 1))))
            a, b = s.v.rims(i, np.concatenate([h for h, _ in ask]), np.vstack([x for _, x in ask]))
            n = len(tops)
            c['rim'], c['rimat'] = a[back.ravel()].astype('f'), b[back.ravel()]
            if OPT['foot']:     # the front of the lowest disc must also end where the photo has an edge
                m = n + len(ask[1][1])
                fa, fb, n = a[n:m], b[n:m], m
                y = fb // s.v.w
                front = y > y.mean(1, keepdims=True)
                k = np.arange(len(u)) * len(near) + (fa * front).sum(1).reshape(len(u), -1).argmax(1)
                fa, fb, front = fa[k], fb[k], front[k]
                c['foot'], c['footat'] = ((fa - OPT['edge_base']) * front)[foot.ravel()], fb[foot.ravel()]
            if OPT['far'] and s.v.size >= OPT['fine']:
                s.behind(c, a[n:].reshape(3, -1, 64), b[n:].reshape(3, -1, 64))
        if s.light:
            c['shade'], mark = [], np.zeros(len(s.bg), bool)
            for h, o, f, _ in rows:
                q = s.shadow(i, h, o)
                own = np.concatenate(f)
                mark[own] = True
                c['shade'].append(q[~mark[q]])
                mark[own] = False
        return c

    def hides(s, c, rows):
        """A disc hides the far half of the rim right below it: the places where such a rim may lie."""
        u, back = np.unique(np.array([r[1][:2] for r in rows]), axis=0, return_inverse=True)
        P = np.unique(np.round((u[:, None] + NEAR).reshape(-1, 2), 3), axis=0)
        c['by'] = (np.abs(u[:, None] - P[None]).max(2) < .065)[back.ravel()]
        return P

    def behind(s, c, e, px):
        """For every row: where that far half would show at each lower level."""
        y = px // s.v.w
        mean = y.mean(2, keepdims=True)
        half = y < mean - .35 * (y.max(2, keepdims=True) - mean)
        c['far'], c['farat'], c['half'] = e * half, px, half

    def tables(s, M):
        """Rows: 6 tops, 6 sides, floor, outside, then the tops again under each level of gloss."""
        v = s.v
        s.now = M
        L = [v.look(M, v.index())]
        if OPT['speck']:    # wood grain glitters: any single point of a top may carry some white
            e = sum(np.exp(v.look(M[:6], v.index(1., a))) for a in OPT['specks']) / len(OPT['specks'])
            L[0][:6] = np.log((1 - OPT['speck']) * np.exp(L[0][:6]) + OPT['speck'] * e)
        for a in OPT['gloss']:
            L.append(v.look(M[:6], v.index(1., a)))
        s.LL = np.where(v.ok, np.vstack(L), 0).astype('f')
        s.bg = np.where(v.floor, s.LL[FLOOR], s.LL[OUTSIDE])
        s.disc = s.LL[:12].max(0)        # whichever disc fits best at every point
        if s.light:
            lit = v.look(M, v.index(s.light['gain']))
            s.lit = np.where(v.ok, np.logaddexp(lit, L[0]) - np.log(2), 0).astype('f')
            s.bgs = np.where(v.floor, s.lit[FLOOR], s.lit[OUTSIDE])

    # shadows -------------------------------------------------------------------------------------------------------
    def shadow(s, i, h, o, level=0):
        """Pixels on the plane of `level` shaded by a stack of height h."""
        key = (i, h, float(o[0]), float(o[1]), level)
        if key not in s.memo:
            r, L = s.v.G[i] + o[:2] + DISC, s.light
            H = h - level
            if H <= 0 or H * L['z'] >= 1:
                s.memo[key] = np.zeros(0, int)
            else:
                tip = r + H / (1 - H * L['z']) * (L['step'] + L['z'] * (r - L['centre'])) if L.get('tip') is None else L['tip'](r, H)
                s.memo[key] = s.v.fill([proj(s.v.T[level], np.vstack([r, tip]))])[0]
        return s.memo[key]

    def shaded(s, skip=None):
        """Which pixels are in shadow on the board and on each plane, from every stack but one."""
        out = np.zeros((4, len(s.bg)), bool)
        for j, q in enumerate(s.state):
            if q is not None and j != skip:
                for l in range(min(q['h'], 4)):
                    out[l][s.shadow(j, q['h'], q['o'], l)] = True
        return out

    # scoring -------------------------------------------------------------------------------------------------------
    def paint(s, L, q, dark):
        """Lay one stack over the picture."""
        for k, (f, c) in enumerate(zip(q['f'], q['c'])):
            row = c if k or not q['g'] else 14 + (q['g'] - 1) * 6 + c
            L[f] = s.LL[row][f]
            if k == 0 and dark is not None and q['h'] < 4 and not q['g']:
                g = f[dark[q['h']][f]]
                L[g] = s.lit[c][g]

    def beyond(s, i, L):
        """Strictly from front to back: what lies farther away is not decided yet, so where it may show the photo is board or any disc."""
        k = s.back.get(i)
        if k is None:
            z = np.zeros(len(s.bg), bool)
            if not hasattr(s.v, 'whole'):       # all a stack of four could cover, for every cell
                s.v.whole = [np.concatenate(s.v.masks(j, 4, np.zeros(2))) for j in range(s.n)]
            for j in range(s.n):
                if s.rank[j] < s.rank[i]:
                    z[s.v.whole[j]] = True
            k = s.back[i] = np.flatnonzero(z)
        L[k] = np.maximum(L[k], np.log(OPT['front']) + s.disc[k])     # whichever disc fits best there; the front may not win by naming a colour

    def table(s, i):
        """Best placement for every height given all other stacks; entry 0 is an empty cell.
        Only stacks whose pixels or shadows touch this cell's candidates matter: while those stay, so does the answer."""
        c = s.cand[i]
        if c.get('touch') is None:
            z = np.zeros(len(s.bg), bool)
            for q in [c['ix'][:-1]] + c.get('shade', []) + ([c['rimat'].ravel()] if 'rimat' in c else []) + ([c['footat'].ravel()] if 'footat' in c else []) + ([c['farat'].ravel()] if 'farat' in c else []):
                z[q] = True
            c['touch'], c['near'], c['made'] = z, {}, {}
        key = [s.empty[i], s.fits[i].tobytes()]
        for j, q in enumerate(s.state):
            if j == i or q is None:
                continue
            k = c['near'].get(id(q))
            if k is None or k[0] is not q:
                k = c['near'][id(q)] = q, bool(c['touch'][s.zone(j, q)].any())
            if k[1]:
                key.append(id(q))
        key = tuple(key)
        old = c['made'].get(key) if c.get('of') is s.LL else None
        if old is None:
            if c.get('of') is not s.LL:
                c['of'], c['made'] = s.LL, {}
                c['A'] = np.take(s.LL[:12], c['ix'], axis=1)
            old = c['made'][key] = s.compare(i) + (list(s.state),)
        s.last = old[1]
        return old[0]

    def zone(s, j, q):
        """All pixels a stack covers or shades."""
        k = s.zones.get(id(q))
        if k is None or k[0] is not q:
            k = s.zones[id(q)] = q, np.concatenate(q['f'] + ([s.shadow(j, q['h'], q['o'], l) for l in range(min(q['h'], 4))] if s.light else []))
        return k[1]

    def compare(s, i):
        n = len(s.bg)
        dark = s.shaded(i) if s.light else None
        L, free, cover = s.bg.copy(), np.ones(n, 'f'), np.zeros(n, bool)
        if s.light:
            L[dark[0]] = s.bgs[dark[0]]
        for j in s.v.order:
            q = s.state[j]
            if j == i or q is None:
                continue
            for f in q['f']:
                cover[f] = True
                if s.rank[j] > s.rank[i]:
                    free[f] = 0
            if s.rank[j] < s.rank[i] and not OPT['front']:
                s.paint(L, q, dark)
        if OPT['front']:
            s.beyond(i, L)
        c = s.cand[i]
        ix, h, at = c['ix'], c['h'], c['at']
        A, base, w = c['A'] - L[ix], None, free[ix]
        if s.light:
            for l in (1, 2, 3):
                k = np.flatnonzero((c['top'] == l) & dark[l][ix])
                A[:6, k] = s.lit[:6, ix[k]] - L[ix[k]]
        A *= w
        S = np.add.reduceat(A, c['cut'], axis=1)
        S[:, c['none']] = 0
        S /= s.unit
        tops = np.stack([S[:6, at]] + [S[14 + a * 6:20 + a * 6, at] - OPT['gloss_cost'] * OPT['gloss'][a] for a in range(s.ng)])
        gl = tops.argmax(0)
        t = tops.max(0) + S[6:12, at + 1]     # a disc has one colour: top and side agree
        col, low = t.argmax(0), S[6:12]
        prior = c['prior'] + s.fits[i][h]
        if OPT['edge']:     # a hidden part of the ellipse counts neither way
            prior = prior + OPT['edge'] * ((c['rim'] - OPT['edge_base']) * free[c['rimat']]).mean(1)
            if OPT['own_far']:      # a top's own far edge must show, unless something nearer hides it
                y = c['rimat'] // s.v.w
                mean = y.mean(1, keepdims=True)
                half = y < mean - .35 * (y.max(1, keepdims=True) - mean)
                w = free[c['rimat']] * half
                n = w.sum(1)
                e = np.where(n > .6 * half.sum(1), (c['rim'] * w).sum(1) / np.maximum(n, 1), OPT['own_base'])
                prior = prior - OPT['own_far'] * np.maximum(OPT['own_base'] - e, 0)
            if OPT['foot']:
                prior = prior + OPT['foot'] * (c['foot'] * free[c['footat']]).mean(1)
        if 'far' in c:
            w = free[c['farat']] * c['half']
            n = w.sum(2)
            e = np.where(n > .6 * c['half'].sum(2), (c['far'] * w).sum(2) / np.maximum(n, 1), 0)     # level, place
            e = np.where(c['by'][None], e[:, None], 0).max(2)       # level, row
            e = np.where(np.arange(1, 4)[:, None] < h[None], e, 0).max(0)
            prior = prior - OPT['far'] * np.maximum(e - OPT['far_base'], 0)
        g, best, which = t.max(0) + prior, low.max(0), low.argmax(0)
        s.parts = dict(colour=t.max(0), tint=t, given=c['prior'], prior=prior)
        if s.light:
            d = (s.bgs - s.bg) * ~cover * ~dark[0]
            if not OPT['below']:
                g = g + np.array([d[q].sum() for q in c['shade']]) / s.unit
        for k in (2, 3, 4):
            m = h == k
            for l in range(2, k + 1):
                g[m] += best[at[m] + l]
        if s.light and OPT['below']:
            s.raw_g = g
            g = s.stepwise(i, c, g, d)
        two = np.sort(t, axis=0)
        out = [(s.empty[i], None)]
        for k in (1, 2, 3, 4):
            m = np.flatnonzero(h == k)
            j = m[g[m].argmax()]
            colours = [col[j], col[j] + 6] + [6 + which[at[j] + l] for l in range(2, k + 1)]
            a = int(gl[col[j], j])
            out.append((float(g[j]), dict(h=k, o=c['rows'][j][1], f=c['rows'][j][2], c=colours, g=a, m=float(two[-1, j] - two[-2, j]),
                                          p=prior[j] - (OPT['gloss_cost'] * OPT['gloss'][a - 1] if a else 0))))
        return out, g

    def stepwise(s, i, c, g, d):
        """Height k is judged against k - 1 with the shadow of k - 1 taken away: only a side that is still there counts.
        A stack's own longer shadow is no evidence for it."""
        g, h, at, best = g.copy(), c['h'], c['at'], None
        for k in (1, 2, 3, 4):
            m = np.flatnonzero(h == k)
            if best is not None:
                E = np.zeros(len(d), d.dtype)
                q = s.shadow(i, k - 1, c['rows'][best][1])
                E[q] = d[q]
                cs = np.r_[0, np.cumsum(E[c['ix']])]
                parts = np.r_[c['cut'], len(c['ix']) - 1]
                over = lambda j: (cs[parts[at[j] + h[j] + 1]] - cs[parts[at[j]]]) / s.unit
                raw = raw_best - over(best)
                g[m] = g[best] + g[m] - np.array([over(j) for j in m]) - raw
            j = m[(g[m]).argmax()]
            raw_best, best = s.raw_g[j], j
        return g

    def discs(s, i):
        """Where the one top disc of cell i may be: its top and own side in one colour, an edge around the top and along
        the front of its lower rim. Hidden parts count neither way. Each place is then fitted finely, size left free."""
        v, dark = s.v, s.shaded(i) if s.light else None
        L, free = s.bg.copy(), np.ones(len(s.bg), 'f')
        if s.light:
            L[dark[0]] = s.bgs[dark[0]]
        for j in v.order:
            q = s.state[j]
            if j == i or q is None:
                continue
            if s.rank[j] > s.rank[i]:
                for f in q['f']:
                    free[f] = 0
            elif not OPT['front']:
                s.paint(L, q, dark)
        if OPT['front']:
            s.beyond(i, L)

        def score(h, places):
            parts = [f for o in places for f in v.masks(i, h, o)[:2]]
            cut = np.r_[0, np.cumsum([len(f) for f in parts])]
            ix = np.concatenate(parts + [np.zeros(1, int)])
            top = np.r_[np.repeat(np.arange(len(parts)) % 2 == 0, np.diff(cut)), False]
            A = np.where(top, s.LL[:6, ix], s.LL[6:12, ix])
            if s.light and h < 4:
                k = top & dark[h][ix]
                A[:, k] = s.lit[:6, ix[k]]
            S = np.add.reduceat((A - L[ix]) * free[ix], cut[:-1], axis=1)
            S[:, np.diff(cut) == 0] = 0
            e = (S[:, ::2] + S[:, 1::2]).max(0) / s.unit
            r, q = v.rims(i, h, places)
            e += ((r - OPT['edge_base']) * free[q]).mean(1)
            r, q = v.rims(i, h - 1, places)
            y = q // v.w
            return e + ((r - OPT['edge_base']) * free[q] * (y > y.mean(1, keepdims=True))).mean(1)

        P = [(h, o) for h in (1, 2, 3, 4) for o in STARTS]
        S = np.concatenate([score(h, np.array([o for k, o in P if k == h])) for h in (1, 2, 3, 4)])
        C = np.vstack([proj(v.T[h], (v.G[i] + o)[None]) for h, o in P])
        pick = []
        for n in np.argsort(-S):
            if all(np.hypot(*(C[n] - C[p])) > .05 * v.size for p in pick):
                pick.append(n)
                if len(pick) == 8:
                    break
        out = []
        for n in pick:
            h = P[n][0]
            r = v.grown(i, h, P[n][1], free)
            if r:
                r['score'] = score(h, r['at'][h - 1:h])[0] + min(r['edge'], 20) / 20 * r['agree']
                out.append(r)
        return out

    def measure(s):
        """Discs are all alike and look larger the higher they lie: does the measured size fit the height?"""
        found, own = [None] * s.n, []
        for i in range(s.n):
            t = s.table(i)
            if max(x[0] for x in t[1:]) < t[0][0] - .5:
                continue
            found[i] = s.discs(i)
            for r in found[i]:
                off = min(np.linalg.norm(r['at'][h - 1] - t[h][1]['o'][:2]) for h in (1, 2, 3, 4))
                r['trust'] = r['agree'] * r['seen'] ** 2 * np.exp(-(off / OPT['size_near']) ** 2)
            if found[i] and s.state[i]:
                r = max(found[i], key=lambda x: x['score'])
                if r['agree'] > .6 and r['seen'] > .7:
                    own.append(r['size'][s.state[i]['h'] - 1] - 1)
        bias = np.median(np.r_[own, [OPT['size_bias']] * 3])     # what all discs of a photo share comes from the camera
        s.found, s.bias = found, bias
        s.fits[:] = 0
        for i, rs in enumerate(found):
            if rs:      # there is one top in the photo; every place it may have speaks by how likely it is
                p = np.array([r['score'] for r in rs]) / OPT['size_soft']
                e = np.array([-np.minimum(((r['size'] - 1 - bias) / OPT['size_sd']) ** 2, OPT['size_cap']) / 2 * r['trust'] for r in rs])
                e = OPT['size'] * np.log(np.exp(p - p.max() + e.T).sum(1))
                s.fits[i, 1:] = e - e.max()
                if OPT['round']:    # one whole ellipse, of the right size, over this very cell: a disc by shape alone
                    for h in (1, 2, 3, 4):
                        s.fits[i, h] += OPT['round'] * max(np.clip((r['agree'] - .85) / .1, 0, 1) * np.clip((r['seen'] - .5) / .2, 0, 1)
                                                           * np.exp(-((r['size'][h - 1] - 1 - bias) / .02) ** 2 - (np.linalg.norm(r['at'][h - 1]) / .2) ** 2) for r in rs)

    def snap(s, add):
        """Move every height's top onto the edge seen in the photo. add: how many of the freely found tops may join as well."""
        for i in range(s.n):
            t, c, free = s.table(i), s.cand[i], np.ones(len(s.bg), 'f')
            for j, q in enumerate(s.state):
                if q and s.rank[j] > s.rank[i]:
                    for f in q['f']:
                        free[f] = 0
            fits = lambda r, h: abs(r['size'][h - 1] - 1 - s.bias) < OPT['snap_size'] and np.linalg.norm(r['at'][h - 1]) < .36
            rows, extra = [], sorted(s.found[i] or [], key=lambda r: -r['score'])[:add]
            for h in (1, 2, 3, 4):
                old = [r for r in c['rows'] if r[0] == h]
                o = t[h][1]['o']
                g = s.v.grown(i, h, o, free)
                if g and g['agree'] > .5 and g['seen'] > .6 and fits(g, h):
                    old = [r for r in old if np.abs(r[1][:2] - o[:2]).max() > .001] if OPT['snap'] > 1 else old
                    old.append(s.row(i, h, np.r_[g['at'][h - 1], o[2:]], off=OPT['snap_off']))
                    if h > 1 and OPT['keep_base']:
                        old.append(s.row(i, h, np.r_[g['at'][h - 1], o[:2] + (o[2:] if len(o) == 4 else 0) - g['at'][h - 1]], off=OPT['snap_off']))
                for r in extra:
                    if OPT['snap_fixed'] and not fits(r, h) and np.linalg.norm(r['at'][h - 1]) < .42:
                        # a rim seen in part says little about size: keep the size discs have in this photo, let only the place follow the edge
                        g = s.v.grown(i, h, r['at'][h - 1], free, 1 + s.bias)
                        if g and g['agree'] > OPT['snap_fixed'] and np.linalg.norm(g['at'][h - 1]) < .36:
                            old.append(s.row(i, h, g['at'][h - 1], off=OPT['snap_off']))
                    if r['agree'] > OPT['snap_agree'] and fits(r, h):
                        a = r['at'][h - 1]
                        old.append(s.row(i, h, a, off=OPT['snap_off']))
                        if h > 1 and OPT['keep_base']:      # the discs below stay where they are
                            old.append(s.row(i, h, np.r_[a, o[:2] + (o[2:] if len(o) == 4 else 0) - a], off=OPT['snap_off']))
                rows += old
            s.cand[i] = s.pack(i, rows)

    def finish(s):
        """Heights are decided: the tops may now follow their own edge alone, whatever the foot of the stack does."""
        for i, q in enumerate(s.state):
            if q:
                free = np.ones(len(s.bg), 'f')
                for j, p in enumerate(s.state):
                    if p and s.rank[j] > s.rank[i]:
                        for f in p['f']:
                            free[f] = 0
                g = s.v.grown(i, q['h'], q['o'], free)
                if g and g['agree'] > .5 and g['seen'] > .6 and abs(g['size'][q['h'] - 1] - 1 - s.bias) < .05:
                    s.state[i] = dict(q, o=np.r_[g['at'][q['h'] - 1], q['o'][2:]])

    def total(s):
        L, e = s.bg.copy(), 0
        dark = s.shaded() if s.light else None
        if s.light:
            L[dark[0]] = s.bgs[dark[0]]
        for j in s.v.order:
            if s.state[j] is None:
                e += s.empty[j]
            else:
                e += s.state[j]['p']
                s.paint(L, s.state[j], dark)
        return float((L.sum() - s.bg.sum()) / s.unit + e)

    # search --------------------------------------------------------------------------------------------------------
    def prune(s, keep):
        for i in range(s.n):
            s.table(i)
            c, g, rows = s.cand[i], s.last, []
            for h in (1, 2, 3, 4):
                k = np.flatnonzero(c['h'] == h)
                rows += [c['rows'][j] for j in k[np.argsort(-g[k])[:keep]]]
            s.cand[i] = s.pack(i, rows)

    def settle(s, cells, sweeps, fixed=None):
        for _ in range(sweeps):
            changed = False
            for i in sorted(cells, key=lambda i: -s.rank[i]):
                if i == fixed:
                    continue
                t = s.table(i)
                new, old = t[max(range(5), key=lambda h: t[h][0])][1], s.state[i]
                s.state[i] = new
                changed |= (old is None) != (new is None) or old is not None and (old['h'], old['c'][0]) != (new['h'], new['c'][0])
            if not changed:
                break

    def adapt(s, own=.5, skip=None, share=None):
        """Learn this photo's colours from the stacks found so far. Glossy and shaded parts are left out."""
        v = s.v
        owner = np.where(v.floor, FLOOR, OUTSIDE).astype('u1')
        if s.light:
            owner[s.shaded()[0]] = 14
        clear = [q is not None and s.table(i)[q['h']][1]['m'] > OPT['teach'] for i, q in enumerate(s.state)]
        for i in v.order:
            q = s.state[i]
            if q:
                for l, f in enumerate(q['f']):
                    owner[f] = q['c'][l] if clear[i] and i != skip and l < 2 and not (l == 0 and q['g']) else 14
        o, box = owner.reshape(v.h, v.w), np.ones((3, 3))
        inner = (cv.erode(o, box) == cv.dilate(o, box)).ravel() & v.ok
        ix = v.index()
        C = np.stack([np.bincount(ix[inner & (owner == c)], minlength=NB) for c in range(14)]).astype(float)
        w = (share or OPT['share']) * np.minimum(C.sum(1) / s.unit / own, 1)[:, None]
        w[C.sum(1) < s.unit * .2] = 0
        s.tables(np.log((1 - w) * np.exp(s.M) + w * np.exp(model(C))))

    def shared(s):
        """Stacks that claim one and the same top face in the photo. At most one of them can be right."""
        out = set()
        tops = [None if q is None else proj(s.v.T[q['h']], (s.v.G[i] + q['o'][:2])[None])[0] for i, q in enumerate(s.state)]
        for i in range(s.n):
            for j in range(i):
                if tops[i] is not None and tops[j] is not None and np.linalg.norm(tops[i] - tops[j]) < .4 * s.v.size:
                    out |= {i, j}
        return out

    def linked(s, margin, rounds=2):
        """Try the runner-up of a doubtful cell with its neighbours free to change; keep it if the board gains."""
        height = lambda q: 0 if q is None else q['h']
        for _ in range(rounds):
            gain, both = False, s.shared()
            for i in s.v.order[::-1]:
                t, now, base = s.table(i), height(s.state[i]), s.total()
                for h in range(5):
                    if h == now or t[h][0] < t[now][0] - (OPT['share_margin'] if i in both else margin):
                        continue
                    keep = list(s.state)
                    s.state[i] = t[h][1]
                    s.settle(s.reach[i], 2, i)
                    s.settle([i], 1)
                    e = s.total()
                    if e > base + 1e-3:
                        base, gain, now = e, True, height(s.state[i])
                    else:
                        s.state = keep
            if not gain:
                break

    def sure(s):
        """How much worse the best other height, or the best other colour, would be for each cell."""
        out = []
        for i, q in enumerate(s.state):
            t, h = s.table(i), 0 if q is None else q['h']
            out.append(min(t[h][0] - max(t[k][0] for k in range(5) if k != h), 9 if h == 0 else t[h][1]['m']))
        return np.array(out)

    def text(s):
        return ''.join('.' if q is None else COL[q['c'][0]] for q in s.state), ''.join('.' if q is None else str(q['h']) for q in s.state)


def floor_colour(image, H, G, faces, guess):
    """Floor colour from the cells already read as empty, when they agree well enough with the corner estimate."""
    found = []
    for i, c in enumerate(G):
        if faces[i] != '.':
            continue
        q = np.rint(proj(H, c + np.vstack([ring(16) * .18, ring(16) * .33]))).astype(int)
        q = q[((q >= 0) & (q < np.array(image.shape[1::-1]))).all(1)]
        if len(q) > 16:
            x = image[q[:, 1], q[:, 0]].astype(float)
            if x.std(0).max() < 14:
                found.append(np.median(x, 0))
    if len(found) < 2:
        return guess
    found = np.array(found)
    light = found.mean(1)
    x = np.median(found[light >= np.median(light)], 0)
    return x if .75 < x.mean() / guess.mean() < 1.15 else guess


def cast_colour(image, T, G, floor, M, first, spread, known=False):
    """The one colour of light under which all tops together look most like known discs. spread: trust in `floor`."""
    pts = np.vstack([ring(12) * r for r in (.12, .22, .32)])
    P, W_ = [], []
    for i, c in enumerate(G):
        h = first[1][i]
        if h not in '1234':
            continue
        q = np.rint(proj(T[int(h)], c + pts)).astype(int)
        q = q[((q >= 0) & (q < np.array(image.shape[1::-1]))).all(1)]
        if len(q) > 24:
            x = image[q[:, 1], q[:, 0]].astype(float)
            if known and OPT['like_floor'] and np.abs(np.log(np.maximum(np.median(x, 0), 1) / np.maximum(floor, 1))).max() < OPT['like_floor']:
                continue        # it looks like the board that was measured: no word on what discs look like
            P.append(x)
    if len(P) < 5:
        return np.asarray(floor, float)
    X, at = np.vstack(P), np.r_[0, np.cumsum([len(p) for p in P])][:-1]
    n = np.diff(np.r_[at, len(X)])
    best = None
    for r in np.arange(-4, 5) * .1:
        for b in np.arange(-5, 6) * .1:
            for l in (-.25, 0, .25):
                f = np.asarray(floor, float) * np.exp([b, 0, r]) * np.exp(l)
                if OPT['like_floor'] and f.max() > max(260, np.max(floor)):
                    continue        # brighter than a camera can record
                S = np.add.reduceat(M[:6, bins(X / f)], at, axis=1) / n
                e = S.max(0).sum() - .5 * (r * r + b * b) / spread ** 2 - .5 * l * l / .15 ** 2
                if best is None or e > best[0]:
                    best = e, f, (round(r, 1), round(b, 1), l)
    return best[1]


def find_light(image, T, G, b, near=.6, first=None):
    """One lamp for the whole photo, trusted only when the shadows are clear and both halves of the board agree.
    first: the lamp the outline reader already found from its own heights; it is kept, not searched again."""
    around = ring(48) * RADIUS
    st = {i + 1: (G[i] + q['o'][:2] + around, q['h']) for i, q in enumerate(b.state) if q}
    out = dict(ok=False)
    if not st:
        return out
    if first:
        (score, step, z), st, owner = first
    else:
        owner = sp.camera(image.shape[:2], T, st)
    for i in range(0 if first else b.n):  # a height that is still plausible hides the board as well
        t = b.table(i)
        best = max(x[0] for x in t)
        for h in (1, 2, 3, 4):
            if t[h][0] > best - near:
                r = G[i] + t[h][1]['o'][:2] + around
                cv.fillConvexPoly(owner, cv.convexHull(np.rint(np.vstack([proj(T[0], r), proj(T[h], r)])).astype('i')), -1)
    c = G.mean(0)
    if not first:
        score, step, z = pl.fit(image, owner, T[0], st, c)
    if score < .35:
        return out
    shade = np.zeros(image.shape[:2], 'u1')
    for r, h in st.values():
        if h * z < 1:
            cv.fillConvexPoly(shade, sp.polygon(T[0], np.vstack([r, pl.project_tip(r, h, c, step, z)])), 1)
    own = (owner != 0).astype(owner.dtype)
    gain = sp.estimate(image, own, shade * (owner == 0).astype('u1'))
    if gain.mean() <= 1.12:
        return out
    turn = lambda s: np.degrees(np.arctan2(s[1], s[0]))
    for k in (1, -1):
        half = {j: v for j, v in st.items() if (G[j - 1] - c)[0] * k >= -.3}
        if abs((turn(pl.fit(image, owner, T[0], half, c)[1]) - turn(step) + 180) % 360 - 180) > 45:
            return out
    return dict(ok=True, score=float(score), step=np.asarray(step), z=float(z), centre=c, gain=gain)


def restep(b, T):
    """Tall stacks that all sit off to the same side mean the shift per layer is off, not the stacks.
    Fit that shift to the tops found in the photo; None unless several stacks gain clearly."""
    tops = []
    for i, q in enumerate(b.state):
        if q and b.found[i]:
            r = max(b.found[i], key=lambda r: r['score'])
            h = q['h']
            if r['seen'] > .6 and r['agree'] > .38 and np.linalg.norm(r['at'][h - 1]) < .45:
                k = ring(12) * RADIUS * r['size'][h - 1] + b.v.G[i] + r['at'][h - 1]
                tops.append((i, h, proj(T[h], k), r['agree']))
    if sum(t[1] > 1 for t in tops) < 2:
        return None
    depth, w = T[0][2] @ np.r_[b.v.G.mean(0), 1], np.array([t[3] for t in tops])
    mid = proj(T[0], b.v.G.mean(0)[None])[0]
    pitch = np.linalg.norm(np.diff(proj(T[0], b.v.G.mean(0) + np.array([[-.5, 0], [.5, 0]])), axis=0))
    B = depth * np.array([[pitch, 0, mid[0]], [0, pitch, mid[1]], [0, 0, 1]])      # right, down, growth

    def planes(d):
        return [t + np.outer(l * (B @ d), [0, 0, 1]) for l, t in enumerate(T)]

    def miss(d):
        M, out = planes(d), []
        for i, h, k, _ in tops:
            q = proj(np.linalg.inv(M[h]), k) - b.v.G[i]
            c = q.mean(0)
            out.append(np.r_[c / .08, (np.linalg.norm(q - c, axis=1).mean() / RADIUS - 1 - b.bias) / .03])
        return np.array(out)

    loss = lambda e: (w[:, None] * np.log1p(e ** 2 / 4) * 4).sum(1)
    d, prior = np.zeros(3), np.array([.05, .05, .02])
    for _ in range(8):
        e = miss(d)
        J = np.stack([(miss(d + np.eye(3)[k] * 1e-3) - e) / 1e-3 for k in range(3)], -1)
        v = (w[:, None] / (1 + e ** 2 / 4)).ravel()
        J = J.reshape(-1, 3)
        d = d - np.linalg.solve(J.T @ (J * v[:, None]) + np.diag(prior ** -2.), J.T @ (v * e.ravel()) + d / prior ** 2)
    a, z = loss(miss(np.zeros(3))), loss(miss(d))
    tall = np.array([t[1] > 1 for t in tops])
    gain = a - z
    b.step = dict(d=d, gain=float(gain.sum()), tall=int((gain[tall] > .3).sum()), worse=int((gain[tall] < -.3).sum()), n=int(tall.sum()), low=float(gain[~tall].sum()))
    if gain.sum() < OPT['step_gain'] or b.step['tall'] < 2 or b.step['tall'] <= b.step['worse']:
        return None
    return np.array(planes(d))


def rough(image, T, G, floor, M, votes, first, known, lamp, finder):
    """Step 1, small picture: the best few places for every height of every cell, and the lamp."""
    if OPT['cast']:
        floor = cast_colour(image, T, G, floor, M, first, .06 if known else .25, known)
    b = Board(View(image, T, G, floor, OPT['coarse']), M, votes)
    cells = range(b.n)
    for i in cells:
        c, h = COL.find(first[0][i]), first[1][i]
        if c >= 0 and h in '1234':
            h, o = int(h), np.zeros(2)
            b.state[i] = dict(h=h, o=o, f=b.v.masks(i, h, o), c=[c] + [c + 6] * h, g=0, p=0.)
    b.settle(cells, 1)
    b.prune(3)
    b.settle(cells, 3)
    light = finder(image, T, G, b, first=lamp if OPT['first_light'] else None) if OPT['light'] and finder else None
    return floor, [q and {k: q[k] for k in 'hocg'} for q in b.state], [[r[:2] for r in c['rows']] for c in b.cand], light


def grow(rows, h):
    return [r[1] for r in rows if r[0] == h] + ([np.r_[r[1], d] for r in [r for r in rows if r[0] == h][:OPT['lean_of']] for d in LEAN
                                                 if np.linalg.norm(r[1] + d) < .4] if h > 1 and OPT['lean'] else [])


def build(image, T, G, floor, M, votes, light, places, lean=True):
    """Step 2: the full-size picture with every candidate drawn on it once."""
    return Board(View(image, T, G, floor, OPT['fine']), M, votes, light,
                 [{h: grow(c, h) if lean else [r[1] for r in c if r[0] == h] for h in (1, 2, 3, 4)} for c in places])


def place(f, stacks):
    f.state = [q and dict(q, f=f.v.masks(i, q['h'], q['o'])) for i, q in enumerate(stacks)]


def fit(f, stacks):
    """Step 3: choose places and learn this photo's colours."""
    place(f, stacks)
    f.settle(range(f.n), 2)
    f.adapt()
    f.settle(range(f.n), 2)
    return f


def tops(f, image, T, G, floor, M, votes, light, places, loose):
    """Step 4: find the top of every stack on its own and hold its size against the height."""
    if not OPT['size']:
        return f
    f.measure()
    N = restep(f, T) if OPT['step_gain'] and loose else None
    if N is not None:       # same light, same candidates, only the planes move
        old, f = f, build(image, N, G, floor, M, votes, light, places, OPT['step_lean'] != 0)
        place(f, old.state)
        f.settle(range(f.n), 1)
        f.adapt()
        f.settle(range(f.n), 1)
        f.measure()
    f.settle(range(f.n), 2)
    return f


def edge(f):
    """Step 5: tops move onto the edge seen in the photo."""
    if OPT['size'] and OPT['snap']:
        f.snap(OPT['snap_add'])
        f.settle(range(f.n), 2)
    return f


def decide(f):
    """Step 6: doubtful cells once more, then the answer."""
    f.prune(4)
    if not OPT['front']:    # neighbours that change together would let the back decide the front
        f.linked(OPT['margin'])
    if OPT['again']:    # a doubtful cell is judged once more by colours it did not teach itself
        for i in np.flatnonzero(f.sure() < OPT['again']):
            f.adapt(skip=i, share=OPT['again_share'])
            t = f.table(i)
            f.state[i] = t[max(range(5), key=lambda h: t[h][0])][1]
        f.adapt()
    out = f.text() + (f.sure(),)
    if OPT['snap'] and OPT['size']:
        f.finish()
    return out + ([q and q['o'] for q in f.state], [q and q['g'] for q in f.state])


def trace(f, heights, at):
    """Step 7: the outline of every top, nearest first, and where its side ends. The answer does not depend on it."""
    v, u, out = f.v, ring(90), [None] * f.n
    cover = np.zeros(v.image.shape[:2], 'u1')
    size = 1 + getattr(f, 'bias', OPT['size_bias'])

    def clear(p):
        q = np.rint(p).astype(int)
        ok = (q >= 0).all(1) & (q[:, 0] < cover.shape[1]) & (q[:, 1] < cover.shape[0])
        ok[ok] = cover[q[ok, 1], q[ok, 0]] == 0
        return ok

    for i in np.argsort(-f.rank):
        if heights[i] not in '1234' or at[i] is None:
            continue
        h, o = int(heights[i]), np.asarray(at[i])
        r = v.contour(i, h, o, size, clear)
        own = [q['at'][h - 1] for q in sorted((getattr(f, 'found', None) or [None] * f.n)[i] or [], key=lambda q: -q['score'])[:OPT['trace_own']] if np.linalg.norm(q['at'][h - 1]) < .36]
        if r and own:       # the tops found on their own always have a say, even when this one looks fine
            best = max((q for q in (v.contour(i, h, a, size, clear) for a in own) if q), key=lambda q: v.worth(i, h, q, size, clear), default=r)
            if np.linalg.norm(best[0] - r[0]) > .02 and v.worth(i, h, best, size, clear) > v.worth(i, h, r, size, clear) + OPT['trace_retry']:
                r = best
        if r and OPT['trace_retry'] and (r[3] < .92 or abs(r[1].mean() / RADIUS / size - 1) > .035 or r[1].std() > .035 * RADIUS * size):
            old = v.worth(i, h, r, size, clear)     # it does not lie on an edge all round: look for a better place
            more = [v.contour(i, h, np.array([x, y]), size, clear) for x in (-.2, -.1, 0, .1, .2) for y in (-.2, -.1, 0, .1, .2)]
            best = max((q for q in more if q), key=lambda q: v.worth(i, h, q, size, clear), default=r)
            if v.worth(i, h, best, size, clear) > old + OPT['trace_retry']:
                r = best
        c, rad, seen, good = r or (o[:2], np.full(90, RADIUS * size), 0., 0.)
        low = c.copy()
        for _ in range(3):      # the lower rim has the same shape and may lie a little aside
            p = v.G[i] + low
            q = proj(v.T0[h - 1], p + u * rad[:, None])
            s = clear(q) & (q[:, 1] > proj(v.T0[h - 1], p[None])[0, 1])
            if s.sum() < 13:
                break
            t, w, g = v.profile(h - 1, p, rad, .035)
            e = np.sqrt(w * g)
            j = (e * np.exp(-.5 * (t / .02) ** 2))[:, 1:-1].argmax(1) + 1
            y, d, z = e[np.arange(90), j], t[j], np.zeros(2)
            w = np.minimum(y / (np.median(y[s]) + 1e-6), 1.5) * (y > .8) * s
            for _ in range(6):
                q = w / (1 + ((d - u @ z) / .01) ** 2) ** 2
                z = np.linalg.solve(u.T @ (u * q[:, None]) + np.eye(2) * (.1 * q.sum() + 1e-6), u.T @ (q * d))
            low = low + z
        out[i] = dict(at=c, rad=rad, low=low, seen=seen, edge=good, top=proj(v.T0[h], v.G[i] + c + u * rad[:, None]), foot=proj(v.T0[h - 1], v.G[i] + low + u * rad[:, None]))
        k = [proj(v.T0[l], v.G[i] + c + (low - c) * min(h - l, 1) + u * rad[:, None]) for l in range(h + 1)]
        cv.fillConvexPoly(cover, cv.convexHull(np.rint(np.vstack(k)).astype('i')), 1)
    return out


def straight(step, *a):
    """How the steps are run. A test may put something here that reuses steps already done; the phone just runs them."""
    return step(*a)


def solve(*a, **k):
    return _solve(*a, **k)


def _solve(image, T, G, floor, M, votes, first, known=True, find_light=find_light, full=False, lamp=None, loose=False, run=straight):
    """first: (faces, heights) of the outline reader. loose: the shift per layer was measured, not given by the camera. known: the floor colour was measured, not assumed."""
    floor, stacks, places, light = run(rough, image, T, G, floor, M, votes, first, known, lamp, find_light)
    f = run(build, image, T, G, floor, M, votes, light, places)
    f = run(fit, f, stacks)
    f = run(tops, f, image, T, G, floor, M, votes, light, places, loose)
    f = run(edge, f)
    if OPT['walk']:     # heights strictly from front to back
        from frontwalk import ahead
        faces, heights, sure, at, gloss, rims = run(ahead, f)
        return (faces, heights, sure) + ((light, at, floor, gloss, rims) if full else ())
    faces, heights, sure, at, gloss = run(decide, f)
    rims = run(trace, f, heights, at) if full or OPT['rims'] else None
    return (faces, heights, sure) + ((light, at, floor, gloss, rims) if full else ())
