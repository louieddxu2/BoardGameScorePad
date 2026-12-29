"""Compare center penalties and foreground masks on oblique A/B photos.

Run python scripts/harmonies_occlusion_probe.py PHOTO ...
Only the rim evidence changes. Freeze first-pass masks to isolate effects.
"""

import argparse
import json
import cv2 as cv
import numpy as np
import harmonies_detector as m
import harmonies_grid_probe as g
import harmonies_height as hh


def collect_scores(gray, T, grid, bank, levels, occupied, top_only=False):
    """Freeze first-pass detections, then accumulate foreground silhouettes by image y."""
    order = np.argsort(-m.project(T[0], grid)[:, 1])
    diameter = int(bank[:, :, :, 0].max(2).mean(1).argmax())
    mask = np.zeros_like(gray, dtype=np.uint8)
    disks = m.unit(96) * (0.81 + 0.02 * diameter) / 2
    results = []
    for diam in [0.81, 0.83, 0.85, 0.87, 0.89]:
        mask.fill(0)
        block = [[] for j in grid]

        def collect(i, h, offsets, w, p):
            nonlocal D
            D = offsets
            hidden = cv.remap(mask, p.astype("f"), None, cv.INTER_NEAREST) > 0
            block[order[i]].append(
                np.stack([w.mean(1), (hidden * w).mean(1), hidden.mean(1)], 1)
            )
            j = order[i]
            if h == len(T) - 2 and occupied[j]:
                layer = levels[j]
                center = m.project(
                    np.linalg.inv(T[layer]), bank[diameter, j, layer - 1, 1:]
                )[0]
                hull = cv.convexHull(
                    np.vstack(
                        [
                            m.project(t, center + disks)
                            for t in ([T[layer]] if top_only else [T[0], T[layer]])
                        ]
                    ).astype("f")
                )
                cv.fillConvexPoly(mask, np.rint(hull).astype("i"), 255)

        D = None
        m.findstack(gray, T, diam, grid=grid[order], collect=collect)
        results.append(block)
    return np.array(results), D


def choose(T, grid, records, offsets, penalty=0.035, occlusion=0, min_fraction=0):
    top, blocked, coverage = records.transpose(4, 0, 1, 2, 3)
    den = np.maximum(1 - occlusion * coverage, min_fraction)
    support = np.divide(
        top - occlusion * blocked, den, out=np.zeros_like(top), where=den > 0
    )
    return choose_rims(T, grid, support, offsets, penalty)


def choose_rims(T, grid, support, offsets, penalty=0.035):
    scores = support - penalty * (offsets**2).sum(1) / 0.16**2
    best = scores.argmax(3)
    points = grid[None, :, None, :] + offsets[best]
    coords = np.stack(
        [
            m.project(t, points[:, :, h]).reshape(len(best), len(grid), 2)
            for h, t in enumerate(T[1:])
        ],
        axis=2,
    )
    return np.concatenate([scores.max(3)[..., None], coords], axis=3)


def fixed_rim(T, grid, records, offsets, strength, *, multiplier=1):
    """Both means include all 96 samples. Never re-average just the visible arc."""
    return choose(
        T,
        grid,
        records,
        offsets,
        penalty=0.035 * multiplier,
        occlusion=strength,
        min_fraction=1,
    )


def area_overlap(gray, T, grid, bank, levels, occupied, offsets):
    """Approximate the projected area owned by nearer stacks for each candidate."""
    d = int(bank[..., 0].max(2).mean(1).argmax())
    mask = np.zeros_like(gray, dtype=np.uint8)
    discs = m.unit(96) * (0.81 + 0.02 * d) / 2
    area = np.zeros((*bank.shape[:3], len(offsets)), dtype=np.float32)
    n = 384
    angle = np.arange(n) * np.pi * (3 - np.sqrt(5))
    samples = (
        np.column_stack([np.cos(angle), np.sin(angle)])
        * np.sqrt((np.arange(n) + 0.5) / n)[:, None]
    )
    for j in np.argsort(-m.project(T[0], grid)[:, 1]):
        centers = grid[j] + offsets
        for h, t in enumerate(T[1:]):
            # The projected area element is proportional to inverse depth cubed.
            for di, diam in enumerate([0.81, 0.83, 0.85, 0.87, 0.89]):
                delta = samples * (diam / 2)
                depth = (centers @ t[2, :2] + t[2, 2])[:, None] + (delta @ t[2, :2])[
                    None, :
                ]
                uv = (
                    (centers @ t[:2, :2].T + t[:2, 2])[:, None, :]
                    + (delta @ t[:2, :2].T)[None, :, :]
                ) / depth[..., None]
                hidden = cv.remap(mask, uv.astype("f"), None, cv.INTER_NEAREST)
                weight = 1 / np.abs(depth) ** 3
                area[di, j, h] = (hidden * weight).sum(1) / weight.sum(1)
        if occupied[j]:
            layer = levels[j]
            center = m.project(np.linalg.inv(T[layer]), bank[d, j, layer - 1, 1:])[0]
            hull = cv.convexHull(
                np.vstack(
                    [m.project(t, center + discs) for t in [T[0], T[layer]]]
                ).astype("f")
            )
            cv.fillConvexPoly(mask, np.rint(hull).astype("i"), 1)
    return area


