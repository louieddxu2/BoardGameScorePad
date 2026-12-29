"""Inspect upper-disc walls in oblique Harmonies A photos. Diagnostic only.

Run with PHOTO CELL OUTPUT.png (one-based cell). Visible means the fraction
of sampled front-wall columns clear of predicted nearer silhouettes.
"""

import argparse
from pathlib import Path
import cv2 as cv
import numpy as np
import harmonies_detector as m
import harmonies_grid_probe as g
import harmonies_height as hh


def front_columns(top, bottom):
    """Inspect the camera-facing wall of just the uppermost disc."""
    tangent = np.roll(top, -1, axis=0) - np.roll(top, 1, axis=0)
    normal = np.column_stack((tangent[:, 1], -tangent[:, 0]))
    normal *= np.sign(((top - top.mean(0)) * normal).sum(1).mean())
    normal /= np.linalg.norm(normal, axis=1, keepdims=True)
    delta = bottom - top
    thickness = (normal * delta).sum(1)
    front = thickness > max(1.0, 0.35 * thickness.max())
    return front


def band_features(color, mask, top, bottom):
    front = front_columns(top, bottom)
    delta = bottom - top
    if not front.any():
        return np.zeros(4)
    t = np.array([0.2, 0.35, 0.5, 0.65, 0.8, 1.15])
    pts = (top[front, None] + delta[front, None] * t[None, :, None]).astype("f")
    pix = cv.remap(color, pts, None, cv.INTER_LINEAR).astype(float)
    blocked = cv.remap(
        mask, pts, None, cv.INTER_NEAREST, borderMode=cv.BORDER_CONSTANT, borderValue=1
    )
    visible = ~blocked[:, :5].any(1)
    if not visible.any():
        return np.zeros(4)
    p = pix[visible]
    wall = p[:, :5]
    chroma = wall / (wall.mean(2, keepdims=True) + 15)
    center = np.median(chroma, axis=(0, 1))
    impurity = np.minimum(np.linalg.norm(chroma - center, axis=2) / 0.35, 1).mean()
    split = np.minimum(np.abs(wall[:, 0] - wall[:, -1]).mean(1) / 50, 1).mean()
    edge = np.minimum(np.abs(p[:, 4] - p[:, 5]).mean(1) / 50, 1)
    edge[blocked[visible, 5] > 0] = 0
    fraction = visible.mean()
    return np.array([impurity, split, edge.mean(), 1]) * fraction


def color_samples(color, mask, top, bottom):
    center = top.mean(0)
    delta = bottom - top
    front = front_columns(top, bottom)
    if not front.any():
        return None

    def sample(p):
        p = p.astype("f")
        ok = (
            cv.remap(
                mask,
                p,
                None,
                cv.INTER_NEAREST,
                borderMode=cv.BORDER_CONSTANT,
                borderValue=1,
            )
            == 0
        )
        if not ok.any():
            return None, 0
        return np.median(
            cv.remap(color, p, None, cv.INTER_LINEAR)[ok], axis=0
        ), ok.mean()

    face, ft = sample(
        center + (top[:, None] - center) * np.linspace(0.6, 0.9, 6)[None, :, None]
    )
    side, fs = sample(
        top[front, None]
        + delta[front, None] * np.linspace(0.25, 0.75, 5)[None, :, None]
    )
    if min(ft, fs) == 0:
        return None
    return face, side, min(ft, fs)


def shading_penalty(samples):
    """Penalize hue changes and unexpectedly bright walls. No penalty without visible samples."""
    hue, light, visible, expected = np.moveaxis(samples, -1, 0)

    def soft(x):
        return 0.06 * np.logaddexp(0, x / 0.06)

    return visible * (
        0.25 * soft(hue - 0.35) + 0.15 * soft(light - np.maximum(expected, 0) - 0.25)
    )


