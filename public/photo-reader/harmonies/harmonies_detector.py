"""Harmonies board geometry, stack detection and colour measurements."""

from pathlib import Path
import argparse
import json
import cv2 as cv
import numpy as np
from harmonies_geometry import (
    camera_basis as camera_basis,
    project,
    transforms,
    unit,
    refine_grid,
)



def read(path, flag=cv.IMREAD_GRAYSCALE):
    im = cv.imread(str(path), flag)
    if im is None:
        raise FileNotFoundError(path)
    return im


def resized(im):
    return cv.resize(im, (1600, round(1600 * im.shape[0] / im.shape[1])))


cv.setNumThreads(3)
cv.setRNGSeed(42)


r = 3**0.5 / 2
board = np.array([[0, 0], [4 * r, 0], [4 * r, 4], [0, 4]], float)
xy = np.array([[i * r, j + i % 2 * 0.5] for i in range(5) for j in range(5 - i % 2)])


def pose(c):
    return cv.getPerspectiveTransform(board.astype("f"), np.array(c, "f"))


template = None
s = cv.SIFT_create(nfeatures=11000, contrastThreshold=0.012)


def feat(im, mask=None):
    k, d = s.detectAndCompute(im, mask)
    if d is None:
        return None, None
    return np.array([v.pt for v in k]), np.sqrt(d / (d.sum(1, keepdims=True) + 1e-8))


fl = cv.FlannBasedMatcher(dict(algorithm=1, trees=4), dict(checks=48))


def refs(src, h, scales):
    for f in scales:
        mask = np.zeros_like(src)
        cv.fillConvexPoly(
            mask,
            project(h, (board - board.mean(0)) * 1.68 + board.mean(0)).astype("i"),
            255,
        )
        cv.fillConvexPoly(
            mask,
            project(h, (board - board.mean(0)) * 1.21 + board.mean(0)).astype("i"),
            0,
        )
        x, d = feat(cv.resize(src, None, fx=1, fy=f), cv.resize(mask, None, fx=1, fy=f))
        yield project(np.linalg.inv(h), x / [1, f]), d


def find(a, b, shape, *, include_points=False):
    x, d = a
    y, g = b
    if g is None or len(g) < 2:
        return []
    M = [m for m, n in fl.knnMatch(d, g, k=2) if m.distance < 0.86 * n.distance]
    if len(M) < 8:
        return []
    ix, iy = zip(*[(m.queryIdx, m.trainIdx) for m in M])
    u = x[list(ix)]
    v = y[list(iy)]
    H, k = cv.findHomography(u, v, cv.USAC_MAGSAC, 4, maxIters=10000)
    if H is None:
        return []
    p = project(H, board)
    h, w = shape
    if (
        not cv.isContourConvex(p.astype("f"))
        or cv.contourArea(p.astype("f"), oriented=True) < 0.018 * w * h
        or np.any(p < -2)
        or np.any(p > [w + 2, h + 2])
    ):
        return []
    if np.min(np.ptp(u[k.ravel() > 0], axis=0)) < 2:
        return []
    if k.sum() < 7:
        return []
    result = (int(k.sum()), H.tolist())
    if include_points:
        keep = k.ravel() > 0
        result += (u[keep], v[keep])
    return [result]


def references():
    """Optional offline probes can provide a blank image and its board transform."""
    if ref is None or template is None:
        raise ValueError("Supply a reference image and board transform for this offline probe")
    return list(refs(cv.cvtColor(ref, cv.COLOR_BGR2GRAY), template, [1, .8, .6, .45]))


def pose_candidates(im, references, *, include_points=False):
    """Match border artwork. Restart FLANN's random stream per input."""
    cv.setRNGSeed(42)
    D = []
    for f in [1, 0.7, 0.5, 1.4]:
        img = cv.resize(im, None, fx=f, fy=f)
        x, d = feat(img)
        if d is None:
            continue
        for a in references:
            D.extend(find(a, (x / f, d), im.shape, include_points=include_points))
    return D


