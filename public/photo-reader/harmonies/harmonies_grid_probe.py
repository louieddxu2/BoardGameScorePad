"""Development replay for oblique A-side photos, with four possible heights.
Run python scripts/harmonies_grid_probe.py from the checkout with local images.
The 45 hand-selected visible cells are not a blind test. Compare all labeled
fields separately using the original rule-aware classifier on both poses.
"""

import argparse
import json
import numpy as np
import cv2 as cv
import harmonies_detector as m
from harmonies_geometry import print_contour

VISIBLE = {
    "18": [7, 21, 13, 18, 8],
    "19": [2, 18, 5, 23, 9],
    "ho1_2": [12, 14, 23, 22, 18],
    "ho4_9": [19, 22, 18, 14, 9],
    "ho5_6": [3, 9, 7, 14, 18, 13, 15],
    "nw1_3": [4, 18, 14, 5, 22],
    "nw8_5": [8, 13, 22, 6, 15],
    "nw9_0": [5, 14, 23, 20, 10],
    "nw9_4": [7, 15, 20],
}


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

    if not len(n):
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


def evaluate(c, im, color, width, H):
    T = m.transforms(H, im)
    T4 = np.concatenate([T, [T[3] + (T[1] - T[0])]])
    B = np.array([m.findstack(im, T4, r) for r in [0.81, 0.83, 0.85, 0.87, 0.89]])
    f, h = m.surfaces(color, T, B[:, :, :3].copy(), width)[:2]
    bad = e.compare(c, dict(faces=f, heights=h))[2]
    rows = []
    key = c["id"]
    for k in VISIBLE[key]:
        vals = [local_score(color, T4, k - 1, h) for h in range(1, 5)]
        V = B[:, k - 1, :, 0].mean(0)
        rows.append((key, k, int(c["heights"][k - 1]), V, np.array(vals)))
    return bad, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--front-only",
        action="store_true",
        help="Use only the 13 closest seams for scoring",
    )
    args = parser.parse_args()
    refs = m.references()
    ref = json.loads(e.MANIFEST.read_text(encoding="utf-8-sig"))
    before = []
    after = []
    for c in ref["cases"] + ref["additional"]:
        key = c["id"]
        if key not in VISIBLE:
            continue
        path = e.path_for(c)
        gray = m.read(path)
        im = m.resized(gray)
        color = m.resized(m.read(path, 1))
        candidates = sorted(
            m.pose_candidates(im, refs, include_points=True), key=lambda r: -r[0]
        )
        if not candidates:
            raise RuntimeError("Missing board " + key)
        base = np.array(candidates[0][1])
        H, j, merged = choose_pose(im, candidates, args.front_only)
        old = evaluate(c, im, color, gray.shape[1], base)
        new = evaluate(c, im, color, gray.shape[1], H) if j else old
        print(
            key, "rank", j + 1, "merged", merged, "errors", old[0], new[0], flush=True
        )
        before.extend(old[1])
        after.extend(new[1])
    for label, rows in [("original", before), ("seams", after)]:
        for w in [0, 0.05, 0.1, 0.2, 0.4]:
            errors = [
                (key, k) for key, k, t, v, f in rows if (v + w * f).argmax() + 1 != t
            ]
            print(label, w, len(rows) - len(errors), len(rows), errors)


if __name__ == "__main__":
    main()
