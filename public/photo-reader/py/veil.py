"""Window light on the tops: seen flat, every top goes white, most of all far away, and white tops look grey. The veil changes evenly over the photo and
leaves the sides alone. So one even veil over all tops is sought together with the colours, each side being held against the other sides only.
Where the veil is thin nothing is changed. What a disc looks like without it comes from the weights of sidenames."""
import itertools

import numpy as np

import sidenames
from wholeboard import proj

SET = dict(far=.085, uneven=.15, side=.75, most=6., marks=.5, thick=.4, lead=1., sight=.3, few=5)     # spread of a top's colour, of the veil about its plane; weight of the side and the most it may say; weight of the point-by-point marks; from what veil and by what lead a colour is changed
VEIL = np.linspace(-.1, 1, 23)


def colour(x):
    """(red - green, green - blue, light) in logs -> red, green, blue against the board's floor"""
    g = (3 * x[2] - x[0] + x[1]) / 3
    return np.exp([g + x[0], g, g - x[1]])


def plane(tops, at, extra):
    """-> the veil at every top, and how well each colour fits there under it"""
    bare = np.array([colour(x) for x in sidenames.MODEL[0].reshape(-1, 3)[:6]])
    q = (at - at.mean(0)) / (np.ptp(at, 0).max() / 2 + 1e-6)
    D, hold = np.c_[np.ones(len(q)), q], np.array([.3, 1., 1.])
    fit = -.5 * (((tops[:, None, None] - bare[None, :, None] - (1 - bare[None, :, None]) * VEIL[None, None, :, None]) / SET['far']) ** 2).sum(-1) + extra[:, :, None]
    best = None
    for start in itertools.product((0., .35), (-.4, 0., .4), (-.4, 0., .4)):
        p = np.array(start)
        for _ in range(12):
            L = fit - .5 * ((VEIL - (D @ p)[:, None, None]) / SET['uneven']) ** 2
            z = L.max((1, 2), keepdims=True)
            W = np.exp(L - z)
            all_ = W.sum((1, 2))
            p = np.linalg.solve(D.T @ D + np.diag(hold), D.T @ ((W * VEIL).sum((1, 2)) / all_))
        total = (np.log(all_) + z[:, 0, 0]).sum() - .5 * (p ** 2 @ hold) / SET['uneven'] ** 2
        if best is None or total > best[0]:
            best = total, D @ p, np.log(W.sum(2) + 1e-30) + z[:, 0]
    return best[1:]


def settle(w, marks, sure):
    """The colours of tops under a thick veil."""
    f, v = w.f, w.f.v
    seen = {(x[0], x[1]): x for x in w.looks if x[1] < 2}
    cells = [i for i in marks if (i, 0) in seen and seen[i, 0][3] >= .1]
    if len(cells) < SET['few']:
        return
    tops = np.array([colour(seen[i, 0][2]) for i in cells])
    at = np.array([proj(v.T[w.show[i][0]], (v.G[i] + w.show[i][1])[None])[0] / v.size for i in cells])
    side = [x if x and x[3] >= SET['sight'] else None for x in (seen.get((i, 1)) for i in cells)]
    own = SET['marks'] * np.array([marks[i] - marks[i].max() for i in cells])
    names = [None] * len(cells)
    for _ in range(2):
        known = [(x, c + 6) for x, c in zip(side, names) if x and c is not None]
        S = np.zeros((len(cells), 6))
        for k, x in enumerate(side):
            if x:
                s = sidenames.fits(x[2], sidenames.looks_of([q for q in known if q[0] is not x], range(6, 12)))
                S[k] = SET['side'] * np.maximum(s - s.max(), -SET['most'])
        thick, L = plane(tops, at, S)
        L = L + own
        names = [int(np.argmax(l)) if np.diff(np.sort(l)[-2:])[0] > SET['lead'] else None for l in L]
    w.veiled = {}
    for i, g, l in zip(cells, thick, L):
        c, n = f.state[i]['c'][0], int(np.argmax(l))
        if n != c and g >= SET['thick'] and l[n] - l[c] > SET['lead']:
            f.state[i]['c'][:2] = [n, n + 6]
            sure[i] = min(sure[i], 0.)
            w.veiled[i] = n, float(l[n] - l[c] + max(marks[i][c] - marks[i][n], 0))     # for reading two photos together