def locate(im, references):
    D = pose_candidates(im, references)
    if not D:
        return None
    return max(D, key=lambda pair: pair[0])


def findstack(c, T, diam, *, grid=xy, collect=None):
    im = c.astype(np.float32)
    smooth = cv.GaussianBlur(im, (0, 0), 1.35)
    gx = cv.Sobel(smooth, cv.CV_32F, 1, 0, ksize=3) / 8
    gy = cv.Sobel(smooth, cv.CV_32F, 0, 1, ksize=3) / 8

    def sample(arr, P):
        return cv.remap(
            arr,
            P.astype(np.float32),
            None,
            cv.INTER_LINEAR,
            borderMode=cv.BORDER_REPLICATE,
        )

    def edge(p, n):
        a, b = sample(gx, p), sample(gy, p)
        z = abs(a * n[..., 0] + b * n[..., 1])
        return np.minimum(z / 15, 1) * z / (np.hypot(a, b) + 1.5)

    def normals(p):
        t = np.roll(p, -1, axis=1) - np.roll(p, 1, axis=1)
        return np.stack([t[..., 1], -t[..., 0]], -1) / np.linalg.norm(
            t, axis=-1, keepdims=True
        )

    C = unit(96) * diam / 2
    D = np.indices((23, 23)).reshape(2, -1).T * 0.02 - 0.22
    D = D[np.linalg.norm(D, axis=1) < 0.2201]
    out = []
    for i, x in enumerate(grid):
        U = T

        def score(t):
            p = project(t, x + D[:, None] + C).reshape(len(D), 96, 2)
            n = normals(p)
            w = np.maximum.reduce([edge(p + n * r, n) for r in [-1.6, 0, 1.6]])

            return w, p, n

        if collect is not None:
            for h, t in enumerate(U[1:]):
                w, p, _ = score(t)
                collect(i, h, D, w, p)
            continue
        top = np.array([score(t)[0].mean(1) for t in U[1:]])
        pen = 0.035 * (D**2).sum(1) / 0.16**2
        v = top - pen
        out.append(
            [
                [v[h].max(), *project(U[h + 1], x + D[v[h].argmax()])[0]]
                for h in range(len(T) - 1)
            ]
        )
    return np.array(out)


d = np.mgrid[-20:21, -20:21].reshape(2, -1).T / 50
d = d[np.linalg.norm(d, axis=1) < 0.38]


def px(im, P):
    x, y = np.rint(P).astype(int).T
    return im[y.clip(0, len(im) - 1), x.clip(0, im.shape[1] - 1)].astype(float)


ref = None
refcol = np.array([222.0, 211.0, 194.0])  # average colour of an empty cell
g = np.mgrid[-0.95:4.45:0.04, -0.95:4.95:0.04].reshape(2, -1).T
g = g[(np.linalg.norm(g[:, None] - xy, axis=-1).min(1) > 0.68)]

grid = g[(g[:, 0] > -0.65) & (g[:, 0] < 4.12) & (g[:, 1] > -0.76) & (g[:, 1] < 4.68)]


def exposed_samples(points, mask):
    """Exclude projections outside the frame or behind a competing stack."""
    x, y = np.rint(points).astype(int).T
    valid = (x >= 0) & (x < mask.shape[1]) & (y >= 0) & (y < mask.shape[0])
    return points[valid][mask[y[valid], x[valid]] == 0]


def shadowed_board(base, coverage, edge):
    """Require a bright patch and mostly neutral ground with weak rim evidence."""
    neutral = base.min(-1) > 0.72 * base.max(-1)
    return (
        coverage < 0.4
        and edge < 0.3
        and neutral.mean() > 0.75
        and (base.mean(-1) > 175).mean() > 0.05
    )


def visible_face(original, predicted, board, top):
    """Review heavily occluded cells using only exposed, color-corrected samples."""
    if len(board):
        light = (board.min(1) > 0.75 * board.max(1)) & (board.mean(1) > 155)
        if light.mean() > 0.8:
            return "."
        if predicted == "." and light.mean() < 0.2:
            return original
    if predicted not in ".?" and len(top):
        b, g, r = np.median(top, axis=0)
        if b > 1.5 * r and g > 1.12 * r:
            return "B"
    return predicted


