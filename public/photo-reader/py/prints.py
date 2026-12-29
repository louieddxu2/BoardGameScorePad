"""Grey or brown by what is printed on the top: grey discs carry a bluer, lighter picture, brown ones are plain. Asked only where one of the two is the answer.
Weights (three numbers) come from alike.bin."""
import cv2 as cv
import numpy as np

from harmonies_pair_features import crop_blur, project

MODEL = None
SET = dict(strength=1., most=4., glare=-.3, warm=.3)
GREY, BROWN = 4, 5
N = 33
_g = (np.arange(N) - N // 2) / (N // 2)
X, Y = np.meshgrid(_g, _g)
INNER = np.hypot(X, Y) <= .8
TURN = np.arctan2(Y, X) % (2 * np.pi)


def look(walk, i):
    """The top laid flat -> (how much bluer its bluest part is than its body, how much its light varies, its light against the board); None: too little in sight.
    What is much warmer than the body (cubes) is left out. To be asked before the stack itself is counted as hiding what lies there."""
    h, at, radius = walk.show[i]
    v = walk.v
    r = np.interp(TURN, np.linspace(0, 2 * np.pi, len(radius) + 1), np.r_[radius, radius[0]])
    p = project(v.T0[h], (walk.G[i] + at + np.dstack([X, Y]) * r[..., None]).reshape(-1, 2)).astype('f')
    seen = walk.clear(p).reshape(N, N) & INNER
    if seen.sum() < 100:
        return None
    step = np.linalg.norm(p[N * (N // 2) + N - 1] - p[N * (N // 2)]) / N
    im, lo = crop_blur(v.image, p, .4 * step if step > 1.3 else 0., True)
    b = cv.remap(im.astype('f'), (p - lo).astype('f')[:, None], None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE).reshape(N, N, 3)
    b = b / np.maximum(v.floor_bgr, 1).astype('f')
    seen &= b.min(-1) > .02
    b = np.maximum(b, .02)
    if seen.sum() < 100:
        return None
    blue, light = np.log(b[..., 0] / b[..., 2]), np.log(b.mean(-1))
    keep = cv.erode((seen & (blue > np.percentile(blue[seen], 70) - SET['warm'])).astype('u1'), np.ones((3, 3))) > 0
    if keep.sum() < 100:
        return None
    k = keep.astype('f')
    fine = (light - cv.GaussianBlur(light * k, (0, 0), 5) / (cv.GaussianBlur(k, (0, 0), 5) + 1e-3))[keep]       # slow changes of light drop out
    q = np.percentile
    return float(q(blue[keep], 90) - q(blue[keep], 50)), float(q(fine, 90) - q(fine, 10)), float(np.median(light[keep]))


def vote(x):
    """> 0: plain, so brown; < 0: printed, so grey. A top as light as the board may have lost its picture to glare: its being plain tells nothing."""
    s = float(np.r_[np.log(np.maximum(x[:2], 0) + .02), 1.] @ MODEL)
    s = max(-SET['most'], min(SET['most'], s)) * SET['strength']
    return min(s, 0.) if x[2] > SET['glare'] else s


def settle(w, marks, sure):
    """The last word between grey and brown. What it adds is kept for reading two photos together."""
    w.printed = {}
    for i, t in marks.items():
        q = w.f.state[i]
        x = w.prints.get(i)
        if q['c'][0] not in (GREY, BROWN) or x is None:
            continue
        s = w.printed[i] = vote(x)
        a, b = q['c'][0], GREY + BROWN - q['c'][0]
        if (t[b] - t[a]) + (s if b == BROWN else -s) > 0 and (s > 0) == (b == BROWN):
            q['c'][:2] = [b, b + 6]
            sure[i] = min(sure[i], 0.)