def wall_scores(color, local, top, bottom, front, floor=None):
    steps = np.array([0.18, 0.36, 0.54, 0.72, 0.88, 1.15])
    pts = (
        top[:, front, None]
        + (bottom - top)[:, front, None] * steps[None, None, :, None]
    )
    p = pts.astype("f").reshape(len(top), -1, 2)
    ok = (
        cv.remap(
            local,
            p,
            None,
            cv.INTER_NEAREST,
            borderMode=cv.BORDER_CONSTANT,
            borderValue=1,
        ).reshape(pts.shape[:-1])
        == 0
    )
    pix = cv.remap(color, p, None, cv.INTER_LINEAR).reshape(*ok.shape, 3).astype(float)
    if floor is not None:
        # Ignore board-like samples inside the wall, keeping the outside edge sample.
        ref = cv.remap(floor, p, None, cv.INTER_NEAREST).reshape(*ok.shape, 3)
        matches = (ref[..., 0] > 0) & (np.mean((ref - pix) ** 2, axis=3) < 30**2)
        ok[:, :, :-1] &= ~matches[:, :, :-1]
    visible = ok[:, :, :-1]
    wall = pix[:, :, :-1]
    chroma = wall / (wall.mean(3, keepdims=True) + 15)
    mean = (chroma * visible[..., None]).sum((1, 2)) / np.maximum(
        1, visible.sum((1, 2))
    )[:, None]
    purity = np.exp(
        -np.square(np.linalg.norm(chroma - mean[:, None, None], axis=3) / 0.3)
    )
    spread = np.abs(np.diff(wall, axis=2)).mean(3)
    pair = visible[:, :, 1:] & visible[:, :, :-1]
    continuity = np.exp(-np.square(spread / 25))
    edge = np.abs(pix[:, :, -1] - pix[:, :, -2]).mean(2)
    edgeok = ok[:, :, -1] & ok[:, :, -2]
    a = ((purity - 0.65) * visible).mean((1, 2))
    b = ((continuity - 0.75) * pair).mean((1, 2))
    c = ((np.minimum(1, edge / 50) - 0.35) * edgeok).mean(1)
    support = (a + b) * 0.5 + c
    return support, visible.mean((1, 2))


def joint_indices(layers, links):
    """Best whole stack by dynamic programming, retaining every predecessor."""
    scores = layers[0].copy()
    parents = []
    for layer, cost in zip(layers[1:], links):
        pairs = scores[:, None] - cost
        parents.append(pairs.argmax(0))
        scores = layer + pairs.max(0)
    path = [int(scores.argmax())]
    for parent in reversed(parents):
        path.append(int(parent[path[-1]]))
    return path[::-1]


def seam_cost(t, next_t, above, centers):
    """Estimate seam separation from projected centers in units of one thickness."""
    p = m.project(t, centers)
    delta = m.project(next_t, centers) - p
    depth = np.maximum(1, (delta**2).sum(1))
    gap = m.project(t, above)[:, None] - p[None]
    longitudinal = (gap * delta).sum(2) / depth
    transverse = (gap[:, :, 0] * delta[:, 1] - gap[:, :, 1] * delta[:, 0]) / depth
    return 1.5 * longitudinal**2 + 0.18 * transverse**2