def recover_greens(faces, rings):
    """Recover desaturated green only with a similar independent disc on this board."""
    b, g, r = np.moveaxis(rings, -1, 0)
    support = ((g > b * 1.25) & (g >= r * 0.94)).mean(axis=1)
    med = np.median(rings, axis=1)
    chromaticity = med / np.maximum(med.mean(axis=1, keepdims=True), 1)
    distance = np.linalg.norm(chromaticity[:, None] - chromaticity[None], axis=2)
    candidate = np.array(list(faces)) == "S"
    peers = candidate & (support >= 0.5)
    matches = (distance < 0.15) & peers[None]
    np.fill_diagonal(matches, False)
    return "".join(
        "G" if change else face for face, change in zip(faces, peers & matches.any(1))
    )


BASE_CELL_COUNT = len(xy)


def sample_floor(im, H, cells):
    """Read pale patches near the six corners beyond the usual disc radius."""
    offsets = (unit(6)[:, None] * np.linspace(.46, .51, 7)[None, :, None]).reshape(-1, 2)
    p = project(H, cells[:, None] + offsets)
    visible = ((p >= 0) & (p < [im.shape[1], im.shape[0]])).all(1)
    samples = px(im, p[visible])
    usable = ((np.ptp(samples, axis=1) < 70) & (samples.max(1) < 250)
              & (samples.min(1) > 115))
    colors = samples[usable]
    if len(colors) < 20:
        return None
    light = colors.mean(1)
    return np.median(colors[light >= np.percentile(light, 60)], axis=0)


def floor_likeness(im, points, mask, palette):
    """Compare visible colors with the board under bounded scalar shading."""
    q = exposed_samples(points, mask)
    if not len(q):
        return 0.
    colors = px(im, q)
    gain = (colors @ palette) / max(1., palette @ palette)
    delta = colors - np.clip(gain, .52, 1.2)[:, None] * palette
    support = np.exp(-.5 * np.mean(delta**2, axis=1) / 8**2)
    return support.mean() * min(1., 2 * len(q) / len(points))


def border_chroma(im, H):
    if ref is None or template is None:
        return refcol / refcol.mean()
    g = grid
    p = project(H, g)
    r0 = project(template, g)
    k = (
        (p >= 0)
        & (p < [im.shape[1], im.shape[0]])
        & (r0 >= 0)
        & (r0 < [ref.shape[1], ref.shape[0]])
    ).all(1)
    X = px(im, p[k])
    Y = px(ref, r0[k])
    ok = (X.min(1) > 40) & (X.max(1) < 245) & (Y.min(1) > 40) & (Y.max(1) < 245)
    ratios = np.log(X[ok] / Y[ok])
    ratios -= ratios.mean(1, keepdims=True)
    if len(ratios) < 20:
        raise ValueError("Insufficient border samples")
    med = np.median(ratios, axis=0)
    keep = np.linalg.norm(ratios - med, axis=1) < 0.09
    if keep.sum() < 20:
        raise ValueError("Insufficient visible border")
    gain = np.exp(np.median(ratios[keep], axis=0))
    chroma = refcol * gain
    chroma /= chroma.mean()
    return chroma


