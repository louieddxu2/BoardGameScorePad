"""Experimental board-only photometric recovery from frozen detector candidates."""

from functools import lru_cache

import cv2 as cv
import numpy as np
import harmonies_shadow_probe as sp
import harmonies_detector as m


def project_tip(ring, h, center, step, z):
    """Intersect rays with board. z is reciprocal lamp height in disc units."""
    if h * z >= 1:
        raise ValueError("Light must be above the stack")
    return ring + h * (step + z * (ring - center)) / (1 - h * z)


def fit(im, owner, plane, stacks, center):
    scale = min(1, 480 / im.shape[1])
    size = (round(im.shape[1] * scale), round(im.shape[0] * scale))
    board = cv.resize(owner, size, interpolation=cv.INTER_NEAREST) == 0
    light = cv.cvtColor(
        cv.resize(im, size, interpolation=cv.INTER_AREA), cv.COLOR_BGR2GRAY
    ).astype("f")
    valid = cv.erode(board.astype("uint8"), np.ones((5, 5), np.uint8))
    if np.ptp(light) == 0:
        return 0.0, np.zeros(2), 0.0
    light = cv.GaussianBlur(light, (5, 5), 1)
    gx, gy = [cv.Sobel(light, cv.CV_32F, x, 1 - x, scale=0.125) for x in (1, 0)]
    proj = np.diag([scale, scale, 1]) @ plane

    def score(angle, length, z):
        step = length * np.array([np.cos(np.radians(angle)), np.sin(np.radians(angle))])
        area = np.zeros(board.shape, "uint8")
        for ring, h in stacks.values():
            tip = project_tip(ring, h, center, step, z)
            cv.fillConvexPoly(area, sp.polygon(proj, np.vstack((ring, tip))), 1)
        x, y = [cv.Sobel(area, cv.CV_32F, j, 1 - j, scale=0.25) for j in (1, 0)]
        w = valid * cv.magnitude(x, y)
        response = np.clip(-(x * gx + y * gy) / 12, -1, 1) * valid
        return float(response.sum() / (w.sum() + 80)), step, z

    return max(
        (
            score(a, length, z)
            for z in (0, 0.005, 0.01, 0.02, 0.04, 0.08)
            for a in range(0, 360, 15)
            for length in (0.025, 0.05, 0.075, 0.1, 0.125, 0.15, 0.2, 0.3, 0.45, 0.6)
        ),
        key=lambda f: f[0],
    )


def cell_reference(rgb, lit, plane, grid, size):
    """Estimate a palette from this exposure only. Small samples borrow from nearby cells."""
    ids = np.zeros(lit.shape, np.int32)
    corners = m.unit(6) * (0.94 / np.sqrt(3))
    rounded = (
        0.85 * corners[:, None, :] + 0.15 * 0.47 * m.unit(36)[None, :, :]
    ).reshape(-1, 2)
    for i, c in enumerate(grid, 1):
        cv.fillConvexPoly(ids, sp.polygon(plane, c + rounded), i)
    inside = ids > 0
    margin = max(1, round(size * 0.025))
    safe = cv.distanceTransform(inside.astype("uint8"), cv.DIST_L2, 5) > margin
    usable = safe & (lit > 0)
    colors = rgb[usable]
    if len(colors) < max(16, size**2 * 0.01):
        return None
    groups = ids[usable]
    cells = []
    for i in np.unique(groups):
        samples = colors[groups == i]
        if len(samples) < max(12, size**2 * 0.005):
            continue
        cells.append((i, len(samples), np.median(samples, axis=0)))
    if not cells:
        return None
    idx, n, values = map(np.asarray, zip(*cells))
    areas = np.bincount(ids.ravel(), minlength=len(grid) + 1)[idx]
    coverage = n / areas
    keep = coverage >= 0.5 * coverage.max()
    idx, n, values = idx[keep], n[keep], values[keep]
    weights = np.minimum(n / (size**2 * 0.10), 1) / (
        1 + np.sum((grid[:, None] - grid[idx - 1]) ** 2, axis=2)
    )
    palette = weights @ values / weights.sum(1, keepdims=True)
    lut = np.vstack((np.zeros(3), palette)).astype("f")
    mix = cv.GaussianBlur(inside.astype("f"), (0, 0), max(1, size * 0.015))
    mix *= inside
    return lut[ids], mix, inside


def _footprints(owner, plane, stacks, center, step, z):
    shape = owner.shape
    prior = np.zeros(shape, "uint8")
    pitches = []
    core = prior.copy()
    for ring, h in stacks.values():
        xy = m.project(plane, ring)
        pitches.append(np.ptp(xy, axis=0).max())
        base = ring.mean(0)
        cv.fillConvexPoly(core, sp.polygon(plane, base + (ring - base) * 0.35), 1)
        tip = project_tip(ring, h, center, step, z)
        cv.fillConvexPoly(prior, sp.polygon(plane, np.vstack((ring, tip))), 1)
    size = np.median(pitches)

    dist = cv.distanceTransform(1 - prior, cv.DIST_L2, 5)
    near = np.clip(1 - dist / (0.14 * size), 0, 1)
    # Neutral board samples in the lit surround.
    lit = ((owner == 0) & (dist > 0.08 * size)).astype("f")
    return core, size, near, lit