def fit_lower(
    color,
    mask,
    T,
    grid_center,
    upper,
    unit,
    *,
    single_seam=False,
    extra_view=None,
    extra_layers=0,
    offset_weight=0.1,
):
    """Anchor each wall at its own grid offset, selecting all lower discs together."""
    if len(T) <= 2:
        return []
    offsets = np.indices((11, 11)).reshape(2, -1).T * 0.04 - 0.20
    offsets = offsets[np.linalg.norm(offsets, axis=1) <= 0.2201]
    centers = grid_center + offsets
    offset_cost = offset_weight * (np.linalg.norm(offsets, axis=1) / 0.22) ** 2
    rings = centers[:, None, :] + unit
    local = mask.copy()
    cap = np.vstack([m.project(t, upper + unit) for t in T[-2:]])
    cv.fillConvexPoly(local, cv.convexHull(np.rint(cap).astype("i")), 1)

    def measure(j, top, bottom, front):
        # A shared top means the additional discs are at the base.
        if extra_view is not None and j <= extra_layers:
            fixed, floor = extra_view
            return wall_scores(fixed, local, top, bottom, front, floor)
        return wall_scores(color, local, top, bottom, front)

    layers = []
    links = []
    measurements = []
    for j in range(len(T) - 2, 0, -1):
        top = m.project(T[j], rings).reshape(rings.shape)
        bottom = m.project(T[j - 1], rings).reshape(rings.shape)
        front = front_columns(top[0], bottom[0])
        if not front.any():
            return []
        support, visibility = measure(j, top, bottom, front)
        score = support - offset_cost
        if len(T) > 3 or single_seam:
            if layers:
                links.append(seam_cost(T[j], T[j - 1], centers, centers))
            else:
                score = score - seam_cost(T[j], T[j - 1], upper[None], centers)[0]
        layers.append(score)
        measurements.append((top, bottom, front, support, visibility))
    path = joint_indices(layers, links)
    result = []
    for n, idx in enumerate(path):
        top, bottom, front, support, visibility = measurements[n]
        a = top[idx : idx + 1]
        b = bottom[idx : idx + 1]
        if n:
            # Do not credit evidence already covered by a selected higher wall.
            ss, vv = measure(len(path) - n, a, b, front)
            s, vis = ss[0], vv[0]
        else:
            s, vis = support[idx], visibility[idx]
        if not vis:
            break
        penalty = (
            links[n - 1][path[n - 1], idx]
            if n
            else support[idx] - offset_cost[idx] - layers[0][idx]
        )
        result.append((centers[idx], s, vis, s - offset_cost[idx] - penalty))
        hull = np.concatenate((a[0], b[0]))
        cv.fillConvexPoly(local, cv.convexHull(np.rint(hull).astype("i")), 1)
    return result


def vertical_variance(color, mask, top, bottom):
    """Visible fraction times within-column Lab variance. Ignore horizontal shading."""
    front = front_columns(top, bottom)
    if not front.any():
        return 0.0
    p = (
        top[front, None]
        + (bottom - top)[front, None] * np.linspace(0.25, 0.75, 5)[None, :, None]
    ).astype("f")
    ok = (
        cv.remap(
            mask,
            p,
            None,
            cv.INTER_NEAREST,
            borderMode=cv.BORDER_CONSTANT,
            borderValue=1,
        )
        == 0
    )
    if not ok.any():
        return 0.0
    bgr = cv.remap(color, p, None, cv.INTER_LINEAR)
    lab = cv.cvtColor(bgr.astype("f") / 255.0, cv.COLOR_BGR2Lab)
    weight = ok.sum(1, keepdims=True)
    means = (lab * ok[..., None]).sum(1) / np.maximum(1, weight)
    vert = (lab - means[:, None])[ok].std(0)
    return float(np.dot(vert, vert) * ok.mean())


def inspect_walls(
    color,
    T,
    grid,
    bank,
    joint,
    sides,
    *,
    photometry=None,
    lower=None,
    variance=None,
    foreground=None,
    occupancy=None,
    diameter_index=None,
    order=None,
):
    d = diameter_index if diameter_index is not None else int(bank[..., 0].max(2).mean(1).argmax())
    unit = m.unit(96) * (0.81 + 0.02 * d) / 2
    mask = np.zeros(color.shape[:2], np.uint8)
    rim = bank[..., 0].mean(0)
    scores = rim + 0.1 * joint
    provisional = scores - 0.03 * np.arange(1, len(T)) ** 2 * np.nan_to_num(
        np.exp(-((sides / 0.2) ** 2))
    )
    features = np.zeros((*scores.shape, 4))
    history = []
    if order is None:
        order = np.argsort(-m.project(T[0], grid)[:, 1], kind="stable")
    for i in order:
        if foreground is not None and i in foreground:
            foreground[i] = mask.copy()
        best = provisional[i].argmax()
        for h in range(len(T) - 1):
            circle = m.project(np.linalg.inv(T[h + 1]), bank[d, i, h, 1:])[0] + unit
            top = m.project(T[h + 1], circle)
            bottom = m.project(T[h], circle)
            features[i, h] = band_features(color, mask, top, bottom)
            if variance is not None:
                variance[i, h] = vertical_variance(color, mask, top, bottom)
            if h and lower is not None:
                lower[i, h] = fit_lower(
                    color, mask, T[: h + 2], grid[i], circle.mean(0), unit[::2]
                )
            if photometry is not None:
                pair = color_samples(color, mask, top, bottom)
                if pair is None:
                    photometry[i, h] = 0
                else:
                    face, side, visible = pair
                    ratio = np.log((side + 8) / (face + 8))
                    photometry[i, h] = [
                        ratio.std(),
                        ratio.mean(),
                        visible,
                        np.median(history) if history else 0.0,
                    ]
            if h == best:
                hull = np.vstack((top, m.project(T[0], circle)))
        if rim[i, best] * (1 if occupancy is None else occupancy[i]) > 0.26:
            cv.fillConvexPoly(mask, cv.convexHull(np.rint(hull).astype("i")), 1)
            if photometry is not None and photometry[i, best, 2] > 0.5:
                history.append(photometry[i, best, 1])
    return features