def surfaces(im, T, bank, native_width, *, geometric_levels=None, face_owner=None, xy=xy, diameter_index=None, soft_floor=False, brightness_override=True,
             floor_palette=None, correct_cast=True, adaptive_empty=True):
    """All geometric distances are in cell pitches. Arrays use OpenCV BGR order."""
    H = T[0]
    k = int(bank[..., 0].max(2).mean(1).argmax()) if diameter_index is None else diameter_index
    X0 = bank[k]
    diam = 0.81 + k * 0.02
    if floor_palette is None and len(xy) == BASE_CELL_COUNT:
        chroma = border_chroma(im, H)
    else:
        chroma = refcol / refcol.mean()
        if floor_palette is not None and correct_cast:
            # The print itself is tinted. Split log chromaticity equally
            # between the prior and the light patches in this photograph.
            chroma = np.sqrt(chroma * (floor_palette / floor_palette.mean()))
            chroma /= chroma.mean()
    if geometric_levels is not None:
        # Experimental path. No color prior or legal-stack postprocessing.
        h0 = np.asarray(geometric_levels, dtype=int) - 1
        if h0.shape != (len(xy),) or np.any((h0 < 0) | (h0 >= bank.shape[2])):
            raise ValueError("Invalid geometric height")
    else:
        # surface color and physical prior
        pos = X0[:, :, 1:]
        Z = X0[:, :, 0].copy()
        for h in range(3):
            centers = project(np.linalg.inv(T[h + 1]), pos[:, h])
            for i, x in enumerate(centers):
                pix = (
                    px(im, project(T[h + 1], x + d[np.linalg.norm(d, axis=1) > 0.23]))
                    / chroma
                )
                b0, g0, r0 = np.median(pix, axis=0)
                if h > 0:
                    if (b0 > 1.55 * r0 and g0 > 1.15 * r0) or (
                        g0 > 1.6 * b0 and r0 > 1.12 * g0 and r0 < 1.6 * g0
                    ):
                        Z[i, h] -= 0.45
                    if h == 2 and r0 > 1.38 * g0:
                        Z[i, h] -= 0.42

        h0 = Z.argmax(1)
    A = np.column_stack((np.arange(1, len(xy) + 1), h0 + 1, X0[np.arange(len(xy)), h0]))
    hsv = cv.cvtColor(im, cv.COLOR_BGR2HSV)

    def sample(P):
        p = np.rint(P).astype(int)
        p = p[((p >= 0) & (p < [hsv.shape[1], hsv.shape[0]])).all(1)]
        return hsv[p[:, 1], p[:, 0]].astype(float)

    info = []
    for i, (_, h, s, u, v) in enumerate(A):
        h = int(h)
        x = xy[i]
        c = project(np.linalg.inv(T[h]), [u, v])[0]
        bottom = project(H, x + d)
        top = project(T[h], c + d)
        hull = cv.convexHull(
            np.vstack([project(t, c + unit(48) * diam / 2) for t in [H, T[h]]]).astype(
                "f"
            )
        )
        info.append((bottom, top, hull, s))

    def white(b):
        H1, S, V = sample(b).T
        z = px(im, b) / chroma
        return (
            np.mean(
                (z.min(1) > 0.75 * z.max(1)) & (z.mean(1) > min(162, 195 * chroma[0]))
            )
            if chroma[0] < 0.76
            else np.mean((S < 80) & (V > 165))
        )

    def color(p, cell):
        q = p[np.linalg.norm(d, axis=1) > 0.25]
        if face_owner is not None:
            x, y = np.rint(q).astype(int).T
            valid = (x >= 0) & (x < im.shape[1]) & (y >= 0) & (y < im.shape[0])
            visible = q[valid][face_owner[y[valid], x[valid]] == cell]
            if len(visible) > 20:
                q = visible
        H1, S, V = sample(q).T
        lab = np.select(
            [
                (S < 85) | ((H1 >= 103) & (H1 < 130) & (S < 160)),
                (H1 >= 70) & (H1 <= 130),
                (H1 >= 26) & (H1 < 70),
                H1 >= 160,
                (H1 <= 16) & (V < 198),
                H1 < 13,
            ],
            list("SBGRNR"),
            "Y",
        )
        votes = {k: np.mean(lab == k) for k in "SBGRNY"}
        return max(votes, key=votes.get)

    W = np.array([white(b) for b, p, f, s in info])

    # coverage by stronger nonempty hypotheses
    out = ""
    exposed = {}
    floor_votes = np.zeros(len(xy))
    coverage = []
    for i, (b, p, f, s) in enumerate(info):
        m = np.zeros(im.shape[:2], "uint8")
        for j, (_, _, g, t) in enumerate(info):
            if (
                j != i
                and W[j] < 0.5
                and t > 0.26
                and (H[2] @ np.r_[xy[j] - xy[i], 0] < 0 or t > s)
            ):
                cv.fillConvexPoly(m, np.rint(g).astype("i"), 1)

        def cov(P):
            x, y = np.rint(P).astype(int).T
            k = (x >= 0) & (y >= 0) & (x < m.shape[1]) & (y < m.shape[0])
            return m[y[k], x[k]].mean()

        if adaptive_empty and floor_palette is not None:
            # Both the base and predicted disc must look like floor. Strong
            # rim evidence protects real gray discs with similar chromaticity.
            floor_votes[i] = min(floor_likeness(im, b, m, floor_palette),
                                 floor_likeness(im, p, m, floor_palette)) * (1 - X0[i, :, 0].max())
        c = color(p, i + 1)
        occ = cov(b)
        tc = cov(p)
        if chroma[0] < 0.74:
            b1, g1, r1 = np.median(
                px(im, p[np.linalg.norm(d, axis=1) > 0.25]) / chroma, axis=0
            )
            if b1 > 1.45 * r1:
                c = "B"
            elif r1 > g1 * 1.6:
                c = "R" if r1 > 120 else "N"
            elif g1 > b1 * 1.35:
                c = (
                    "Y"
                    if r1 > g1 * 1.12 and r1 > 125
                    else "N"
                    if r1 > g1 * 1.25
                    else "G"
                )
            else:
                c = "S"
        if (
            brightness_override and chroma[0] >= 0.74
            and c in "NG"
            and np.median(px(im, p)[:, 1]) > 185
            and np.median(px(im, p)[:, 2]) > 223
        ):
            c = "Y"
        pred = "." if W[i] >= 0.5 else "?" if tc > 0.9 and s < 0.48 and occ > 0.7 else c
        if (
            pred == "S"
            and tc > 0.5
            and s < 0.3
            and np.median(px(im, b)[:, 0] - px(im, b)[:, 2]) > 40
        ):
            pred = "B"
        if geometric_levels is not None and 0.4 < occ < 0.95 and W[i] < 0.5:
            vb = exposed_samples(b, m)
            vp = exposed_samples(p, m)
            exposed[i] = (
                px(im, vb) / chroma if len(vb) else [],
                px(im, vp) / chroma if len(vp) >= 0.2 * len(p) else [],
            )
        coverage.append(occ)
        out += pred

    # Independently sample concentric rings in grid space for the base and each height.
    u = unit(48)
    traces = []
    for h in range(len(T)):
        hp = H if h == 0 else T[h]
        centers = xy if h == 0 else project(np.linalg.inv(hp), X0[:, h - 1, 1:])
        pts = (
            centers[:, None, None]
            + u[None, None] * np.arange(0.05, 0.56, 0.05)[None, :, None, None]
        )
        traces.append(px(im, project(hp, pts)).reshape(len(xy), 11, 48, 3))
    z = np.array(traces) / chroma
    med = np.median(z[:, :, 4:7], axis=(2, 3))
    preds = []
    for i, o in enumerate(out):
        v = z[0, i, :10]
        m = v.mean(-1)
        neutral = v.min(-1) > 0.72 * v.max(-1)
        parts = (neutral & (m > 120)).mean(0)
        edge = X0[i, :, 0].max()
        oc = coverage[i]
        # Follow the selected disc in geometric mode. The first layer can
        # sample a different piece or its wall under an elevated face.
        level = h0[i] + 1 if geometric_levels is not None else 1
        b, g, r = med[level, i]
        top = z[level, i, 3:8].reshape(-1, 3)
        blue = ((top[:, 0] > top[:, 2] * 1.6) & (top[:, 1] > top[:, 2] * 1.12)).mean()
        # Give a ray partial credit until half its samples show pale board.
        floor_support = (np.minimum(2 * parts, 1).mean() if soft_floor
                         else (parts > 0.2).mean())
        if o != ".":
            if (
                blue < 0.2
                and oc > 0.4
                and edge < 0.40
                and (m > 175).mean() > 0.09
                and floor_support > 0.37
            ) or ((parts > 0.7).mean() > 0.90 and m.std() < 22 and m.mean() > 140):
                o = "."
            elif oc > 0.95 and o == "S" and edge < 0.4 and (m > 175).mean() < 0.1:
                o = "?"
            elif o == "N" and r > g * 2 and b > g:
                o = "R"
            elif o == "Y" and g < 0.7 * r and r < 155:
                o = "N"
            elif o == "S" and r > g * 1.34 and r > b * 1.13:
                o = "N"
            elif o in "SGB" and r > 1.15 * g and g > 1.8 * b and r > 160:
                o = "Y"
            elif o in "SG" and (
                (oc > 0.5 and blue > 0.20) or (b > 2 * r and g > 1.5 * r)
            ):
                o = "B"
            elif o == "N" and any(
                g2 >= r2 * 0.95 and g2 > b2 * 1.3 and g2 > 130
                for b2, g2, r2 in med[1:, i]
            ):
                o = "G"
        if i in exposed:
            o = visible_face(out[i], o, *exposed[i])
        if (
            geometric_levels is not None
            and o not in ".?"
            and shadowed_board(v, oc, edge)
        ):
            o = "."
        preds.append("." if floor_votes[i] > .30 else o)
    faces = "".join(preds)
    if geometric_levels is not None:
        rings = z[h0 + 1, np.arange(len(preds)), 3:8].reshape(len(preds), -1, 3)
        faces = recover_greens(faces, rings)
    pitch = np.linalg.norm(project(H, xy) - project(H, xy + [0, 1]), axis=1)
    if np.median(pitch) * native_width / im.shape[1] < 32:
        faces = far_faces(z, faces)
    if geometric_levels is not None:
        levels = "".join(f if f in ".?" else str(h + 1) for f, h in zip(faces, h0))
        return faces, levels, diam, chroma
    return faces, heights(faces, h0 + 1, bank, z, T, xy), diam, chroma


