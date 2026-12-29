"""Which disc is each lower side of a stack? Told by colour alone, each layer from its own visible part; what is hidden stays unknown and nothing is filled in from the top.
The discs of this photo whose top is known show how every colour looks in this light. Weights (numbers only) come from sides.bin. Called by capture.stacks once all heights are settled."""
import io

import cv2
import numpy as np

COL = 'BYRGSN'
BROWN = COL.index('N')
SET = dict(own=1.5, sure=.9, least=.1, teach=.3, clear=.5, side=.45, both=1., most=2.)      # weight of the point-by-point reading; sureness below which '?' is added; share in sight to answer at all, to be a reference; lead of a reference's top; most the side alone may move a colour; what top and side agree on counts so much, up to that
MODEL = None


def load(buf):
    global MODEL
    z = np.load(io.BytesIO(bytes(buf.to_py() if hasattr(buf, 'to_py') else buf)))
    MODEL = tuple(z[k].astype(float) for k in ('mean', 'between', 'within'))


def feature(bgr, floor):
    """Two colour ratios and the brightness, against the board's floor."""
    z = np.log((np.asarray(bgr, float) + 6) / (np.maximum(floor, 20) + 6))
    return np.array([z[2] - z[1], z[1] - z[0], z.mean()])


def faces_of(w):
    """Every top and side in sight: cell, layer (0: the top, 1: the side of the top disc, 2: the disc below ...), its colour, share in sight, and the point-by-point reading of a side."""
    f, v, out = w.f, w.f.v, []
    hidden, box = np.zeros((v.h, v.w), 'u1'), np.ones((3, 3), 'u1')
    cells = {i: f.row(i, s[0], s[1])[2] for i, s in w.show.items() if s[0]}
    for i in sorted(cells, key=lambda i: -f.rank[i]):       # the nearest first
        for n, p in enumerate(cells[i]):
            see = np.zeros(v.h * v.w, 'u1')
            see[p] = 1
            see = see.reshape(v.h, v.w) * (hidden == 0)
            vis, inner = see.ravel() > 0, cv2.erode(see, box).ravel() > 0
            use = inner if inner.sum() >= 12 else vis
            if use.sum() >= 5:
                out.append((i, n, feature(np.median(v.bgr[use], 0), v.floor_bgr), float(vis.sum() / max(len(p), 1)), f.LL[6:12][:, vis].mean(1) if n else None))
        for p in cells[i]:
            hidden.reshape(-1)[p] = 1
    return out


def known_of(F, faces, sure):
    """Tops and own sides of the discs whose colour is sure: how the colours look in this photo."""
    return [(x, COL.index(faces[x[0]]) + 6 * (x[1] > 0)) for x in F if x[1] < 2 and x[3] >= SET['teach'] and sure[x[0]] >= SET['clear'] and faces[x[0]] in COL]


def looks_of(known, kinds):
    """How each of the wanted looks (0-5 tops, 6-11 sides) should appear here, and how far off it may be."""
    mean, between, within = MODEL
    I = np.array([3 * c + j for _, c in known for j in range(3)], int)
    K = between[np.ix_(I, I)].copy()
    for a, (_, c) in enumerate(known):
        K[3 * a:3 * a + 3, 3 * a:3 * a + 3] += within[c]
    K = np.linalg.inv(K) if len(I) else K
    y = np.concatenate([x[2] for x, _ in known]) - mean[I] if known else np.zeros(0)
    looks = []
    for c in kinds:
        J = np.arange(3 * c, 3 * c + 3)
        k = between[np.ix_(J, I)] @ K
        S = between[np.ix_(J, J)] + within[c] - k @ between[np.ix_(I, J)]
        looks.append((mean[J] + k @ y, np.linalg.inv(S), np.linalg.slogdet(S)[1]))
    return looks


def fits(x, looks):
    return np.array([-.5 * (x - m) @ P @ (x - m) - .5 * d for m, P, d in looks])


def settle(w, marks, sure):
    """A disc has one colour: its top and its own side, each on its own, are held against the other discs of this photo. The colour of the top changes only
    where both prefer the same other colour by more than the lead it has, or where two colours are nearly level and the side speaks for the other one.
    Not for brown: in shade or beside a red disc every side looks brown (grey and red ones most), so no colour turns brown here, and brown gives way only to both."""
    f = w.f
    faces = ''.join(COL[q['c'][0]] if q else '.' for q in f.state)
    F = w.looks = faces_of(w)
    known = known_of(F, faces, sure)
    own = {(x[0], x[1]): x for x in F if x[1] < 2 and x[3] >= SET['teach']}
    for i, t in marks.items():
        if (i, 1) not in own:
            continue
        c = f.state[i]['c'][0]
        behind = t[c] - t
        if np.sort(behind)[1] > SET['most'] + SET['side']:
            continue
        looks = looks_of([k for k in known if k[0][0] != i], range(12))
        s = fits(own[i, 1][2], looks[6:])
        s -= s[c]
        gain = SET['side'] * np.clip(s / 5, -1, 1) * (c != BROWN)
        if (i, 0) in own:
            u = fits(own[i, 0][2], looks[:6])
            gain += np.clip(SET['both'] * np.minimum(u - u[c], s), 0, SET['most'])
        gain[BROWN] = 0
        n = int(np.argmax(np.where(np.arange(6) == c, 0, gain - behind)))
        if n != c and gain[n] > behind[n]:
            f.state[i]['c'][:2] = [n, n + 6]
            sure[i] = min(sure[i], 0.)


def read(w, faces, sure):
    """-> for every cell {layer: log share of each colour} for the lower discs in sight"""
    F = getattr(w, 'looks', None) or faces_of(w)
    looks = looks_of(known_of(F, faces, sure), range(6, 12))
    out = [{} for _ in range(w.f.n)]
    for i, n, x, sight, points in F:
        if n > 1 and sight >= SET['least']:
            l = fits(x, looks)
            l = np.maximum(l - np.logaddexp.reduce(l), np.log(1e-6)) + SET['own'] * points
            out[i][n] = l - np.logaddexp.reduce(l)
    return out


def names(faces, heights, sides):
    """Every stack from the top down: 'N', 'N?' when not sure, '-' when not seen."""
    out = []
    for c, h, q in zip(faces, heights, sides):
        row = [] if c == '.' else [c]
        for n in range(2, int(h) + 1 if h in '1234' else 0):
            l = q.get(n)
            row.append('-' if l is None else COL[int(np.argmax(l))] + ('' if np.exp(l.max()) >= SET['sure'] else '?'))
        out.append(row)
    return out


def joined(a, b):
    """The same layer seen in two photos: both count."""
    out = []
    for p, q in zip(a, b):
        r = {}
        for n in set(p) | set(q):
            l = p.get(n, 0) + q.get(n, 0)
            r[n] = l - np.logaddexp.reduce(l)
        out.append(r)
    return out