def top_overlap(t1, p1, t2, p2, unit, *, smaller=False):
    """Compare both projected disc areas in image space, before masking."""

    def hull(t, p):
        center = m.project(np.linalg.inv(t), p)[0]
        return cv.convexHull(m.project(t, center + unit).astype("f"))

    a, b = hull(t1, p1), hull(t2, p2)
    intersection, _ = cv.intersectConvexConvex(a, b)
    x, y = cv.contourArea(a), cv.contourArea(b)
    area = min(x, y) if smaller else x + y - intersection
    return float(np.clip(intersection / area, 0, 1)) if area > 0 else 0.0


def top_iou(t1, p1, t2, p2, unit):
    return top_overlap(t1, p1, t2, p2, unit)


def stack_drift(centers, radius):
    """Equal-mass discs, top first. Weight each support by its carried load."""
    points = np.asarray(centers, dtype=float)
    loads = np.arange(1, len(points))
    above = points[:-1].cumsum(axis=0) / loads[:, None]
    return float(loads @ np.sum(((above - points[1:]) / radius) ** 2, axis=1))


def floor_evidence(image, floor, mask, T, center, unit):
    """How much of a predicted bottom wall looks like the exposed board?

    Use the original photo to avoid turning real walls into floor through
    relighting. A single gain per pixel permits moderate shading, preserving
    differences in hue. Hidden and uncalibrated areas contribute zero.
    """
    if floor is None:
        return 0.
    ring = center + unit
    top, bottom = (m.project(t, ring) for t in (T[1], T[0]))
    front = front_columns(top, bottom)
    if not front.any():
        return 0.
    steps = np.linspace(.18, .88, 5)[None, :, None]
    p = (top[front, None] + (bottom - top)[front, None] * steps).astype("f")
    visible = cv.remap(mask, p, None, cv.INTER_NEAREST,
                       borderMode=cv.BORDER_CONSTANT, borderValue=1) == 0
    rgb = cv.remap(image, p, None, cv.INTER_LINEAR).astype(float)
    ref = cv.remap(floor, p, None, cv.INTER_NEAREST).astype(float)
    valid = visible & (ref[..., 0] > 0)
    gain = (rgb * ref).sum(2) / np.maximum(1, (ref * ref).sum(2))
    residual = rgb - ref * np.clip(gain, .72, 1.30)[..., None]
    return float((np.exp(-.5 * (residual**2).mean(2) / 16**2) * valid).mean())


