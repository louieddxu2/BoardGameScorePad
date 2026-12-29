"""Single forward height search for oblique A/B photos. Use --no-shift as a control."""

import argparse
import json
import numpy as np
import harmonies_detector as m
import harmonies_height as hh
import harmonies_grid_probe as g


def forward(color, T, grid, raw, D, joint, prior=4):
    """One center search per cell. Only earlier cells contribute to the prior."""
    if prior is not None and not (np.isfinite(prior) and prior > 0):
        raise ValueError("prior must be positive")
    levels = len(T) - 1
    bank = np.empty((*raw.shape[:3], 3))
    sides = np.empty((len(grid), levels))
    gradients = hh.side_gradients(color)
    history = []
    claimed = []
    predicted = np.zeros(len(grid), int)
    shifts = np.zeros((len(grid), levels, 2))
    for i in np.argsort(-m.project(T[0], grid)[:, 1], kind="stable"):
        if prior is not None:
            shifts[i] = local_shift(grid, i, levels, history, prior)
        penalty = (
            0.035 * np.square(D[None, :, :] - shifts[i, :, None, :]).sum(2) / 0.16**2
        )
        v = raw[:, i] - penalty
        offsets = D[v.argmax(2)]
        bank[:, i, :, 0] = v.max(2)
        for h in range(levels):
            centers = grid[i] + offsets[:, h]
            bank[:, i, h, 1:] = m.project(T[h + 1], centers)
            side = hh.side_support(
                color, T[: h + 2], centers[len(raw) // 2], gradients=gradients
            )
            sides[i, h] = np.nan if side is None else side
        rim = bank[:, i, :, 0].mean(0)
        scores = (
            rim
            + 0.1 * joint[i]
            - 0.03
            * np.arange(1, levels + 1) ** 2
            * np.nan_to_num(np.exp(-((sides[i] / 0.2) ** 2)))
        )
        centers0 = m.project(np.linalg.inv(T[0]), np.median(bank[:, i, :, 1:], axis=0))
        for pos, score in claimed:
            distance = np.linalg.norm(centers0 - pos, axis=1)
            scores -= 0.2 * np.exp(-0.5 * (distance / 0.24) ** 4) * (scores < score)
        h = scores.argmax()
        claimed.append((centers0[h], scores[h]))
        predicted[i] = h + 1
        confidence = np.clip(rim[h] / 0.4, 0, 1) ** 2 * np.clip(
            (scores[h] - np.partition(scores, -2)[-2]) / 0.1, 0, 1
        )
        history.append((i, h, np.median(offsets[:, h], axis=0), confidence))
    return bank, sides, predicted, shifts


def local_shift(grid, i, levels, history, prior):
    weight = np.zeros(levels)
    total = np.zeros((levels, 2))
    for j, h, offset, confidence in history:
        distance = np.linalg.norm(grid[i] - grid[j])
        if distance > 2.001:
            continue
        # First layer informs every hypothesis. Higher tops inform only their own plane.
        target = slice(None) if h == 0 else h
        w = confidence / distance**2
        weight[target] += w
        total[target] += w * offset
    return total / (prior + weight[:, None])


def global_levels(T, bank, sides, joint):
    """Resolve conflicts from original votes, without applying front penalties twice."""
    scores = bank[..., 0].mean(0) + 0.1 * joint
    return hh.rank_stacks(T, bank, scores, sides).argmax(1) + 1


def prepare(path, refs, *, rim_samples=None, visible_hexes=False, joint_grid=False, fine_grid=False, register=False):
    width, gray, color, T, grid = prepare_pose(path, refs, visible_hexes=visible_hexes,
                                               joint_grid=joint_grid, fine_grid=fine_grid)
    if register:
        from harmonies_geometry import register_translation
        T = register_translation(color, T, grid)
    return prepare_at_pose(width, gray, color, T, grid, rim_samples=rim_samples)


def prepare_pose(path, refs, *, visible_hexes=False, joint_grid=False, fine_grid=False):
    gray0 = m.read(path)
    gray = m.resized(gray0)
    color = m.resized(m.read(path, 1))
    grid = m.xy
    candidates = sorted(
        m.pose_candidates(gray, refs, include_points=True), key=lambda x: -x[0]
    )
    if not candidates:
        raise ValueError("No board pose")
    H = g.choose_pose(gray, candidates, True, outer=True)[0]
    H = m.refine_grid(gray, color, H, grid)
    if (joint_grid or fine_grid) and visible_hexes:
        raise ValueError("Choose one grid refinement method")
    if joint_grid or fine_grid:
        from harmonies_geometry import refine_joint_grid

        H = refine_joint_grid(color, H, grid, fine=fine_grid)
    if visible_hexes:
        from harmonies_geometry import refine_visible_hexes

        H = refine_visible_hexes(color, H, grid)
    T = m.transforms(H, gray)
    T = np.concatenate([T, [2 * T[-1] - T[-2]]])
    return gray0.shape[1], gray, color, T, grid


def prepare_at_pose(width, gray, color, T, grid, *, rim_samples=None, sampling_grid=None):
    """Sample candidate rims independently of any local grid-center corrections."""
    anchors = grid if sampling_grid is None else sampling_grid
    # Independent image samples only. No offsets or heights selected here.
    raw = []
    D = None

    def collect(i, h, offsets, w, p):
        nonlocal D
        D = offsets
        raw.append(w.mean(1))
        if rim_samples is not None:
            rim_samples.append(w)

    for d in [0.81, 0.83, 0.85, 0.87, 0.89]:
        m.findstack(gray, T, d, grid=anchors, collect=collect)
    raw = np.array(raw).reshape(5, len(grid), len(T) - 1, -1)
    joint = np.array(
        [[g.local_score(color, T, i, h, grid=grid) for h in range(1, 5)] for i in range(len(grid))]
    )
    return width, color, T, grid, raw, D, joint


def probe(path, refs, prior, *, global_conflicts=False):
    width, color, T, grid, raw, D, joint = prepare(path, refs)
    bank, sides, levels, shifts = forward(color, T, grid, raw, D, joint, prior)
    if global_conflicts:
        levels = global_levels(T, bank, sides, joint)
    f, h, *_ = m.surfaces(color, T, bank, width, geometric_levels=levels)
    return dict(faces=f, heights=h, shifts=shifts.tolist())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photos", nargs="+")
    parser.add_argument(
        "--prior", type=float, default=4, help="Larger values damp neighbour shifts"
    )
    parser.add_argument("--no-shift", action="store_true")
    parser.add_argument(
        "--global-conflicts",
        action="store_true",
        help="Resolve final heights by score after the forward search",
    )
    args = parser.parse_args()
    refs = m.references()
    for path in args.photos:
        print(
            json.dumps(
                {
                    path: probe(
                        path,
                        refs,
                        None if args.no_shift else args.prior,
                        global_conflicts=args.global_conflicts,
                    )
                }
            )
        )
