"""Grayscale appearance features for the local Harmonies experiment.

Match the local training patches: a masked 80x112 cell, a 56x56 rectified
disc, the top disc's wall and the foot of the stack. Sample on demand only.
"""
import cv2 as cv
import numpy as np


def hog(patches, visible, eps, strict=True):
    """Unsigned gradient histograms in 8x8 cells with 2x2 block normalization."""
    p = patches.astype('f' if strict else float)
    y, x = np.gradient(p, axis=(1, 2))
    mask = visible.astype('f')
    if strict:
        # An edge crossing a foreground occluder is not evidence.
        mask = np.minimum.reduce([mask] + [np.roll(mask, shift, axis)
                                          for axis in (1, 2) for shift in (-1, 1)])
    magnitude = np.hypot(x, y)*mask
    t = (np.arctan2(y, x) % np.pi)/np.pi*9 - .5
    lo = np.floor(t).astype(int)
    f = t-lo
    n, h, w = patches.shape
    yy, xx = np.mgrid[:h, :w]
    index = ((np.arange(n)[:, None, None]*(h//8) + yy//8)*(w//8) + xx//8)*9
    size = n*(h//8)*(w//8)*9
    hist = (np.bincount((index + lo%9).ravel(), (magnitude*(1-f)).ravel(), minlength=size)
            + np.bincount((index + (lo+1)%9).ravel(), (magnitude*f).ravel(), minlength=size))
    a = hist.reshape(n, h//8, w//8, 9).astype(p.dtype)
    b = np.concatenate((a[:, :-1, :-1], a[:, :-1, 1:], a[:, 1:, :-1], a[:, 1:, 1:]), axis=-1)
    b = np.minimum(b/(np.linalg.norm(b, axis=-1, keepdims=True)+eps), .2)
    return (b/(np.linalg.norm(b, axis=-1, keepdims=True)+.1)).reshape(n, -1).astype('f')


def project(matrix, xy):
    q = xy @ matrix[:, :2].T + matrix[:, 2]
    return q[:, :2] / q[:, 2:]


def grey(walk):
    if not hasattr(walk, '_pair_grey'):
        image = walk.v.image
        if image.dtype != np.uint8:
            image = np.clip(image, 0, 255).astype('u1')
        walk._pair_grey = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    return walk._pair_grey


def crop_blur(image, points, sigma, floating):
    """Blur only the sampled neighbourhood with enough padding for the kernel."""
    pad = int(np.ceil(4*sigma)) + 3
    size = np.array(image.shape[1::-1])
    lo = np.clip(np.floor(points.min(0)).astype(int) - pad, 0, size-1)
    hi = np.clip(np.ceil(points.max(0)).astype(int) + pad, 1, size)
    roi = image[lo[1]:hi[1], lo[0]:hi[0]]
    if floating:
        roi = roi.astype('f')
    if sigma:
        roi = cv.GaussianBlur(roi, (0, 0), sigma)
    return roi, lo


def cell_feature(walk, i, radius):
    t = walk.v.T0
    center = walk.G[i:i+1]
    origin = project(t[0], center)[0]
    u = project(t[1], center)[0] - origin
    norm = np.linalg.norm(u)
    u = u/norm if norm > 1e-6 else np.array([0., -1.])
    right = np.array([-u[1], u[0]])
    disc = project(t[0], center[0] + walk.u*radius)
    z = np.ptp(disc @ right) * 1.15/64
    transform = np.column_stack([right*z, -u*z, origin - right*z*40 + u*z*68]).astype('f')
    yy, xx = np.mgrid[:112, :80]
    p = np.c_[xx.ravel(), yy.ravel(), np.ones(xx.size)] @ transform.T
    im, lo = crop_blur(grey(walk), p, .45*z if z >= 1.3 else 0., False)
    transform[:, 2] -= lo
    patch = cv.warpAffine(im, transform, (80, 112), flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,
                          borderMode=cv.BORDER_REPLICATE)
    seen = cv.erode(walk.clear(p).reshape(112, 80).astype('u1'), np.ones((5, 5), 'u1'))
    return hog(patch[None], seen[None], 30., False)[0]


def disc_points(walk, i, trace):
    h, _, at, radii, _, _ = trace
    u = walk.up(i, h)
    right = np.array([-u[1], u[0]])
    center = walk.G[i] + at
    t = walk.v.T0

    def at_height(level, xy):
        return project(t[level], center + xy)

    side = at_height(h, np.array([[0., 0.], right*.1]))
    if side[1, 0] < side[0, 0]:
        right *= -1

    def orient(dx, dy):
        v = dx[:, None]*right + dy[:, None]*u
        angle = np.arctan2(v[:, 1], v[:, 0]) % (2*np.pi)
        r = np.interp(angle, np.linspace(0, 2*np.pi, 91), np.r_[radii, radii[0]])
        return v*r[:, None]

    x, y = np.meshgrid(*[(np.arange(56)-27.5)/18]*2)
    face = at_height(h, orient(x.ravel(), -y.ravel()))
    angle = np.linspace(-1, 1, 56)*1.35
    arc = orient(np.sin(angle), -np.cos(angle))
    depth = (np.arange(24)-3.5)[:, None, None]/16

    def wall(level):
        upper, lower = at_height(level, arc), at_height(level-1, arc)
        return (upper + depth*(lower-upper)).reshape(-1, 2)

    return np.vstack([face, wall(h), wall(1)])


def evidence(walk, i, model, radius, cell):
    candidates = walk.traced[i]
    points = np.stack([disc_points(walk, i, c) for c in candidates])
    disc = project(walk.v.T0[1], walk.G[i] + walk.u*radius)
    scale = np.ptp(disc[:, 0])/36
    sigma = round(.45*scale, 1) if scale > 1.2 else 0.
    im, lo = crop_blur(grey(walk), points.reshape(-1, 2), sigma, True)
    level = float(np.maximum(walk.v.floor_bgr, 1) @ [.114, .587, .299])
    values = cv.remap(im, (points-lo).astype('f'), None, cv.INTER_LINEAR,
                      borderMode=cv.BORDER_REPLICATE)
    values = (values/level).reshape(len(points), -1, 56).astype('f2')
    visible = walk.clear(points.reshape(-1, 2)).reshape(values.shape)
    face, wall, foot = [hog(values[:, a:b], visible[:, a:b], .5)
                        for a, b in ((0, 56), (56, 80), (80, 104))]
    ones = np.ones(len(points))
    top = np.c_[face, wall, ones] @ model['wt']
    base = np.c_[foot, ones] @ model['wf']
    base = np.where(visible[:, 80:].mean((1, 2)) < .25, np.maximum(base, 0), base)
    seen = np.array([row[4] > .15 for row in candidates])
    weak = np.where(seen, np.minimum(top, base), -9.).max()
    fit = max(row[1] for row in candidates)
    x = np.array([weak, cell, fit])
    return float(np.r_[1., (x-model['m'])/model['sd']] @ model['u'])