def break_ties(
    color,
    T,
    grid,
    bank,
    joint,
    sides,
    votes,
    margin,
    *,
    diameter_index=None,
    occupancy=None,
    floor_weight=0.,
    floor_costs=None,
    same_top=True,
    min_iou=0.95,
    stack_mean=False,
    order=None,
    lower_view=None,
    drift_weight=0.0,
    single_seam=False,
):
    """Choose a taller near-tie only with a distinct visible wall for each lower disc."""
    if floor_weight < 0 or not np.isfinite(floor_weight):
        raise ValueError("Invalid floor weight")
    if margin < 0 or not np.isfinite(margin):
        raise ValueError("Invalid score margin")
    if not 0 <= min_iou <= 1:
        raise ValueError("Invalid top IoU")
    if not np.isfinite(drift_weight) or drift_weight < 0:
        raise ValueError("Invalid drift weight")
    heights = votes.argmax(1) + 1
    d = diameter_index if diameter_index is not None else int(bank[..., 0].max(2).mean(1).argmax())
    unit = m.unit(96) * (0.81 + 0.02 * d) / 2
    mask = np.zeros(color.shape[:2], np.uint8)
    rim = bank[..., 0].mean(0)
    provisional = (
        rim
        + 0.1 * joint
        - 0.03
        * np.arange(1, len(T)) ** 2
        * np.nan_to_num(np.exp(-((sides / 0.2) ** 2)))
    )
    if order is None:
        order = np.argsort(-m.project(T[0], grid)[:, 1], kind="stable")
    floor = lower_view.floor_reference() if floor_weight and lower_view is not None else None
    if floor is not None:
        votes = votes.copy()
    for i in order:
        if floor is not None:
            # Apply before either direct selection or promotion. Keep the
            # provisional foreground fixed, including for rejected heights.
            for h in range(1, len(T) - 1):
                c = m.project(np.linalg.inv(T[h + 1]), bank[d, i, h, 1:])[0]
                support = floor_evidence(color, floor, mask, T, c, unit)
                # Allow partial exposure at a displaced stack boundary.
                cost = floor_weight * max(0., support - .25)**2
                votes[i, h] -= cost
                if floor_costs is not None:
                    floor_costs[i, h] = cost
            heights[i] = votes[i].argmax() + 1
        first = heights[i] - 1
        lead = votes[i, first]
        candidates = (
            range(first + 1, len(T) - 1)
            if lower_view is not None
            else range(len(T) - 2, first, -1)
        )
        for h in candidates:
            if lead - votes[i, h] > margin:
                continue
            pos = bank[d, i, h, 1:]
            center = m.project(np.linalg.inv(T[h + 1]), pos)[0]
            if same_top:
                other = m.project(np.linalg.inv(T[h + 1]), bank[d, i, first, 1:])[0]
                distance = np.linalg.norm(other - center)
                args = (T[first + 1], bank[d, i, first, 1:], T[h + 1], pos, unit)
                if stack_mean:
                    # A change of height can change the projected size of the same disc.
                    if distance > 0.04 and top_overlap(*args, smaller=True) < 0.95:
                        continue
                elif distance > 0.12 or (min_iou and top_iou(*args) < min_iou):
                    continue
            extra_view = lower_view(i, first + 1) if lower_view is not None else None
            walls = fit_lower(
                color,
                mask,
                T[: h + 2],
                grid[i],
                center,
                unit[::2],
                extra_view=extra_view,
                extra_layers=h - first,
                single_seam=single_seam,
                offset_weight=0.4 / (h + 1) if stack_mean else 0.1,
            )
            if len(walls) != h:
                continue
            net = sum(w[3] for w in walls)
            if stack_mean:
                # Compare the original top alone with the taller stack's mean
                # squared displacement. Lower discs are already charged in fit_lower.
                original = m.project(
                    np.linalg.inv(T[first + 1]), bank[d, i, first, 1:]
                )[0]
                old_sq = np.sum((original - grid[i]) ** 2)
                top_sq = np.sum((center - grid[i]) ** 2)
                net += 0.4 * (old_sq - top_sq / (h + 1)) / 0.22**2
            if drift_weight:
                net -= drift_weight * stack_drift(
                    [center, *(w[0] for w in walls)], np.linalg.norm(unit[0])
                )
            if net <= 0:
                continue
            for j, (c, _, visible, _) in zip(range(h, 0, -1), walls):
                if visible < 0.25:
                    break
                step = m.project(T[j], center)[0] - pos
                p = m.project(T[j], c)[0]
                if step @ step < 1e-8 or (p - pos) @ step < 0.5 * (step @ step):
                    break
                pos, center = p, c
            else:
                heights[i] = h + 1
                if lower_view is None:
                    break
                first = h
        # Preserve the foreground mask used when measuring the top walls.
        best = provisional[i].argmax()
        if rim[i, best] * (1 if occupancy is None else occupancy[i]) > 0.26:
            circle = (
                m.project(np.linalg.inv(T[best + 1]), bank[d, i, best, 1:])[0] + unit
            )
            hull = np.vstack([m.project(T[j], circle) for j in (0, best + 1)])
            cv.fillConvexPoly(mask, cv.convexHull(np.rint(hull).astype("i")), 1)
    return heights


