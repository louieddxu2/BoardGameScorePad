"""Whether the sides look like sides. Which way they run in the photo, and how far for one disc, is reckoned from the flat board alone; from nearly
straight above that is a guess. Two things in the photo tell it anew, neither from the angle:
the tops (the higher a stack, the farther its top lies from the middle of its cell) and the sides (light alike from top to bottom, a change at the lower end).
Only if the tops clearly disagree with what was reckoned, and the sides that hardly looked like sides do so their way, the photo is read once more with the new step."""
import cv2 as cv
import numpy as np
import wholeboard as W

SET = dict(least=6, far=3., gain=.05, times=2., lead=.6, keep=.03)       # stacks needed; how many errors off the tops must be; how much, and how many times, more like sides; a sure reading; pull towards the tops
WAY = None      # the step to read with, against the reckoned one (a complex number: turn and length)
ACROSS, DOWN = 24, 6


class Turned(Exception):
    """The walk is to be done again with this step."""


def turn(T, G, r):
    """The planes on top of 0, 1, 2 ... discs when the step of one disc is r times the reckoned one."""
    c = np.r_[G.mean(0), 1]
    at = W.proj(T[0], c[None, :2])[0]
    d = W.proj(T[1], c[None, :2])[0] - at
    d = np.array([d[0] * r.real - d[1] * r.imag, d[0] * r.imag + d[1] * r.real])
    z, a = (T[1] - T[0])[2, 2] * abs(r), T[0] @ c
    E = np.zeros((3, 3))
    E[:, 2] = np.r_[(at + d) * (a[2] + z) - a[:2], z]
    return T[0] + np.arange(len(T))[:, None, None] * E


def tops(w):
    """The step told by where the tops lie, and its error"""
    T, d, e = w.v.T0, [], []
    for i, (h, at, rad) in w.show.items():
        g = w.G[i][None]
        a = W.proj(T[0], g)[0]
        J = np.stack([W.proj(T[0], g + x)[0] - W.proj(T[0], g - x)[0] for x in np.eye(2) * .05], 1) * 10
        q = W.proj(T[h], w.G[i] + at + w.u * rad[:, None])
        size = np.linalg.svd(J)[1][0]
        d.append(complex(*((q.max(0) + q.min(0)) / 2 - a)) / size)
        e.append(complex(*(W.proj(T[h], g)[0] - a)) / size)
    if len(d) < SET['least']:
        return None
    d, e, k = np.array(d), np.array(e), np.ones(len(d))
    for _ in range(20):
        n = (k * abs(e) ** 2).sum()
        r = (k * e.conj() * d).sum() / n
        off = abs(d - r * e)
        s = max(1.2 * np.median(off), .01)
        k = np.minimum(1, 1.5 * s / np.maximum(off, 1e-9))
    return r, s / np.sqrt(n)


def sides(w, light, cells, r):
    """How much the strips look like sides, were the step r: the change of light at the lower end of each disc, less the change within it"""
    T, out, z = turn(w.v.T0, w.G, r), [], (np.arange(DOWN) + .5) / DOWN
    for h, p, cover in cells:
        X = W.proj(np.linalg.inv(T[h]), p)
        top = W.proj(T[h], X)
        dn = (W.proj(T[h - 1], X) - top).mean(0)
        o = top - top.mean(0)
        f = np.flatnonzero(o @ dn > .25 * np.linalg.norm(o, axis=1) * np.linalg.norm(dn))
        if len(f) < 8:
            continue
        f = f[np.linspace(0, len(f) - 1, ACROSS).astype(int)]
        L = [W.proj(T[k], X[f]) for k in range(h, -1, -1)]
        L.append(2 * L[-1] - L[-2])
        q = np.rint(np.stack([L[k] + (L[k + 1] - L[k]) * t for k in range(h + 1) for t in z])).astype(int)
        ok = (q >= 0).all(-1) & (q[..., 0] < light.shape[1]) & (q[..., 1] < light.shape[0])
        q[~ok] = 0
        ok &= cover[q[..., 1], q[..., 0]] == 0
        v, ok, s = light[q[..., 1], q[..., 0]].reshape(h + 1, DOWN, ACROSS), ok.reshape(h + 1, DOWN, ACROSS), []
        for k in range(h):
            c = ok[k, 1:5].all(0) & ok[k + 1, 1:3].all(0)
            if c.sum() >= ACROSS // 4:
                low = v[k, 3:5].mean(0)
                s.append((np.median(np.abs(v[k + 1, 1:3].mean(0) - low)[c].clip(0, .6)) - np.median(np.abs(low - v[k, 1:3].mean(0))[c]), c.mean()))
        if s:
            s = np.array(s)
            out.append((s[:, 0] * s[:, 1]).sum() / s[:, 1].sum())
    return np.mean(out) if len(out) >= SET['least'] else np.nan


def ask(w):
    """The step to read again with, or None: the reckoned one is as good"""
    t = tops(w)
    if t is None or abs(t[0] - 1) < SET['far'] * t[1]:
        return None
    light = np.log(cv.GaussianBlur(np.clip(w.v.image, 0, 255).astype('f'), (0, 0), 1.) @ np.float32([.114, .587, .299]) + 4)
    cover, cells = np.zeros_like(w.cover), []
    for i in w.passed:      # what stands in front of each cell, as the walk met them
        h, at, rad = w.show[i]
        X = w.G[i] + at + w.u * rad[:, None]
        p, s = W.proj(w.v.T0[h], X), np.array(w.score[i], float)
        if s[h] - np.delete(s, h).max() >= SET['lead'] and i not in w.unlike:
            cells.append((h, p, cover.copy()))
        cv.fillConvexPoly(cover, cv.convexHull(np.rint(np.vstack([W.proj(w.v.T0[0], X), p])).astype('i')), 1)
    now = sides(w, light, cells, 1 + 0j)
    near = [t[0] + complex(a, b) * t[1] for a in range(-3, 4) for b in range(-3, 4)]
    fit = np.array([sides(w, light, cells, r) for r in near])
    if np.isnan(now) or np.isnan(fit).all():
        return None
    k = np.nanargmax(fit - SET['keep'] * (abs(np.array(near) - t[0]) / (2 * t[1])) ** 2)
    ask.last = t, now, fit[k], near[k]
    return near[k] if fit[k] >= max(now + SET['gain'], SET['times'] * now) else None


ask.last = None
