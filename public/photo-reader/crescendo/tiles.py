"""Finds the sanctuary tiles beside the board and tells which of the ten they are.

Only the drawn shapes are looked for: a stack of four on a hexagon, and left of it a second hexagon (finished) or an upright strip (in progress).
Which tile it is, is told by the colours of the four drawn layers. Lengths are in cells of the board, measured on the table seen from above."""
import cv2
import numpy as np

STACKS = dict(GR='GRNN', YG='YYGG', RB='RNBB', SY='SSYY', BY='BBBY', BS='BBSS', RY='RNNY', GS='GNSS', GB='GGNB', SR='SSRN')      # from the top down
INK = dict(G=(-22, 42), R=(55, 25), Y=(12, 62), S=(2, 2), B=(-12, -22), N=(24, 20))      # the drawn colours, without their brightness
PRINT = np.array([[INK[c] for c in stack] for stack in STACKS.values()], float)
FINE, COARSE, BINS = 48, 20, 12     # pixels per cell for the exact and the first search; directions of edges
LOW, HIGH = np.array([-11, -10]), np.array([14, 6])     # the part of the table that is searched
LIKE, OFF = .6, .55      # ordinary cards look like a tile up to .58, tiles from .71 on; how far the colours may be off
FAINT = .47      # blurred or far away: only believed when that very sanctuary stands on the board
EDGES = np.array([[-1.62, -4.1], [1.68, -4.1], [1.68, .55], [-1.62, .55]])     # the tile around the foot of its stack
FEW = 10     # places looked at closely
SHIFT = 12


def _arc(c, rx, ry, a, b, n=30):
    t = np.deg2rad(np.linspace(a, b, n))
    return np.c_[c[0] + rx * np.cos(t), c[1] + ry * np.sin(t)]


def _line(a, b, n=20):
    s = np.linspace(0, 1, n)[:, None]
    return np.array(a) * (1 - s) + np.array(b) * s


def _token(x, y, high):
    """A disc standing on (x, y), with the front of the hexagon below it."""
    r, w, d, e = .275, .345, .17, .18
    return [_arc((x, y - high), r, .14, 180, 360), _line((x - r, y - high), (x - r, y)), _line((x + r, y - high), (x + r, y)),
            _line((x - w, y), (x - d, y + e)), _line((x - d, y + e), (x + d, y + e)), _line((x + d, y + e), (x + w, y))]


STACK = _token(0, 0, .83)
LEFT = dict(done=_token(-.63, .24, .22),
            open=[_line((-1.47, -.62), (-1.47, .1)), _line((-1.17, -.62), (-1.17, .1)), _arc((-1.32, -.62), .15, .12, 180, 360, 12), _arc((-1.32, .1), .15, .12, 0, 180, 12)])


def _kernel(curves, turn, scale):
    """The edge points of the drawing, by direction."""
    R = cv2.getRotationMatrix2D((0, 0), turn, scale)[:, :2]
    n = int(1.9 * scale)
    K = np.zeros((BINS, 2 * n + 1, 2 * n + 1), 'f4')
    for c in curves:
        p = c @ R.T
        d = np.diff(p, axis=0)
        way = np.arctan2(d[:, 0], -d[:, 1]) % np.pi
        for (x, y), long, a in zip((p[1:] + p[:-1]) / 2 + n, np.linalg.norm(d, axis=1), way):
            K[int(round(a / np.pi * BINS)) % BINS, int(round(y)), int(round(x))] += long
    return K / K.sum()


def _points(K):
    b, y, x = np.nonzero(K)
    return b, y - K.shape[1] // 2, x - K.shape[2] // 2, K[b, y, x]


def _drawings():
    if not hasattr(_drawings, 'kept'):
        first = [[_kernel(STACK, a, COARSE), _kernel(left, a, COARSE)] for left in LEFT.values() for a in (-10, -5, 0, 5, 10)]
        exact = [(state, [_points(_kernel(c, a, FINE)) for c in (STACK, left)]) for a in range(-12, 13, 4) for state, left in LEFT.items()]
        _drawings.kept = first, exact
    return _drawings.kept