def wall_outline(top, bottom):
    """Closed camera-facing strip, including both projected arcs and the two ends."""
    tang = np.roll(bottom, -1, axis=0) - np.roll(bottom, 1, axis=0)
    norm = np.column_stack([tang[:, 1], -tang[:, 0]])
    front = ((bottom - top) * norm).sum(1) * np.sign(
        ((bottom - bottom.mean(0)) * norm).sum()
    ) > 0
    starts = np.flatnonzero(front & ~np.roll(front, 1))
    if not len(starts):
        return np.empty((0, 2))
    ix = (starts[0] + np.arange(front.sum())) % len(front)
    return np.vstack((top[ix], bottom[ix[::-1]], top[ix[0]]))


def visible_segments(path, mask, scale):
    """Use dashed strokes behind nearer disks. Sample end segments as well as arcs."""
    if len(path) < 2:
        return
    lengths = np.r_[0, np.linalg.norm(np.diff(path, axis=0), axis=1).cumsum()]
    distance = np.linspace(
        0, lengths[-1], max(2, int(np.ceil(lengths[-1] * scale)) + 1)
    )
    pts = np.column_stack([np.interp(distance, lengths, c) for c in path.T])
    blocked = (
        cv.remap(mask, pts[:, None].astype("f"), None, cv.INTER_NEAREST).ravel() > 0
    )
    draw = ~blocked | ((distance * scale % 13) < 7)
    edges = np.diff(np.r_[0, draw, 0])
    for a, b in zip(np.flatnonzero(edges == 1), np.flatnonzero(edges == -1)):
        if b - a >= 2:
            yield pts[a:b]


def wall_paths(T, centers, radius, foreground):
    """Each center is ordered from top to bottom. Project each disc independently."""
    mask = foreground.copy()
    for level, center in centers:
        ring = center + m.unit(192) * radius
        top = m.project(T[level], ring)
        bottom = m.project(T[level - 1], ring)
        yield top, wall_outline(top, bottom), mask.copy()
        hull = cv.convexHull(np.rint(np.vstack([top, bottom])).astype("i"))
        cv.fillConvexPoly(mask, hull, 1)


