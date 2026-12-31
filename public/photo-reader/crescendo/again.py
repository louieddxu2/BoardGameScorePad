"""Reads some stacks once more, with the cubes on them known: these hide what is under them, and the tops are sought from more sides.
Meant for stacks the reader doubts itself, or where a purple cube belongs to none; a sure answer stands."""
import cv2
import numpy as np
import batch
import frontwalk
import suspect

STARTS = np.stack(np.meshgrid(*[np.linspace(-.5, .5, 6)] * 2), -1).reshape(-1, 2)


class Again:
    """with Again(cells, outlines): read. `outlines`: the cubes in the photo"""

    def __init__(s, cells, outlines):
        s.cells, s.outlines = set(cells), outlines

    def __enter__(s):
        Walk, cells = frontwalk.Walk, s.cells
        s.kept = Walk.__init__, Walk.look, suspect.settle
        init, look, settle = s.kept

        def start(w, f, piece=(), **k):
            init(w, f, set(piece) | cells, **k)
            m = np.zeros(w.v.image.shape[:2], 'u1')
            for q in s.outlines:
                cv2.fillConvexPoly(m, cv2.convexHull(np.rint(np.asarray(q)).astype('i4')), 1)
            m = cv2.dilate(m, np.ones((3, 3), 'u1'), iterations=2)
            w.cover |= m
            z = m if (w.v.h, w.v.w) == m.shape else cv2.resize(m, (w.v.w, w.v.h), interpolation=cv2.INTER_AREA)
            w.free[np.flatnonzero(z.ravel())] = 0

        def closer(w, i, p, rows, x, lean, H, plain, g, found):
            if i not in cells:
                return look(w, i, p, rows, x, lean, H, plain, g, found)
            o, new = w.o, []
            for h in (1, 2, 3, 4):
                C = [c for c in batch.contours(w.v, i, [h] * len(STARTS), STARTS + p, w.size, w.clear) if c and np.linalg.norm(c[0] - p) < .45]
                C = [(a, c) for a, c in zip(w.judges(i, [h] * len(C), C, p), C) if a[0] >= o['sight'] and c[2] >= o['sight_seen'] and c[3] >= o['settle']]
                if C:
                    new.append((h,) + max(C, key=lambda c: c[0][0]))
            return w.join(i, p, new, rows, x, lean, H, plain, g, found)

        def stricter(w, i, p, j, *more):
            """A leader on hardly any edge gives way to a clean outline, even when it looks like a top."""
            if i not in cells or more[-1][j][0] >= w.o['sight']:
                return settle(w, i, p, j, *more)
            low = suspect.SET['low']
            suspect.SET['low'] = 1.01
            try:
                return settle(w, i, p, j, *more)
            finally:
                suspect.SET['low'] = low
        Walk.__init__, Walk.look, suspect.settle = start, closer, stricter

    def __exit__(s, *_):
        frontwalk.Walk.__init__, frontwalk.Walk.look, suspect.settle = s.kept
