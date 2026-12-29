"""Bounded pair comparisons for the front-to-back Harmonies reader.

Instantiate per photo. All comparisons happen before their consumer: occupancy
before placing/hiding, height before tracing the winner, colour at final read.
The raw scores stay available for confidence and two-view fusion.
"""
import time

import cv2 as cv
import numpy as np

from harmonies_pair_features import cell_feature, evidence

COLORS = 'BYRGSN'
LIMIT = 4.


def clipped_delta(logit, weight):
    if not np.isfinite(logit):
        return 0.
    return weight * max(-LIMIT, min(float(logit), LIMIT))


def cap_by_agreement(cell, combined, weight):
    """No stronger than the whole-cell support. Conflicting signs cancel."""
    limit = clipped_delta(LIMIT*cell, weight)
    return max(min(0., limit), min(max(0., limit), clipped_delta(combined, weight)))


def leading_color(tints, j):
    # places() can weigh a second batch. Its extra reference rows are at the end.
    for batch in tints:
        if j < batch.shape[1]:
            return COLORS[batch[:, j].argmax()]
        j -= batch.shape[1]
    raise IndexError('No matching tint for top')


def ring_pixels(walk, i):
    """Only sample the visible interior before hide() covers it."""
    h, offset, radius = walk.show[i]
    v = walk.v
    ring = walk.u[::3] * radius[::3, None]
    points = walk.G[i] + offset + np.vstack([ring * z for z in (.55, .72, .86)])
    matrix = v.T0[h]
    p = points @ matrix[:, :2].T + matrix[:, 2]
    xy = p[:, :2] / p[:, 2:]
    visible = walk.clear(xy)
    if visible.sum() < 12:
        return None
    x, y = np.rint(xy[visible]).astype(int).T
    return v.image[y, x]


def color_vector(pixels, floor):
    bgr = np.log((pixels.astype(float) + 5) / (np.asarray(floor) + 5))
    channels = np.column_stack((bgr[:, 2]-bgr[:, 1], bgr[:, 0]-bgr[:, 1], bgr.mean(1)))
    return np.percentile(channels, (20, 50, 80), axis=0).ravel()


def face_texture(walk, i):
    """How busy the visible top face is: the usual light step between neighbouring
    pixels, taken against the board so that neither hue nor lamp strength counts."""
    v = walk.f.v
    if not hasattr(walk, '_pair_steps'):
        light = np.log((np.maximum(v.bgr, 3)/np.maximum(v.floor_bgr, 1)).mean(1)).reshape(v.h, v.w).astype('f')
        x, y = [cv.Sobel(light, cv.CV_32F, *d)/8 for d in ((1, 0), (0, 1))]
        walk._pair_steps = np.hypot(x, y).ravel()
    face = walk.f.state[i]['f'][0]
    seen = face[walk.free[face] > 0]
    if len(seen) < max(40, .3*len(face)):
        return None
    return float(np.log(np.median(walk._pair_steps[seen]) + .003))


def geometry(trace, unit):
    _, fit, at, radius, seen, _ = trace
    return np.array([np.clip(fit, -10, 15) / 10, seen, abs(radius.mean()/unit - 1)*10,
                     np.linalg.norm(at)*5])


class PairScore:
    def __init__(self, weights=None, colors='S', weight=.25, *, hues=None, textures=None,
                 heights=None, observe=None):
        if not np.isfinite(weight) or weight < 0:
            raise ValueError('The evidence weight must be finite and nonnegative')
        self.model = weights
        self.colors = colors
        self.weight = weight
        self.hues = hues or {}
        self.textures = textures or {}
        self.heights = heights or {}
        self.observe = observe
        self.rings = {}
        self.steps = {}
        self.changed = set()
        self.moved = {}

    def floor(self, walk, i, j, best, zero, radius):
        # This bound only avoids work that provably cannot change the decision.
        if (self.model is None or zero <= -90 or best <= -90 or
                abs(best-zero) > LIMIT*self.weight or not walk.traced[i]):
            return zero
        color = leading_color(walk.pair_tints, j)
        if color not in self.colors:
            return zero
        start = time.perf_counter()
        cell = float(np.r_[cell_feature(walk, i, radius), 1.] @ self.model['ws'])
        margin = best-zero
        possible = clipped_delta(LIMIT*cell, self.weight)
        z = None
        delta = 0.
        if (margin > 0) != (margin + possible > 0):
            z = evidence(walk, i, self.model, radius, cell)
            delta = cap_by_agreement(cell, z, self.weight)
        if self.observe:
            elapsed = 1000*(time.perf_counter()-start)
            self.observe((i+1, color, margin, z, delta, elapsed, cell))
        if (best > zero) != (best > zero-delta):
            self.changed.add(i)
        return zero-delta

    def height(self, walk, i, scores, rows, j, unit):
        # Compare two existing viable placements, never synthesize a missing one.
        raw = walk.score[i]
        a, b = sorted(np.argsort(raw)[-2:])
        pair = str(a) + str(b)
        if not a or pair not in self.heights or min(raw[a], raw[b]) <= -90:
            return j
        diff = raw[a]-raw[b]
        if abs(diff) > LIMIT*self.weight:
            return j
        traced = {t[0]: t for t in walk.traced[i]}
        # In full mode a height may have several traces. Do not substitute
        # the last one for the placement that actually won that height.
        if (len(traced) != len(walk.traced[i]) or a not in traced or b not in traced
                or rows[j] not in (a, b)):
            return j
        x = geometry(traced[a], unit) - geometry(traced[b], unit)
        d = diff + clipped_delta(x @ self.heights[pair], self.weight)
        winner = a if d > 0 else b
        if d == 0 or winner == rows[j]:
            return j
        self.changed.add(i)
        return int(np.argmax(np.where(rows == winner, scores, -np.inf)))

    def top_color(self, walk, i, tint, original):
        a, b = sorted(np.argsort(tint)[-2:])
        pair = COLORS[a] + COLORS[b]
        gap = tint[a]-tint[b]
        pixels = self.rings.get(i)
        if (pixels is None or pair not in self.hues or abs(gap) > LIMIT*self.weight
                or original != int(np.argmax(tint))):
            return original
        x = color_vector(pixels, walk.v.floor_bgr)
        z = np.r_[x, 1.] @ self.hues[pair]
        if pair in self.textures and self.steps.get(i) is not None:
            slope, base = self.textures[pair]
            z += slope*self.steps[i] + base
        d = gap + clipped_delta(z, self.weight)
        self.moved[i] = int(a), d-gap
        revised = original if d == 0 else int(a if d > 0 else b)
        if revised != original:
            self.changed.add(i)
        if self.observe:
            self.observe((i+1, pair, gap, z, d-gap, 0., x))
        return revised

    def remember(self, walk, i):
        if self.hues:
            self.rings[i] = ring_pixels(walk, i)
        if self.textures:
            self.steps[i] = face_texture(walk, i)

    def confidence(self, i, original):
        # Evidence for only one property cannot certify the full cell.
        return 0. if i in self.changed else original