def area_weighted(records, area, strength):
    """Attenuate rim support before searching offsets, leaving the offset penalty unchanged."""
    adjusted = records.copy()
    adjusted[..., :2] *= (1 - strength * area)[..., None]
    return adjusted


def rank(color, T, bank, J):
    return (
        hh.rank_stacks(
            T, bank, bank[:, :, :, 0].mean(0) + 0.1 * J, hh.side_scores(color, T, bank)
        ).argmax(1)
        + 1
    )


def probe(path, refs):
    raw = m.read(path)
    gray = m.resized(raw)
    color = m.resized(m.read(path, 1))
    candidates = sorted(
        m.pose_candidates(gray, refs, include_points=True), key=lambda x: -x[0]
    )
    if not candidates:
        raise ValueError("No board pose")
    H = g.choose_pose(gray, candidates, True, outer=True)[0]
    grid = m.xy
    T = m.transforms(m.refine_grid(gray, color, H, grid), gray)
    T = np.concatenate([T, [2 * T[-1] - T[-2]]])
    bank = np.array([m.findstack(gray, T, d) for d in [0.81, 0.83, 0.85, 0.87, 0.89]])
    J = np.array(
        [[g.local_score(color, T, i, h) for h in range(1, 5)] for i in range(len(grid))]
    )

    def decode(b):
        f, h, *_ = m.surfaces(
            color, T, b, raw.shape[1], geometric_levels=rank(color, T, b, J)
        )
        return dict(faces=f, heights=h)

    base = decode(bank)
    occupied = np.array([x.isdigit() for x in base["heights"]])
    levels = np.array([int(x) if x.isdigit() else 1 for x in base["heights"]])
    results = {"baseline": base}
    for top_only in (False, True):
        records, D = collect_scores(gray, T, grid, bank, levels, occupied, top_only)
        np.testing.assert_allclose(choose(T, grid, records, D), bank, atol=1e-6)
        if top_only:
            # Exclude hidden samples, but prevent a tiny visible arc from scoring as a full ellipse.
            results["top-mask1-half-circle-denominator"] = decode(
                choose(T, grid, records, D, occlusion=1, min_fraction=0.5)
            )
        modes = [(1, 1), (2, 1), (3, 1)]
        if not top_only:
            area = area_overlap(gray, T, grid, bank, levels, occupied, D)
            for strength, rim in [
                (0.25, 0),
                (0.5, 0),
                (1, 0),
                (0.5, 0.5),
                (0.5, 1),
                (1, 1),
            ]:
                adjusted = area_weighted(records, area, strength)
                results[f"stack-area{strength}-mask{rim}"] = decode(
                    choose(T, grid, adjusted, D, occlusion=rim)
                )
            for power in (2, 3, 4, 6, 8):
                adjusted = area_weighted(records, area**power, 1)
                results[f"stack-area-power{power}-mask1"] = decode(
                    choose(T, grid, adjusted, D, occlusion=1)
                )
                if power == 4:
                    results["stack-area-power4-mask0"] = decode(
                        choose(T, grid, adjusted, D)
                    )
            for strength in (0.25, 0.5, 0.75, 1):
                results[f"stack-fixed96-mask{strength}"] = decode(
                    fixed_rim(T, grid, records, D, strength)
                )
            for multiplier in (1.25, 1.5, 2, 3, 4):
                for strength in (0.5, 1):
                    results[f"stack-fixed96-mask{strength}-penalty{multiplier}"] = (
                        decode(
                            fixed_rim(
                                T, grid, records, D, strength, multiplier=multiplier
                            )
                        )
                    )
            results["stack-fixed96-area6-mask1"] = decode(
                fixed_rim(T, grid, area_weighted(records, area**6, 1), D, 1)
            )
            modes.extend([(2, 0), (3, 0), (4, 0), (1, 0.8)])
        for mult, occ in modes:
            name = "top" if top_only else "stack"
            results[f"{name}-mask{occ}-penalty{mult}"] = decode(
                choose(T, grid, records, D, 0.035 * mult, occ)
            )
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photos", nargs="+")
    refs = m.references()
    for path in parser.parse_args().photos:
        print(json.dumps({path: probe(path, refs)}))
