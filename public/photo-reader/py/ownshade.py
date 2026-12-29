"""Whether the lowest disc of a stack is only a shadow. Asked after the walk, once the lamp is known, and only between heights that were nearly level.

Supposing n discs, what lies below the foot may be the shadow thrown by disc n, and in a dark strip the clues of `under` see disc n + 1. That shadow alone is made lighter: those of the discs
beneath it lie at the foot, where a side may be. If the strip then no longer looks like a disc, there is none. If it still does, nothing changes."""
import cv2 as cv
import numpy as np
import under
import wholeboard as W

SET = dict(soft=1.5, least=1.1)      # least: a shadow weaker than this is not worth the work


def gain(w, S, tip):
    """How much lighter this photo's board is out of the shadow than in it"""
    stack, dark = np.zeros((S.tall, S.wide), 'i4'), np.zeros((S.tall, S.wide), 'u1')
    for k, h in enumerate(S.read):
        r = S.feet[k, h - 1]
        for m, q in (stack, [W.proj(S.T[0], r), W.proj(S.T[h], r)]), (dark, [W.proj(S.T[0], r), W.proj(S.T[0], tip(r, h))]):
            cv.fillConvexPoly(m, cv.convexHull(np.rint(np.vstack(q)).astype('i')), 1)
    return np.maximum(np.asarray(W.sp.estimate(w.v.image, stack, dark * (stack == 0).astype('u1')), 'f'), 1)


def lighter(w, S, tip, more, k, n):
    """The photo near stack k with the shadow of disc n taken off, wherever a stack of n does not stand -> [(picture, part, kept)] to put back"""
    r = S.feet[k, n - 1]
    m = np.zeros((S.tall, S.wide), 'u1')
    for q, x in ([W.proj(S.T[0], tip(r, h)) for h in (n - 1, n)], 1), ([W.proj(S.T[0], r), W.proj(S.T[n], r)], 0):
        cv.fillConvexPoly(m, cv.convexHull(np.rint(np.vstack(q)).astype('i')), x)
    x, y, a, b = cv.boundingRect(m)
    if not a:
        return []
    part = slice(max(y - 6, 0), y + b + 6), slice(max(x - 6, 0), x + a + 6)
    f = 1 + cv.GaussianBlur(m[part].astype('f'), (0, 0), SET['soft'])[..., None] * (more - 1)
    kept = [(p, part, p[part].copy()) for p in w.v.soft.values()]
    for p, _, old in kept:
        p[part] = np.clip(old * f, 0, 255)
    return kept


def settle(w, take):
    S, lamp = w.lamp
    cells = [i for i, (e, near) in w.under.items() if i in w.covers and w.show[i][0] > 1 and near[w.show[i][0] - 2]
             and w.shadow.get(i) != w.show[i][0]]        # one disc less is nearly level, and no shadow's length speaks for this one
    if lamp is None or not cells:
        return w
    turn, slant = np.radians(lamp[1]), lamp[3]
    step = lamp[2] * np.array([np.cos(turn), np.sin(turn)])
    tip = lambda r, h: S.tips(r, h, step, slant)
    more = gain(w, S, tip)
    if more.mean() < SET['least']:
        return w
    cover = w.cover
    for i in cells:
        h, at, rad = w.show[i]
        e = w.under[i][0]
        if e[h - 1] <= e[h - 2]:        # it never looked like a disc: the height stands on something else
            continue
        ring, k = W.proj(w.v.T0[h], w.G[i] + at + w.u * rad[:, None]), S.cells.index(i)
        w.cover = w.covers[i]
        kept = lighter(w, S, tip, more, k, h - 1)
        disc = w.layers.says([under.cut(w, i, h, *under.same(w, i, ring, h))], w.v.floor_bgr)[0]
        for p, part, old in kept:
            p[part] = old
        if disc < 0 and w.score[i][h - 1] >= w.score[i][h] + w.layers.k * max(disc, -1):
            take(w, i, h - 1)
            w.score[i][h - 1] = max(w.score[i])         # level with the other: the answer is to be checked
    w.cover = cover
    return w
