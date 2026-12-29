"""Experimental visibility and cast shadows on horizontal surfaces. BGR images."""

import cv2 as cv
import numpy as np
import harmonies_detector as m


def polygon(t, points):
    return cv.convexHull(np.rint(m.project(t, points)).astype("i"))


def layer(rings, h):
    """Accept a single shared rim or independent rims ordered bottom to top."""
    return rings if rings.ndim == 2 else rings[h - 1]


def fit_layers(im, planes, grid, stacks):
    """Fit from the front, falling back to the nearest supported upper center."""
    from harmonies_wall_probe import fit_lower

    foreground = np.zeros(im.shape[:2], np.uint8)
    fitted = {}
    diagnostics = {}
    order = np.argsort(-m.project(planes[0], grid)[:, 1], kind="stable")
    for idx in order:
        cell = int(idx) + 1
        if cell not in stacks:
            continue
        rim, height = stacks[cell]
        center = rim.mean(axis=0)
        unit = rim - center
        walls = (
            fit_lower(
                im,
                foreground,
                planes[: height + 1],
                grid[idx],
                center,
                unit,
                single_seam=True,
            )
            if height > 1
            else []
        )
        rings = [rim] * height
        details = []
        for h in range(height, 0, -1):
            source = "top"
            if h < height:
                j = height - 1 - h
                if j < len(walls):
                    rings[h - 1] = walls[j][0] + unit
                    source = "wall"
                else:
                    rings[h - 1] = rings[h]
                    source = "inherited"
            r = rings[h - 1]
            details.append(
                dict(level=h, source=source, offset=(r.mean(0) - grid[idx]).tolist())
            )
            hull = cv.convexHull(np.vstack([polygon(planes[t], r) for t in [h - 1, h]]))
            cv.fillConvexPoly(foreground, hull, 1)
        diagnostics[cell] = details
        fitted[cell] = (np.stack(rings) if height > 1 else rim, height)
    return fitted, diagnostics


def camera(shape, planes, stacks):
    """Draw layers from bottom to top. -1 denotes side walls, 0 board, >0 cell."""
    owner = np.zeros(shape, np.int16)
    for h in range(1, len(planes)):
        for cell, (ring, height) in stacks.items():
            if height < h:
                continue
            ring = layer(ring, h)
            bottom = polygon(planes[h - 1], ring)
            top = polygon(planes[h], ring)
            cv.fillConvexPoly(owner, cv.convexHull(np.vstack((bottom, top))), -1)
        for cell, (ring, height) in stacks.items():
            if height == h:
                cv.fillConvexPoly(owner, polygon(planes[h], layer(ring, h)), cell)
    return owner


def cast(shape, plane, level, stacks, step):
    """Sweep vertical cylinders along a light ray onto one receiver plane."""
    mask = np.zeros(shape, np.uint8)
    for ring, height in stacks.values():
        if height <= level:
            continue
        # Project each disc from its actual altitude. Do not fill the gap
        # between a shifted upper disc and the plane underneath it.
        start = level
        while start < height:
            r = layer(ring, start + 1)
            end = height if ring.ndim == 2 else start + 1
            while end < height and np.array_equal(r, layer(ring, end + 1)):
                end += 1
            points = np.vstack((r + (start - level) * step, r + (end - level) * step))
            cv.fillConvexPoly(mask, polygon(plane, points), 1)
            start = end
    return mask


def illumination(owner, planes, stacks, step):
    shadow = np.zeros(owner.shape, np.uint8)
    for h, t in enumerate(planes):
        mask = cast(owner.shape, t, h, stacks, step)
        if h == 0:
            shadow[owner == 0] = mask[owner == 0]
        for cell, (_, height) in stacks.items():
            if height == h:
                shadow[owner == cell] = mask[owner == cell]
    return shadow


def direction(im, owner, plane, stacks):
    """Match signed gradients at projected boundaries, ignoring object edges."""
    scale = min(1, 480 / im.shape[1])
    size = (round(im.shape[1] * scale), round(im.shape[0] * scale))
    board = cv.resize(owner, size, interpolation=cv.INTER_NEAREST) == 0
    light = cv.cvtColor(
        cv.resize(im, size, interpolation=cv.INTER_AREA), cv.COLOR_BGR2GRAY
    ).astype("f")
    valid = cv.erode(board.astype("uint8"), np.ones((5, 5), np.uint8))
    light = cv.GaussianBlur(light, (5, 5), 1)
    gx, gy = [cv.Sobel(light, cv.CV_32F, x, 1 - x, scale=0.125) for x in (1, 0)]
    proj = np.diag([scale, scale, 1]) @ plane

    def score(angle, length):
        step = length * np.array([np.cos(np.radians(angle)), np.sin(np.radians(angle))])
        area = cast(board.shape, proj, 0, stacks, step)
        x, y = [cv.Sobel(area, cv.CV_32F, x, 1 - x, scale=0.25) for x in (1, 0)]
        weight = valid * cv.magnitude(x, y)
        response = np.clip(-(x * gx + y * gy) / 12, -1, 1) * valid
        # Regularize short boundaries with little visible evidence.
        fit = float(response.sum() / (weight.sum() + 80))
        return fit, angle, length, step

    best = max(
        (
            score(a, length)
            for a in range(0, 360, 15)
            for length in (0.05, 0.1, 0.15, 0.2, 0.3, 0.45, 0.6)
        ),
        key=lambda f: f[0],
    )
    if best[0] <= 0:
        return 0.0, 0, 0.0, np.zeros(2)
    return best


