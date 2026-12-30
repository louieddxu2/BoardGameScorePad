"""Moves a flat thing (a board, tiles on the table) from one preview frame to the next. Knows no game."""
import cv2 as cv
import numpy as np


def project(H, p):
    q = np.c_[p, np.ones(len(p))] @ H.T
    return q[:, :2] / q[:, 2:]


def follow(g0, g1, H, v, w=480):
    """H: from places on the thing to the grey picture g0; v: places on it worth following. Returns the same for g1, or None."""
    f = w / g0.shape[1]
    a, b = [cv.resize(q, None, fx=f, fy=f, interpolation=cv.INTER_AREA) for q in (g0, g1)]
    S = np.diag([f, f, 1.])
    p = project(S @ H, v).astype('f')
    p = p[((p > 4) & (p < np.array(a.shape[::-1]) - 4)).all(1)]
    if len(p) < 8:
        return None
    q, st, _ = cv.calcOpticalFlowPyrLK(a, b, p[:, None], None, winSize=(21, 21), maxLevel=3)
    s = st.ravel() > 0
    if s.sum() < 8:
        return None
    W, _ = cv.findHomography(p[s], q[s, 0], cv.RANSAC, 1.5)
    return None if W is None else np.linalg.inv(S) @ W @ S @ H