def compare(
    color, T, grid, B, J, num, k, *, shading=False, lower_height=None, tie_margin=None
):
    if tie_margin is not None:
        shading = True
    i = num - 1
    sides = hh.side_scores(color, T, B)
    d = int(B[..., 0].max(2).mean(1).argmax())
    samples = np.empty((*J.shape, 4)) if shading else None
    foreground = {i: None}
    F = inspect_walls(
        color, T, grid, B, J, sides, photometry=samples, foreground=foreground
    )
    term = 0.1 * (F[..., 2] - F[..., 0] - F[..., 1])
    orig = B[..., 0].mean(0) + 0.1 * J
    if shading:
        orig = orig + term
        term = -shading_penalty(samples)
    levels = [
        hh.rank_stacks(T, B, s, sides)[i].argmax() + 1 for s in (orig, orig + term)
    ]
    if lower_height is not None:
        levels = [levels[-1], lower_height]
    if tie_margin is not None:
        votes = hh.rank_stacks(T, B, orig + term, sides)
        levels = [
            levels[-1],
            break_ties(color, T, grid, B, J, sides, votes, tie_margin)[i],
        ]
    hexp = m.project(T[0], grid[i] + m.unit(6) / np.sqrt(3))
    size = 400
    scale = size / (2.7 * np.ptp(hexp[:, 0]))
    offset = np.array([size / 2, size * 0.68]) - hexp.mean(0) * scale
    img = cv.warpAffine(
        color,
        np.column_stack((np.eye(2) * scale, offset)),
        (size, size),
        flags=cv.INTER_CUBIC,
    )
    row = []
    for n, h in enumerate([0] + levels):
        tile = img.copy()

        def line(p, c, closed=False):
            pts = np.rint(p * scale + offset).astype("i")
            for col, w in [((30, 20, 10), 4), (c, 2)]:
                cv.polylines(tile, [pts], closed, col, w, cv.LINE_AA)

        if h:
            line(hexp, (255, 220, 60), True)
            center = m.project(np.linalg.inv(T[h]), B[d, i, h - 1, 1:])[0]
            radius = (0.81 + 0.02 * d) / 2
            fitted = fit_lower(
                color, foreground[i], T[: h + 1], grid[i], center, m.unit(48) * radius
            )
            centers = [(h, center)] + [(h - j - 1, w[0]) for j, w in enumerate(fitted)]
            paths = list(wall_paths(T, centers, radius, foreground[i]))
            face = paths[0][0]
            for segment in visible_segments(
                np.vstack([face, face[0]]), foreground[i], scale
            ):
                line(segment, (65, 70, 255) if n == 1 else (65, 255, 100))
            colors = [(0, 180, 255), (235, 100, 255), (95, 245, 165), (245, 185, 115)]
            for j, (_, outline, mask) in enumerate(paths):
                for segment in visible_segments(outline, mask, scale):
                    line(segment, colors[j])
        txt = (
            f"{k}  #{num}"
            if not h
            else (
                ("Predicted" if n == 1 else "Compare")
                if lower_height is not None
                else ("Before" if n == 1 else "After")
            )
            + f"   H={h}   visible {F[i, h - 1, 3]:.0%}"
        )
        panel = cv.copyMakeBorder(
            tile, 38, 0, 2, 2, cv.BORDER_CONSTANT, value=(28, 25, 23)
        )
        cv.putText(
            panel,
            txt,
            (10, 26),
            cv.FONT_HERSHEY_SIMPLEX,
            0.65,
            (255, 255, 255),
            1,
            cv.LINE_AA,
        )
        row.append(panel)

    return np.hstack(row)


def probe(path, num, *, shading=False, lower_height=None, tie_margin=None):
    gray = m.resized(m.read(path))
    color = m.resized(m.read(path, 1))
    candidates = sorted(
        m.pose_candidates(gray, m.references(), include_points=True),
        key=lambda x: -x[0],
    )
    if not candidates:
        raise ValueError("No pose")
    H = g.choose_pose(gray, candidates, True, outer=True)[0]
    T = m.transforms(m.refine_grid(gray, color, H, m.xy), gray)
    T = np.concatenate([T, [2 * T[-1] - T[-2]]])
    bank = np.array([m.findstack(gray, T, d) for d in [0.81, 0.83, 0.85, 0.87, 0.89]])
    joint = np.array(
        [[g.local_score(color, T, i, h) for h in range(1, 5)] for i in range(len(m.xy))]
    )
    return compare(
        color,
        T,
        m.xy,
        bank,
        joint,
        num,
        Path(path).stem,
        shading=shading,
        lower_height=lower_height,
        tie_margin=tie_margin,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photo")
    parser.add_argument("cell", type=int, choices=range(1, len(m.xy) + 1))
    parser.add_argument("output")
    parser.add_argument(
        "--shading",
        action="store_true",
        help="Compare wall scoring with and without face-to-wall color checks",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--tie-margin",
        type=float,
        help="Compare shaded ranking with taller same-top candidates within this score gap",
    )
    mode.add_argument(
        "--lower-height",
        type=int,
        choices=range(1, 5),
        help="Draw fitted lower walls for predicted and specified heights, without changing ranking",
    )
    args = parser.parse_args()
    if Path(args.output).exists():
        parser.error("Output already exists")
    if not cv.imwrite(
        args.output,
        probe(
            args.photo,
            args.cell,
            shading=args.shading,
            lower_height=args.lower_height,
            tie_margin=args.tie_margin,
        ),
    ):
        raise OSError(args.output)