def estimate(im, owner, shadow):
    """Pair pixels across a projected edge rather than pooling unrelated terrain."""
    side = np.minimum(im.shape[1] // 180 + 1, 12)
    mask = shadow.astype("f")
    dx, dy = [cv.Sobel(mask, cv.CV_32F, x, 1 - x) for x in (1, 0)]
    norm = cv.magnitude(dx, dy)
    y, x = np.nonzero((norm > 0) & (owner == 0) & (mask > 0))
    u = np.rint(side * dx[y, x] / norm[y, x]).astype(int)
    v = np.rint(side * dy[y, x] / norm[y, x]).astype(int)
    ok = (x >= side) & (x < im.shape[1] - side) & (y >= side) & (y < im.shape[0] - side)
    y, x, u, v = y[ok], x[ok], u[ok], v[ok]
    a, b = (y + v, x + u), (y - v, x - u)
    dark, lit = im[a].astype(float), im[b].astype(float)
    ratio = lit / np.maximum(dark, 1)
    valid = (
        (owner[a] == 0)
        & (owner[b] == 0)
        & (mask[a] > 0)
        & (mask[b] == 0)
        & (dark.min(1) > 12)
        & (lit.mean(1) > dark.mean(1) + 8)
        & (ratio.std(1) < 0.35)
    )
    if valid.sum() < 12:
        return np.ones(3)
    return np.clip(np.median(ratio[valid], 0), 1, 3)


def compensate(im, owner, shadow, gain):
    shadow = (shadow.astype(bool) & (owner >= 0)).astype("uint8")
    a = cv.GaussianBlur(shadow.astype("f"), (0, 0), 1.5) * shadow
    y = cv.cvtColor(im, cv.COLOR_BGR2GRAY).astype("f")
    local = cv.GaussianBlur(y, (0, 0), 3)
    # Roll off the correction as pixels approach the highlight limit.
    peak = cv.GaussianBlur(im.max(2).astype("f"), (0, 0), 2)
    target = im.astype("f") * gain
    delta = target - im
    room = np.maximum(255.0 - im, 1)
    x = delta / room
    t = np.maximum(0, x - 0.55)
    roll = np.minimum(0.55, x) + 0.45 * t / (0.45 + t)
    strength = a * np.clip((200 - local) / 65, 0, 1) * np.clip((240 - peak) / 65, 0, 1)
    # Limit board recovery to the ambient brightness of nearby lit board pixels.
    lit = ((owner == 0) & (shadow == 0)).astype("f")
    r = max(3, round(min(im.shape[:2]) / 16))

    def mean(z):
        return cv.blur(z, (2 * r + 1, 2 * r + 1))

    count = mean(lit)
    ref = mean(y * lit) / np.maximum(count, 1e-5)
    limit = np.clip((ref - local) / np.maximum(1, local * (gain.mean() - 1)), 0, 1)
    strength *= np.where((owner == 0) & (count > 0.03), limit, 1)
    return np.clip(im + strength[..., None] * roll * room, 0, 255).astype("uint8")


def probe(im, planes, bank, levels, heights, diameter, *, layer_grid=None):
    """Freeze camera geometry and occupancy before estimating illumination.

    Use only occupied cells. Approximate stacks by upright cylinders.
    Mark side walls as excluded, including those visible below a raised top.
    """
    best = bank[bank[..., 0].max(2).mean(1).argmax()]
    stacks = {}
    centers = {}
    for i, h in enumerate(levels):
        if heights[i].isdigit():
            c = m.project(np.linalg.inv(planes[h]), best[i, h - 1, 1:])[0]
            stacks[i + 1] = (c + m.unit(48) * diameter / 2, int(h))
            centers[i + 1] = c
    details = None
    if layer_grid is not None:
        stacks, details = fit_layers(im, planes, layer_grid, stacks)
    owner = camera(im.shape[:2], planes, stacks)
    fit, angle, length, step = direction(im, owner, planes[0], stacks)
    shadow = illumination(owner, planes, stacks, step)
    gain = estimate(im, owner, shadow)
    fixed = compensate(im, owner, shadow, gain)
    cells = {}
    for cell, (_, h) in stacks.items():
        # Measure the same annulus used by the first HSV vote.
        points = m.project(
            planes[h], centers[cell] + m.d[np.linalg.norm(m.d, axis=1) > 0.25]
        )
        x, y = np.rint(points).astype(int).T
        valid = (x >= 0) & (x < owner.shape[1]) & (y >= 0) & (y < owner.shape[0])
        x, y = x[valid], y[valid]
        visible = owner[y, x] == cell
        shaded = shadow[y, x].astype(bool) & visible
        cells[cell] = dict(
            samples=len(x),
            visible=int(visible.sum()),
            shadowed=int(shaded.sum()),
            changed=int((visible & np.any(im[y, x] != fixed[y, x], axis=1)).sum()),
        )
    report = dict(
        fit=float(fit),
        shadow_degrees=angle,
        pitches_per_layer=length,
        gain_bgr=gain.tolist(),
        cells=cells,
    )
    if details is not None:
        report["layers"] = details
    return report, owner, shadow, fixed


def direction_mask(owner, planes, bank, unit, min_rim=0.16):
    """Exclude plausible cylinders from light estimation only, without choosing a height."""
    mask = owner.copy()
    d = bank[..., 0].max(2).mean(1).argmax()
    scores = bank[..., 0].mean(0)
    for i, j in np.argwhere(scores >= min_rim):
        t = planes[j + 1]
        ring = m.project(np.linalg.inv(t), bank[d, i, j, 1:])[0] + unit
        hull = cv.convexHull(np.vstack((polygon(planes[0], ring), polygon(t, ring))))
        cv.fillConvexPoly(mask, hull, -1)
    return mask


def provisional_shadow(im, planes, bank, levels, grid):
    """Use existing rim votes before tie resolution, without a second detection."""
    d = bank[..., 0].max(2).mean(1).argmax()
    unit = m.unit(48) * (0.81 + 0.02 * d) / 2
    stacks = {}
    for i, h in enumerate(levels):
        if bank[:, i, h - 1, 0].mean() > 0.26:
            center = m.project(np.linalg.inv(planes[h]), bank[d, i, h - 1, 1:])[0]
            stacks[i + 1] = (center + unit, int(h))
    shape = im.shape[:2]
    if not stacks:
        return im, None, None
    owner = camera(shape, planes, stacks)
    light_mask = direction_mask(owner, planes, bank, unit)
    fit, _, _, step = direction(im, light_mask, planes[0], stacks)
    if fit <= 0:
        return im, None, None
    shadow = illumination(owner, planes, stacks, step)
    gain = estimate(im, owner, shadow)
    fixed = compensate(im, owner, shadow, gain)

    def candidate_patch(i, h, center, mask):
        # Keep surface ownership independent of the hypothesis being tested:
        # a false extra wall must not hide the board shadow underneath it.
        ring = center + unit
        xy = np.vstack([m.project(planes[j], ring) for j in (0, h)])
        pad = int(np.ptp(xy, axis=0).max()) + 16
        x, y = np.maximum(0, np.floor(xy.min(0)).astype(int) - pad)
        x1, y1 = np.minimum(shape[::-1], np.ceil(xy.max(0)).astype(int) + pad)
        if x1 <= x or y1 <= y:
            return fixed, mask, planes[: h + 1]
        region = np.s_[y:y1, x:x1]
        local = np.array([[1, 0, -x], [0, 1, -y], [0, 0, 1]]) @ np.asarray(planes)
        trial = dict(stacks)
        trial[i + 1] = (ring, h)
        shade = shadow[region].copy()
        board = owner[region] == 0
        shade[board] = cast(shade.shape, local[0], 0, trial, step)[board]
        patch = compensate(im[region], owner[region], shade, gain)
        return patch, mask[region], local[: h + 1]

    bounds = []
    for row in bank[d]:
        points = []
        for h, candidate in enumerate(row, 1):
            ring = m.project(np.linalg.inv(planes[h]), candidate[1:])[0] + unit
            points.extend([m.project(planes[j], ring) for j in (0, h)])
        xy = np.vstack(points)
        bounds.append([xy.min(0) - 2, xy.max(0) + 2])
    depth = m.project(planes[0], grid)[:, 1]
    return fixed, light_order(depth, grid @ step, np.asarray(bounds)), candidate_patch


def light_order(depth, shade_distance, boxes):
    """Preserve camera order for intersecting projected stack bounds."""
    pending = list(np.argsort(-depth, kind="stable"))
    priority = depth / max(np.ptp(depth), 1e-8) - shade_distance / max(
        np.ptp(shade_distance), 1e-8
    )
    lo, hi = boxes[:, 0], boxes[:, 1]
    overlap = ((lo[:, None] <= hi) & (hi[:, None] >= lo)).all(2)
    order = []
    while pending:
        ready = [i for j, i in enumerate(pending) if not overlap[i, pending[:j]].any()]
        i = max(ready, key=priority.__getitem__)
        pending.remove(i)
        order.append(i)
    return order