def restore(im, owner, plane, stacks, center, step, z, *, grid=None, fixed_cells=None):
    if not stacks:
        return im.copy()
    core, size, near, lit = _footprints(owner, plane, stacks, center, step, z)

    def blur(x, s):
        return cv.GaussianBlur(x, (0, 0), s)

    rgb = im.astype("f")

    def avg(x):
        r = round(size * 1.05)
        return cv.blur(x, (2 * r + 1, 2 * r + 1))

    cells = fixed_cells
    if cells is None and grid is not None:
        cells = cell_reference(rgb, lit, plane, grid, size)
    if cells is not None:
        target, mix, inside = cells
        lit[inside] = 0
    support = avg(lit)
    ref = avg(rgb * lit[:, :, None]) / np.maximum(0.001, support[:, :, None])
    if cells is not None:
        ref += (target - ref) * mix[:, :, None]
        support = np.maximum(support, mix)
    local = blur(rgb, max(1, size * 0.014))
    ratio = (local + 5) / (ref + 5)
    level = ratio.mean(2)
    spread = ratio.std(2)
    weight = (
        near
        * np.clip((level - 0.225) / 0.14, 0, 1)
        * np.clip((1 - level) / 0.13, 0, 1)
        * np.clip((0.14 - spread) / 0.06, 0, 1)
        * np.clip(support / 0.05, 0, 1)
    )
    interior = cv.distanceTransform((owner != 0).astype("uint8"), cv.DIST_L2, 5)
    weight *= np.clip((0.38 * size - interior) / (0.09 * size), 0, 1)
    weight *= np.clip(
        cv.distanceTransform(1 - core, cv.DIST_L2, 5) / (0.12 * size), 0, 1
    )
    if cells is not None:
        # A mistaken extra layer can cover the floor, but protect walls near the cap.
        cap_distance = cv.distanceTransform((owner <= 0).astype("uint8"), cv.DIST_L2, 5)
        weight[owner < 0] *= np.clip(
            (cap_distance[owner < 0] / size - 0.16) / 0.11, 0, 1
        )
    weight[owner > 0] = 0
    fix = rgb * np.clip((ref + 3) / (local + 3), 1, 3)
    return np.clip(rgb + (fix - rgb) * weight[:, :, None], 0, 255).astype("uint8")


def recover(im, planes, bank, levels, heights, diameter, grid, *, cell_colors=False):
    """Pass the detector's predicted heights, never reference labels."""
    best = bank[bank[..., 0].max(2).mean(1).argmax()]
    stacks = {}
    for i, h in enumerate(levels):
        if heights[i].isdigit():
            c = m.project(np.linalg.inv(planes[h]), best[i, h - 1, 1:])[0]
            stacks[i + 1] = (c + m.unit(48) * diameter / 2, int(h))
    if not stacks:
        return im.copy(), None
    owner = sp.camera(im.shape[:2], planes, stacks)
    center = grid.mean(0)
    score, step, z = fit(im, owner, planes[0], stacks, center)
    if score <= 0:
        return im.copy(), None
    return restore(
        im,
        owner,
        planes[0],
        stacks,
        center,
        step,
        z,
        grid=grid if cell_colors else None,
    ), (score, step, z)


def lower_view_factory(im, planes, bank, levels, grid, width, *, diameter_index=None, soft_floor=False,
                       floor_palette=None, adaptive_empty=True, correct_cast=True):
    """Freeze lighting once, only if an upward comparison is actually needed."""
    d = diameter_index if diameter_index is not None else bank[..., 0].max(2).mean(1).argmax()
    best = bank[d]
    center = grid.mean(0)

    @lru_cache(maxsize=1)
    def prepare():
        # Estimate occupancy from the original votes, before any tie is resolved.
        _, heights, diameter, _ = m.surfaces(
            im, planes, bank, width, geometric_levels=levels.copy(), diameter_index=d, soft_floor=soft_floor,
            xy=grid, floor_palette=floor_palette, adaptive_empty=adaptive_empty, correct_cast=correct_cast
        )
        unit = m.unit(48) * diameter / 2
        stacks = {}
        for i, h in enumerate(levels):
            if heights[i].isdigit():
                c = m.project(np.linalg.inv(planes[h]), best[i, h - 1, 1:])[0]
                stacks[i + 1] = (c + unit, int(h))
        if not stacks:
            return None
        owner = sp.camera(im.shape[:2], planes, stacks)
        score, step, z = fit(im, owner, planes[0], stacks, center)
        if score <= 0:
            return None
        _, size, _, lit = _footprints(owner, planes[0], stacks, center, step, z)
        cells = cell_reference(im.astype("f"), lit, planes[0], grid, size)
        return stacks, unit, step, z, cells

    @lru_cache(maxsize=1)
    def view(i, h):
        state = prepare()
        if state is None:
            return im, None
        stacks, unit, step, z, cells = state
        c = m.project(np.linalg.inv(planes[h]), best[i, h - 1, 1:])[0]
        trial = dict(stacks)
        trial[int(i) + 1] = (c + unit, int(h))
        owner = sp.camera(im.shape[:2], planes, trial)
        fixed = restore(im, owner, planes[0], trial, center, step, z, fixed_cells=cells)
        return fixed, cells[0] if cells is not None else None

    def floor_reference():
        state = prepare()
        if state is None or state[-1] is None:
            return None
        return state[-1][0]

    view.floor_reference = floor_reference
    return view