def _edges(im, scale):
    """How clearly an edge runs through every place, by direction; weak and strong ones count nearly the same."""
    L = cv2.cvtColor(cv2.GaussianBlur(im, (0, 0), .8).astype('f4') / 255, cv2.COLOR_BGR2LAB)
    gx, gy = cv2.Sobel(L, -1, 1, 0) / 8, cv2.Sobel(L, -1, 0, 1) / 8
    size = np.hypot(gx, gy)
    i = size.argmax(2)[..., None]
    gx, gy = [np.take_along_axis(g, i, 2)[..., 0] for g in (gx, gy)]
    size = size.max(2)
    size = size / (size + cv2.GaussianBlur(size, (0, 0), scale * .25) + 1.5)
    way = np.arctan2(gy, gx)
    return np.array([cv2.dilate(size * np.clip(np.cos(way - np.pi * b / BINS), -1, 1) ** 4, np.ones((3, 3))) for b in range(BINS)]).astype('f4')


DX, DY = [v.ravel() for v in np.meshgrid(np.arange(-SHIFT, SHIFT + 1), np.arange(-SHIFT, SHIFT + 1))]


def _likeness(E, drawing, x, y):
    b, dy, dx, w = drawing
    X, Y = x + DX[:, None] + dx, y + DY[:, None] + dy
    ok = (X >= 0) & (Y >= 0) & (X < E.shape[2]) & (Y < E.shape[1])
    return (E[b, np.where(ok, Y, 0), np.where(ok, X, 0)] * ok) @ w


def _places(im):
    """-> (likeness, state, x, y) of the places most like a tile"""
    first, exact = _drawings()
    small = cv2.resize(im, None, fx=COARSE / FINE, fy=COARSE / FINE, interpolation=cv2.INTER_AREA)
    E = _edges(small, COARSE)
    answer = lambda K: sum(cv2.filter2D(E[i], -1, K[i], borderType=cv2.BORDER_CONSTANT) for i in range(BINS) if K[i].any())
    like = np.max([.5 * answer(a) + .5 * answer(b) for a, b in first], 0)
    out = []
    for _ in range(FEW):
        y, x = np.unravel_index(like.argmax(), like.shape)
        like[max(y - 10, 0):y + 11, max(x - 10, 0):x + 11] = 0
        x, y = int(x * FINE / COARSE), int(y * FINE / COARSE)
        left, top = max(x - 100, 0), max(y - 88, 0)
        E1 = _edges(im[top:y + 76, left:x + 76], FINE)
        best = None
        for state, (stack, side) in exact:
            s = .5 * _likeness(E1, stack, x - left, y - top) + .5 * _likeness(E1, side, x - left, y - top)
            i = int(s.argmax())
            if best is None or s[i] > best[0]:
                best = float(s[i]), state, x + int(DX[i]), y + int(DY[i])
        out.append(best)
    return out


def _name(im, x, y):
    """-> how far off the best of the ten is, and its name. One common fading of all colours is allowed for."""
    seen = []
    for i in range(4):
        cy = y + (.14 - .83 + .83 / 4 * (i + .5)) * FINE
        c = im[max(int(cy - 3), 0):max(int(cy + 4), 0), max(int(x - .15 * FINE), 0):max(int(x + .15 * FINE), 0)]
        seen.append(np.median(cv2.cvtColor(c.astype('f4') / 255, cv2.COLOR_BGR2LAB).reshape(-1, 3), 0) if c.size else np.zeros(3))
    seen = np.array(seen)[:, 1:]
    fade = np.clip((seen * PRINT).sum((1, 2)) / (PRINT ** 2).sum((1, 2)), .3, 1.2)
    off = np.sqrt(((seen - fade[:, None, None] * PRINT) ** 2).sum((1, 2)) / max((seen ** 2).sum(), 1))
    i = int(off.argmin())
    return float(off[i]), list(STACKS)[i]


def find(photo, H):
    """photo: BGR; H: cells -> pixels of it. -> tiles as dict(name, done, like, at, quad), faint ones too"""
    view = np.asarray(H, float) @ np.array([[1 / FINE, 0, LOW[0]], [0, 1 / FINE, LOW[1]], [0, 0, 1.]])
    w, h = (HIGH - LOW) * FINE
    im = cv2.warpPerspective(photo, view, (int(w), int(h)), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    out = []
    for like, state, x, y in _places(im):
        if like < FAINT:
            continue
        off, name = _name(im, x, y)
        if off < OFF:
            at = np.array([x, y]) / FINE + LOW
            out.append(dict(name=name, done=state == 'done', like=round(like, 3), at=at.round(3).tolist(), quad=(at + EDGES).round(3).tolist()))
    return out
