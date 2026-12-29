"""Research baseline for oblique Harmonies A photos. Run with PHOTO ... .

Refine centers with local color agreement first. Side variance affects only
height ranking. No game stacking rules. Lower-wall checks are opt-in.
"""

import argparse
import json
import cv2 as cv
import numpy as np
import harmonies_detector as m
import harmonies_height as hh
import harmonies_wall_probe as wp
from harmonies_forward_probe import prepare
from harmonies_occlusion_probe import choose_rims


def visible_support(w, points, mask):
    visible = (
        cv.remap(
            mask,
            points.astype("f"),
            None,
            cv.INTER_NEAREST,
            borderMode=cv.BORDER_CONSTANT,
            borderValue=1,
        )
        == 0
    )
    count = visible.sum(1)
    support = np.divide(
        (w * visible).sum(1), count, out=np.zeros(len(w)), where=count > 0
    )
    return support, count / w.shape[1]


def weighted_rims(bank, evidence, alpha):
    """Apply confidence to positive rim support only, after center selection."""
    if not np.isfinite(alpha) or alpha < 0:
        raise ValueError("Expected nonnegative finite visibility exponent")
    support, fraction = evidence
    return bank[..., 0] + support * (fraction**alpha - 1)


def occupancy_prior(image, H, grid):
    """Downweight foreground claims when pale floor fills the cell footprint."""
    points = m.project(H, grid[:, None] + m.d).reshape(len(grid), -1, 2).astype("f")
    pixels = cv.remap(image, points, None, cv.INTER_LINEAR)
    hsv = cv.cvtColor(pixels, cv.COLOR_BGR2HSV).astype(float)
    pale = np.clip((90 - hsv[..., 1]) / 20, 0, 1) * np.clip((hsv[..., 2] - 155) / 20, 0, 1)
    return np.clip((1 - pale.mean(1)) / .5, 0, 1)


def wall_alignment(color, mask, top, bottom, palette):
    """Score a batch of projected top discs using only visible wall samples."""
    front = wp.front_columns(top[0], bottom[0])
    if not front.any():
        return np.zeros(len(top))
    a, b = top[:, front], bottom[:, front]
    face = .78 * a + .22 * top.mean(1, keepdims=True)
    wall = (a + b) / 2
    # Probe normal to the bottom arc and across both short tangent edges.
    tangent = np.roll(bottom, -1, axis=1) - np.roll(bottom, 1, axis=1)
    normal = tangent[..., ::-1] * [1, -1]
    normal /= np.maximum(np.linalg.norm(normal, axis=2, keepdims=True), 1e-6)
    normal *= np.sign(((bottom - bottom.mean(1, keepdims=True)) * normal).sum())
    axis = (bottom[0] - top[0]).mean(0)[::-1] * [1, -1]
    lateral = normal[0] @ axis
    ends = [lateral.argmin(), lateral.argmax()]
    edge = np.concatenate([b, ((top + bottom) / 2)[:, ends]], axis=1)
    step = 1.5 * np.concatenate([normal[:, front], normal[:, ends]], axis=1)
    pts = np.concatenate([face, wall, edge - step, edge + step], axis=1).astype('f')
    valid = cv.remap(mask, pts, None, cv.INTER_NEAREST, borderValue=1) == 0
    rgb = cv.remap(color, pts, None, cv.INTER_LINEAR).astype('f')
    n = a.shape[1]
    f, s, inside, outside = np.split(rgb, [n, 2*n, 3*n+2], axis=1)
    vf, vs, vi, vo = np.split(valid, [n, 2*n, 3*n+2], axis=1)
    contrast = np.minimum(np.abs(inside - outside).mean(2) / 45, 1)
    ratio = np.log((s + 8) / (f + 8))
    mismatch = np.minimum(ratio.std(2) * 2 + np.maximum(ratio.mean(2), 0), 1)
    cost = mismatch * vf * vs
    if palette is not None:
        floor = np.asarray(palette, dtype='f')
        gain = np.clip(s.mean(2, keepdims=True) / max(1., floor.mean()), .6, 1.15)
        likeness = np.exp(-np.square((s - gain * floor) / 25).mean(2))
        cost += likeness * vs
    return .55 * (contrast * vi * vo).mean(1) - cost.mean(1)


