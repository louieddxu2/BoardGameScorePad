"""Measure support for projected grid edges in a board photograph."""

import numpy as np
import cv2 as cv
import harmonies_detector as m
from harmonies_geometry import print_contour


def seam_scores(im, Hs, front_only=False):
    # Sample each shared edge at 17 points. A seam is darker than BOTH flanks.
    a, b = np.where(
        np.triu(np.isclose(np.linalg.norm(m.xy[:, None] - m.xy, axis=2), 1))
    )
    n = m.xy[b] - m.xy[a]
    qs = (m.xy[a] + m.xy[b])[:, None] / 2 + n[:, None, ::-1] * [1, -1] * np.linspace(
        -0.24, 0.24, 17
    )[None, :, None]
    points = (
        qs[:, :, None]
        + n[:, None, None]
        * np.array([-0.055, -0.035, -0.012, 0, 0.012, 0.035, 0.055])[
            None, None, :, None
        ]
    )

    if front_only:
        # Homogeneous depth increases away from the camera. Freeze the mask
        # for all candidates so each is judged on the same physical seams.
        depth = qs[:, 8] @ Hs[0][2, :2] / Hs[0][2, 2] + 1
        points = points[np.argsort(depth)[:13]]

    def score(H):
        p = m.project(H, points).reshape(-1, 7, 2)
        v = cv.remap(im, p.astype("f"), None, cv.INTER_LINEAR).astype(float)
        depth = np.minimum(v[:, :2].mean(1), v[:, 5:].mean(1)) - v[:, 2:5].min(1)
        return np.clip((depth - 5) / 40, 0, 1).reshape(-1, 17).mean(1)

    return np.array([score(H) for H in Hs])


def outer_scores(im, Hs, base):
    """Follow the signed intensity change from the blank board across exposed sides."""
    normals = m.unit(12)[1::2]
    neighbor = m.xy[:, None] + normals
    outside = np.linalg.norm(neighbor[:, :, None] - m.xy, axis=-1).min(2) > 0.01
    cells, directions = np.where(outside)
    n = normals[directions]
    # Select normals pointing towards the camera, independent of board rotation.
    front = n @ (base[2, :2] / base[2, 2]) < 0
    n = n[front]
    contour = print_contour(m.xy[cells[front]], n, np.linspace(-0.2, 0.2, 13))
    pts = (
        contour[:, :, None]
        + n[:, None, None] * np.linspace(-0.08, 0.08, 9)[None, None, :, None]
    )

    def profile(gray, H):
        q = m.project(H, pts).reshape(-1, 9, 2)
        gray = cv.remap(
            gray, q.astype("f"), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE
        ).astype(float)
        return gray[:, :-2] - gray[:, 2:]

    if not len(n) or m.ref is None or m.template is None:
        return np.zeros((len(Hs), 0))
    expected = profile(cv.cvtColor(m.ref, cv.COLOR_BGR2GRAY), m.template)

    def score(H):
        measured = profile(im, H)
        dot = (expected * measured).sum(1)
        norms = np.linalg.norm(expected, axis=1) * np.linalg.norm(measured, axis=1)
        return np.clip(dot / (norms + 400), 0, 1).reshape(len(n), 13).mean(1)

    return np.array([score(H) for H in Hs])


def choose_pose(im, candidates, front_only=False, *, outer=False):
    """Development thresholds. Weak or missing seams abstain from voting."""
    Hs = np.array([r[1] for r in candidates])
    base = Hs[0]

    def evidence(poses):
        votes = np.maximum(seam_scores(im, poses, front_only) - 0.35, 0)
        if outer:
            boundary = np.maximum(outer_scores(im, poses, base) - 0.25, 0)
            votes = np.column_stack((votes, boundary))
        return votes

    votes = evidence(Hs)
    scores = votes.sum(axis=1)
    j = int(scores.argmax())
    if (
        j == 0
        or np.count_nonzero(votes[j]) < 3
        or scores[j] <= max(1.4 * scores[0], scores[0] + 1)
    ):
        return base, 0, False
    _, _, u, v = candidates[0]
    _, _, uj, vj = candidates[j]
    # Keep compatible artwork anchors even if only a foreground strip is visible.
    keep = np.linalg.norm(m.project(Hs[j], u) - v, axis=1) < 8
    if keep.mean() < 0.8:
        return base, 0, False
    H, _ = cv.findHomography(np.vstack((u[keep], uj)), np.vstack((v[keep], vj)), 0)
    if H is not None and np.isfinite(H).all():
        corners = m.project(H, m.board)
        stable = (
            np.max(np.linalg.norm(corners - m.project(Hs[j], m.board), axis=1)) < 12
        )
        if stable and evidence([H]).sum() > scores[j]:
            return H, j, True
    return Hs[j], j, False


def local_score(raw, A, j, h, *, grid=m.xy):
    # Joint center offset, diameter and vertical scale for the entire stack.
    ring = m.unit(96)

    def proj(A, zz):
        a = np.c_[zz.reshape(-1, 2), np.ones(zz.size // 2)]
        b = np.einsum("nij,nkj->nki", A, a.reshape(len(A), -1, 3))
        return b[:, :, :2] / b[:, :, 2:]

    def solve(w, loss):
        for _ in range(12):
            f = loss(w)
            L = np.stack([(loss(w + e) - f) / 1e-5 for e in np.eye(len(w)) * 1e-5], 1)
            d = np.linalg.lstsq(L, -f, rcond=None)[0]
            a = 1.0
            while a > 0.01 and np.linalg.norm(loss(w + d * a)) > np.linalg.norm(f):
                a /= 2
            w = w + d * a
        return w

    # select near half by projected direction
    def curves(z):
        pts = proj(
            A[: h + 1], grid[j] + z[:2] + np.tile(ring, (h + 1, 1, 1)) * z[2] / 2
        )
        center = pts.mean(1, keepdims=True)
        pts[:, :, 1:2] = center[:, :, 1:2] + (pts[:, :, 1:2] - center[:, :, 1:2]) * z[3]
        return pts

    z = np.array([0.0, 0.0, 0.85, 1.0])
    for radius in [9, 6, 4, 3, 3]:
        pts = curves(z)
        tangent = np.roll(pts, -1, 1) - np.roll(pts, 1, 1)
        n = tangent[:, :, [1, 0]] * [1, -1]
        n /= np.linalg.norm(n, axis=2, keepdims=True)
        mask = n[:, :, 1] > 0.25
        mask[h] = True
        steps = np.arange(-12, 12.01, 0.5)
        q = pts[:, :, None] + n[:, :, None] * steps[:, None]
        pix = cv.remap(
            raw, q.reshape(-1, len(steps), 2).astype("f"), None, cv.INTER_LINEAR
        ).astype(float)
        st = np.linalg.norm(pix[:, 6:] - pix[:, :-6], axis=2).reshape(h + 1, 96, -1)
        scores = np.minimum(st, 110) * np.exp(-0.5 * (steps[3:-3] / radius) ** 2)
        offset = steps[3:-3][scores.argmax(2)]
        weight = mask * np.minimum(scores.max(2) / 55, 1)

        def L(z):
            err = ((curves(z) - pts) * n).sum(2) - offset
            return np.r_[
                z[:2] / 0.065,
                (z[2] - 0.85) / 0.03,
                (z[3] - 1) / 0.03,
                (err * weight).ravel() / 5,
            ]

        z = solve(z, L)
    return (
        np.mean(weight[h])
        + 0.6 * np.mean(weight[0][mask[0]])
        - 0.04 * (z[:2] @ z[:2]) / 0.065**2
    )