def far_faces(z, faces):
    # At fewer than 32 original pixels per pitch, cubes and neighboring
    # shadows dominate the median. Accumulate area votes in the first rim.
    result = list(faces)
    for i, label in enumerate(faces):
        base = z[0, i, :8].reshape(-1, 3)
        b, g, r = z[1, i, 3:8].reshape(-1, 3).T
        if np.mean((base.min(1) > 0.73 * base.max(1)) & (base.mean(1) > 125)) > 0.55:
            result[i] = "."
        elif label not in ".?":
            if np.mean(b > 1.5 * r) > 0.18:
                result[i] = "B"
            elif np.mean((r > 1.2 * g) & (g > 1.8 * b) & (g > 85)) > 0.40:
                result[i] = "Y"
            elif np.mean((g > 0.9 * r) & (b < g * 0.65)) > 0.10:
                result[i] = "G"
    return "".join(result)


def heights(faces, h, bank, z, T, xy):
    # Ambiguity between nearly equivalent ellipse fits. Measure top shift in pitches.
    shift = np.linalg.norm(project(np.linalg.inv(T[1]), project(T[2], xy)) - xy, axis=1)
    k = bank[:, :, :, 0].max(2).mean(1).argmax()
    X = bank[k]
    steep = np.median(shift) < 0.12
    out = []
    for i, y in enumerate(faces):
        if y in ".?":
            out.append(y)
            continue
        levels = {"Y": 1, "B": 1, "R": 2, "N": 2, "G": 3, "S": 3}[y]
        ds = bank[:, i, :levels, 0]
        value = min(int(h[i]), levels)
        ring = z[0, i, 7:9].mean(-1)
        if levels > 1 and steep:
            value = 1
            if np.percentile(ring, 25) < ring.mean() * 0.5:
                value = 2
            if y == "S" and ds[:, 0].argmax() >= 3 and ds[0, 0] < ds[:, 0].max() * 0.85:
                b, g, r = z[0, i, :5].reshape(-1, 3).T
                amber = np.mean((r > 1.15 * g) & (g > 1.35 * b) & (r > 140))
                if amber > 0.05 or np.percentile(ring, 25) < 90:
                    value = 2
            if (
                y == "S"
                and np.percentile(ring, 10) < ring.mean() * 0.35
                and ds.mean(0)[1] > ds.mean(0)[0]
            ):
                value = 2
            if y == "S" and ds.mean(0)[2] - ds.mean(0)[1] > 0.08:
                value = 3
            if y == "R":
                value = 2 if np.ptp(ds.mean(0)) < 0.025 else 1
            if y == "G":
                b, g, r = z[0, i, :5].reshape(-1, 3).T
                rim = z[0, i, 7:10]
                wood = (
                    (rim[:, :, 2] > 1.2 * rim[:, :, 1])
                    & (rim[:, :, 0] < rim[:, :, 1])
                    & (rim[:, :, 2] < 135)
                )
                if (
                    wood.mean() > 0.03
                    and np.median(ring) > 110
                    and np.ptp(ds.mean(0)) < 0.02
                ):
                    value = 2
                if np.mean((r > 1.15 * g) & (g > 1.35 * b) & (r > 140)) > 0.25:
                    value = 2
        elif levels > 1:
            if y == "S" and h[i] > 1:
                value = int(ds.mean(0).argmax() + 1)
                if value == 3 and ds.mean(0)[0] + 0.06 >= ds.mean(0).max():
                    value = 1
            if y == "R":
                value = int(ds.mean(0).argmax() + 1)
                rim = z[0, i, 5:9]
                if np.mean(np.ptp(rim, axis=-1) < 30) > 0.25:
                    value = 2
            if y == "G":
                b, g, r = z[0, i, 6:8].reshape(-1, 3).T
                wood = ((r > 1.28 * g) & (r > 1.32 * b) & (g > 35) & (r < 160)).mean()
                if np.ptp(ds.mean(0)) < 0.04 and wood < 0.18:
                    value = 1
                elif wood > 0.28 and value == 1:
                    value = 2 + int(ds.mean(0)[2] > ds.mean(0)[1])
            if (
                y in "NG"
                and (y == "N" or wood > 0.28)
                and abs(X[i, 1, 0] - X[i, 0, 0]) < 0.06
                and X[i, 2, 0] < X[i, 1, 0] + 0.03
            ):
                distances = [
                    np.linalg.norm(
                        project(np.linalg.inv(T[k + 1]), X[i, k, 1:])[0] - xy[i]
                    )
                    for k in range(2)
                ]
                if distances[1] < distances[0]:
                    value = 2
        out.append(str(value))
    return "".join(out)


def detect(path, refs, *, mode="vertical"):
    original = read(path)
    gray = resized(original)
    found = locate(gray, refs)
    if not found:
        return {"error": "No board"}
    matches, grid_pose = found
    color = resized(read(path, cv.IMREAD_COLOR))
    H = refine_grid(gray, color, np.array(grid_pose), xy, mode=mode)
    T = transforms(H, gray)
    bank = np.array(
        [findstack(gray, T, diam) for diam in [0.81, 0.83, 0.85, 0.87, 0.89]]
    )
    faces, levels, diam, light = surfaces(color, T, bank, original.shape[1])
    return dict(
        faces=faces,
        heights=levels,
        diameter=diam,
        inliers=matches,
        light_bgr=light.tolist(),
        corners=project(T[0], board).tolist(),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photos", type=Path, nargs="+")
    parser.add_argument(
        "--edges",
        choices=("vertical", "all", "front", "flanks"),
        default="vertical",
        help="Hex edges for pose refinement: vertical weighting, all, front only, or front with half-weight sides",
    )
    args = parser.parse_args()
    refs = references()
    for photo in args.photos:
        print(
            json.dumps(
                dict(file=str(photo), result=detect(photo, refs, mode=args.edges))
            ),
            flush=True,
        )