def refine(color, T, grid, B, raw, D, J, match=0.1, *, rim_samples=None, sampling_grid=None,
           occupancy=None, wall_weight=0., floor_palette=None):
    """Rescore shortlisted centers before committing to a rim. Return unboosted geometric scores."""
    anchors = grid if sampling_grid is None else sampling_grid
    A = B.copy()
    if rim_samples is not None:
        masks = np.zeros((len(T) - 1, *color.shape[:2]), np.uint8)
        penalty = 0.035 * (D**2).sum(1) / 0.16**2
        evidence = np.zeros((2, *A.shape[:-1]))
        rings = [m.unit(96) * (0.81 + 0.02 * di) / 2 for di in range(len(A))]

    d = int(B[..., 0].max(2).mean(1).argmax())
    mask = np.zeros(color.shape[:2], np.uint8)
    circle = m.unit(48) * (0.81 + 0.02 * d) / 2
    gradients = hh.side_gradients(color)
    v = raw[d] - 0.035 * (D**2).sum(1) / 0.16**2
    for i in np.argsort(-m.project(T[0], grid)[:, 1], kind="stable"):
        if sampling_grid is not None:
            # The image lattice stays fixed. Measure displacement from the corrected cell.
            penalty = .035 * ((D + (anchors[i] - grid[i]))**2).sum(1) / .16**2
        side = []
        for j, t in enumerate(T[1:]):
            if rim_samples is not None:
                for di, ring in enumerate(rings):
                    w = rim_samples[(di * len(grid) + i) * (len(T) - 1) + j]
                    points = m.project(t, anchors[i] + D[:, None, :] + ring).reshape(
                        len(D), 96, 2
                    )
                    support, fraction = visible_support(w, points, masks[j])
                    candidate = support - penalty
                    ranking = candidate
                    if wall_weight:
                        ids = np.argsort(-candidate, kind="stable")[:64]
                        bottom = m.project(T[j], anchors[i] + D[ids, None] + ring[::3])
                        ranking = np.full_like(candidate, -np.inf)
                        ranking[ids] = candidate[ids] + wall_weight * wall_alignment(
                            color, mask, points[ids, ::3], bottom.reshape(len(ids), -1, 2),
                            floor_palette,
                        )
                    ix = ranking.argmax()
                    A[di, i, j] = [candidate[ix], *m.project(t, anchors[i] + D[ix])[0]]
                    evidence[:, di, i, j] = support[ix], fraction[ix]
                    if di == d:
                        v[i, j] = ranking
                        selected = support, fraction, candidate
            score = v[i, j]
            ids = np.argsort(-score, kind="stable")[:32]
            centers = anchors[i] + D[ids, None, :]
            front = wp.front_columns(
                m.project(t, anchors[i] + circle), m.project(T[j], anchors[i] + circle)
            )
            best = ids[0]
            if front.any():
                ring = circle[front]
                a = m.project(t, centers + ring).reshape(len(ids), -1, 2)
                b = m.project(T[j], centers + ring).reshape(a.shape)
                face = m.project(t, centers + 0.82 * ring).reshape(a.shape)
                pts = (
                    a[:, :, None]
                    + (b - a)[:, :, None]
                    * np.linspace(0.25, 0.75, 5)[None, None, :, None]
                )
                p = (
                    np.concatenate([face[:, :, None], pts], axis=2)
                    .astype("f")
                    .reshape(len(ids), -1, 2)
                )
                ok = (
                    (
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
                    .reshape(len(ids), -1, 6)
                    .all(2)
                )
                pix = cv.remap(color, p, None, cv.INTER_LINEAR)
                rgb = pix.reshape(len(ids), -1, 6, 3).astype(float)
                ratio = np.log((rgb[:, :, 3] + 8) / (rgb[:, :, 0] + 8))
                diff = np.maximum(ratio.std(2) - 0.25, 0) + np.maximum(
                    ratio.mean(2) - 0.15, 0
                )
                cost = match * (np.minimum(diff, 1) * ok).mean(1)
                best = ids[(score[ids] - cost).argmax()]
            if rim_samples is not None:
                evidence[:, d, i, j] = selected[0][best], selected[1][best]
            A[d, i, j] = [(selected[2] if rim_samples is not None else score)[best], *m.project(t, anchors[i] + D[best])[0]]
            c = m.project(np.linalg.inv(t), A[len(A) // 2, i, j, 1:])[0]
            value = hh.side_support(color, T[: j + 2], c, gradients=gradients)
            side.append(np.nan if value is None else value)
        rim = A[:, i, :, 0].mean(0)
        h = (
            rim
            + 0.1 * J[i]
            - 0.03
            * np.arange(1, len(T)) ** 2
            * np.nan_to_num(np.exp(-((np.array(side) / 0.2) ** 2)))
        ).argmax()
        if rim[h] * (1 if occupancy is None else occupancy[i]) > 0.26:
            c = m.project(np.linalg.inv(T[h + 1]), A[d, i, h, 1:])[0]
            hull = np.vstack([m.project(t, c + circle) for t in (T[0], T[h + 1])])
            cv.fillConvexPoly(mask, cv.convexHull(np.rint(hull).astype("i")), 1)
            if rim_samples is not None:
                # Only geometry above a candidate's own plane can hide its rim.
                for j in range(h):
                    boundary = np.vstack(
                        [m.project(t, c + circle) for t in (T[j + 1], T[h + 1])]
                    )
                    cv.fillConvexPoly(
                        masks[j], cv.convexHull(np.rint(boundary).astype("i")), 1
                    )
    if rim_samples is not None:
        return A, evidence
    return A


def select_diameter(bank, weight):
    """Regularize the board-wide choice, without changing local rim scores."""
    if not np.isfinite(weight) or weight < 0:
        raise ValueError("Invalid diameter prior")
    support = bank[..., 0].max(2).mean(1)
    # Diameters are sampled every .02 pitches, starting at .81.
    return int((support - weight * (np.arange(len(bank)) - 2)**2).argmax())


def grid_prior_delta(T, bank, anchors, measured, weight):
    """Change in quadratic placement score for fixed observed top centers.

    Average over the five diameter hypotheses. Both grids are in cell pitches.
    Weight is the fraction of the rim placement prior assigned to local edits.
    """
    if not 0 <= weight <= 1:
        raise ValueError("Grid prior weight must be in [0, 1]")
    centers = np.stack([
        m.project(np.linalg.inv(t), bank[:, :, j, 1:].reshape(-1, 2))
        .reshape(len(bank), len(anchors), 2).mean(0)
        for j, t in enumerate(T[1:])
    ], axis=1)
    # The variance over diameters cancels when subtracting squared distances.
    old = ((centers - anchors[:, None]) ** 2).sum(-1)
    new = ((centers - measured[:, None]) ** 2).sum(-1)
    return weight * .035 / .16**2 * (old - new)


def predict(
    width,
    color,
    T,
    grid,
    raw,
    D,
    J,
    *,
    seam_margin=None,
    min_iou=0.95,
    stack_mean=False,
    drift_weight=0.0,
    early_shadow=None,
    shadow_report=False,
    layer_offsets=False,
    rim_samples=None,
    visibility_alpha=None,
    sampling_grid=None,
    correction_grid=None,
    correction_weight=.25,
    variance_weight=.0003,
    diameter_prior=0.0,
    soft_floor=False,
    conflict_radius=.24,
    conflict_temperature=None,
    brightness_override=True,
    floor_palette=None,
    wall_weight=0.,
    correct_cast=True,
    adaptive_empty=True,
    early_floor=False,
    floor_weight=0.,
):
    if not np.isfinite(variance_weight) or variance_weight < 0:
        raise ValueError("Invalid vertical variance weight")
    if correction_grid is not None and sampling_grid is not None:
        raise ValueError("Apply local grid correction only once")
    if sampling_grid is not None:
        if visibility_alpha is None or rim_samples is None:
            raise ValueError("Anchored sampling needs visible rim samples")
        delta = sampling_grid - grid
        change = ((D[None] + delta[:, None])**2).sum(-1) - (D**2).sum(-1)
        adjusted = raw - .035 * change[None, :, None] / .16**2
        candidates = choose_rims(T, sampling_grid, adjusted, D)
    else:
        candidates = choose_rims(T, grid, raw, D)
    occupancy = occupancy_prior(color, T[0], grid) if early_floor else None
    if visibility_alpha is None:
        bank = refine(color, T, grid, candidates, raw, D, J, occupancy=occupancy)
        rim = bank[..., 0]
    else:
        if rim_samples is None:
            raise ValueError("Visible rim selection requires original rim samples")
        bank, evidence = refine(
            color, T, grid, candidates, raw, D, J, rim_samples=rim_samples, sampling_grid=sampling_grid, occupancy=occupancy,
            wall_weight=wall_weight, floor_palette=floor_palette,
        )
        rim = weighted_rims(bank, evidence, visibility_alpha)
    bank.setflags(write=False)
    diameter = select_diameter(bank, diameter_prior)
    sides = hh.side_scores(color, T, bank)
    samples = np.empty((*J.shape, 4))
    variance = np.empty_like(J, dtype=float)
    F = wp.inspect_walls(
        color,
        T,
        grid,
        bank,
        J,
        sides,
        diameter_index=diameter,
        occupancy=occupancy,
        photometry=samples,
        variance=variance,
    )
    scores = (
        rim.mean(0)
        + 0.1 * J
        + 0.1 * (F[..., 2] - F[..., 0] - F[..., 1])
        - wp.shading_penalty(samples)
    )
    if correction_grid is not None:
        # Keep image evidence on the pose grid. A local print correction informs
        # placement once, without also moving the image samples and wall searches.
        scores += grid_prior_delta(T, bank, grid, correction_grid, correction_weight)
    votes = hh.rank_stacks(T, bank, scores - variance_weight * variance, sides,
                           conflict_radius=conflict_radius, conflict_temperature=conflict_temperature)
    levels = votes.argmax(1) + 1
    if early_shadow is None:
        early_shadow = stack_mean
    lower_view = None
    calibration = dict(floor_palette=floor_palette, correct_cast=correct_cast,
                       adaptive_empty=adaptive_empty)
    if early_shadow or floor_weight:
        from harmonies_point_light import lower_view_factory

        lower_view = lower_view_factory(color, T, bank, levels, grid, width, diameter_index=diameter, soft_floor=soft_floor, **calibration)
    if (stack_mean or early_shadow or floor_weight) and seam_margin is None:
        seam_margin = 0.13
    if seam_margin is not None:
        floor_costs = np.zeros_like(votes)
        levels = wp.break_ties(
            color,
            T,
            grid,
            bank,
            J,
            sides,
            votes,
            seam_margin,
            diameter_index=diameter,
            single_seam=True,
            occupancy=occupancy,
            floor_weight=floor_weight,
            floor_costs=floor_costs,
            min_iou=min_iou,
            stack_mean=stack_mean,
            drift_weight=drift_weight,
            lower_view=lower_view,
        )
        votes = votes - floor_costs
    surface_args = dict(geometric_levels=levels, xy=grid, soft_floor=soft_floor,
                        brightness_override=brightness_override, diameter_index=diameter, **calibration)
    faces, heights, disc_size, _ = m.surfaces(color, T, bank, width, **surface_args)
    result = dict(faces=faces, heights=heights, votes=votes.tolist())
    if shadow_report or layer_offsets:
        from harmonies_shadow_probe import probe

        report, owner, _, fixed = probe(
            color,
            T,
            bank,
            levels,
            heights,
            disc_size,
            layer_grid=grid if layer_offsets else None,
        )
        report["faces_after"] = m.surfaces(
            fixed, T, bank, width, **surface_args
        )[0]
        # Factorial comparison: keep the same geometry for all four runs.
        for key, image in (("faces_visible", color), ("faces_visible_after", fixed)):
            report[key] = m.surfaces(
                image, T, bank, width, face_owner=owner, **surface_args
            )[0]
        result["shadow"] = report
    return result


def predict_floor_checked(path, refs):
    """Experimental photo-only pipeline for the oblique base-board benchmark."""
    samples = []
    args = prepare(path, refs, fine_grid=True, register=True, rim_samples=samples)
    return predict(*args, rim_samples=samples, **floor_checked_options())


def floor_checked_options():
    return dict(stack_mean=True, drift_weight=1.1, visibility_alpha=.25,
                variance_weight=.0009, diameter_prior=.003, soft_floor=True,
                conflict_radius=.25, conflict_temperature=.01, early_floor=True,
                floor_weight=1.5, brightness_override=False)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photos", nargs="+")
    parser.add_argument(
        "--seam-margin",
        type=float,
        help="Experimental taller same-top override, including the seam for a single lower disc. Try 0.13.",
    )
    parser.add_argument(
        "--min-iou",
        type=float,
        default=0.95,
        help="Minimum projected top overlap for --seam-margin (0 reproduces center-only comparison)",
    )
    parser.add_argument(
        "--drift-weight",
        type=float,
        default=0.0,
        help="Penalty for off-center loads during lower-wall verification",
    )
    parser.add_argument(
        "--early-shadow",
        action=argparse.BooleanOptionalAction,
        help="Use lower-height shadow restoration only to verify extra discs in taller candidates (default with --stack-mean)",
    )
    parser.add_argument(
        "--stack-mean",
        action="store_true",
        help="Use 4%% center agreement instead of IoU and mean squared stack displacement. Default seam margin 0.13.",
    )
    parser.add_argument(
        "--shadow-report",
        action="store_true",
        help="Compare horizontal surface relighting at fixed geometry without replacing the baseline prediction.",
    )
    parser.add_argument(
        "--layer-offsets",
        action="store_true",
        help="Run the shadow report with lower discs fitted independently at fixed heights.",
    )
    parser.add_argument(
        "--visibility-alpha",
        type=float,
        help="Use visible arcs for center selection, then weight rim support by visible fraction raised to this exponent when comparing heights.",
    )
    parser.add_argument("--floor-checked", action="store_true",
                        help="Use the complete experimental floor-aware preset")
    args = parser.parse_args()
    refs = m.references()
    for path in args.photos:
        if args.floor_checked:
            print(json.dumps({path: predict_floor_checked(path, refs)}))
            continue
        samples = [] if args.visibility_alpha is not None else None
        print(
            json.dumps(
                {
                    path: predict(
                        *prepare(path, refs, rim_samples=samples),
                        rim_samples=samples,
                        visibility_alpha=args.visibility_alpha,
                        seam_margin=args.seam_margin,
                        min_iou=args.min_iou,
                        stack_mean=args.stack_mean,
                        early_shadow=args.early_shadow,
                        drift_weight=args.drift_weight,
                        shadow_report=args.shadow_report,
                        layer_offsets=args.layer_offsets,
                    )
                }
            )
        )
