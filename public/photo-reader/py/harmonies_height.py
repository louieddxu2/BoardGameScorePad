"""Colour-label-independent stack ranking for Harmonies and Crescendo."""

import cv2 as cv
import numpy as np
import harmonies_detector as m


def side_gradients(im):
    gray = cv.cvtColor(im, cv.COLOR_BGR2GRAY).astype("f")
    gray = cv.GaussianBlur(gray, (0, 0), 1.3)
    gx = cv.Sobel(gray, cv.CV_32F, 1, 0) / 8
    gy = cv.Sobel(gray, cv.CV_32F, 0, 1) / 8
    return gx, gy


def side_support(im, T, top, *, gradients=None):
    """Trace both silhouettes from the base to the last plane supplied."""
    gx, gy = side_gradients(im) if gradients is None else gradients
    ps = np.array([m.project(t, top + m.unit(180) * 0.425) for t in T])
    ax = ps[-1].mean(0) - ps[0].mean(0)
    if np.linalg.norm(ax) < 1:
        return None
    n = np.array([-ax[1], ax[0]]) / np.linalg.norm(ax)
    vals = []
    for side in [-1, 1]:
        left, right = [v[(v @ (side * n)).argmax()] for v in ps[[0, -1]]]
        line = left + (right - left) * np.linspace(0.08, 0.92, 60)[:, None]
        w = np.ptp(ps[-1], axis=0).max()
        samples = line[:, None] + np.linspace(-0.05, 0.05, 17)[None, :, None] * w * n
        a, b = [
            cv.remap(v, samples.astype("f"), None, cv.INTER_LINEAR) for v in [gx, gy]
        ]
        val = np.abs(a * n[0] + b * n[1])
        ev = np.minimum(1, val / 12) * val / (np.hypot(a, b) + 1)
        vals.append(np.max(ev.mean(0)))

    return float(np.mean(vals))


def side_scores(color, T, bank):
    """One support value per cell and level. Unobservable sides stay unknown."""
    gradients = side_gradients(color)
    center_bank = bank[len(bank) // 2]
    result = np.empty(center_bank.shape[:2], float)
    for h in range(1, len(T)):
        centers = m.project(np.linalg.inv(T[h]), center_bank[:, h - 1, 1:])
        for j, center in enumerate(centers):
            value = side_support(color, T[: h + 1], center, gradients=gradients)
            result[j, h - 1] = np.nan if value is None else value
    return result


def conflict_cost(centers, votes, radius, temperature):
    """Expected overlap with other cells, evaluated simultaneously.

    Each cell distributes one claim across its candidate tops. A smooth
    comparison shares the penalty at equal scores. No winner or sorting
    decision is used to compute another cell's cost.
    """
    if not np.isfinite(temperature) or temperature <= 0:
        raise ValueError("Expected a positive conflict temperature")
    if not np.isfinite(radius) or radius <= 0:
        raise ValueError("Expected a positive conflict radius")
    delta = centers[:, :, None, None] - centers[None, None]
    squared = (delta**2).sum(-1) / radius**2
    overlap = np.exp(-.5 * squared**2)
    idx = np.arange(len(votes))
    overlap[idx, :, idx, :] = 0
    # Share the same measured evidence. The second message lets a disputed
    # candidate reduce its claim on a third cell without rescanning the image.
    claims = votes
    for _ in range(2):
        mass = np.exp((claims - claims.max(axis=1, keepdims=True)) / temperature)
        mass /= mass.sum(axis=1, keepdims=True)
        gap = claims[None, None] - votes[:, :, None, None]
        stronger = .5 + .5 * np.tanh(gap / (2 * temperature))
        penalty = .2 * (overlap * stronger * mass).sum(axis=(2, 3))
        claims = votes - penalty
    return penalty


def rank_stacks(T, bank, scores, sides, *, conflict_radius=.24, conflict_temperature=None):
    """Tall hypotheses need a longer visible silhouette. Never use a colour cap."""
    if not np.isfinite(conflict_radius) or conflict_radius <= 0:
        raise ValueError("Expected a positive conflict radius in grid pitches")
    levels = np.arange(1, len(T))
    # Empirical scales calibrated on the development photos, in cell pitches
    # for separation and dimensionless gradient scores for side support.
    weak = np.exp(-np.square(sides / 0.2))
    votes = scores - 0.03 * levels**2 * np.nan_to_num(weak, nan=0.0)
    centers = m.project(
        np.linalg.inv(T[0]), np.median(bank[:, :, :, 1:], axis=0)
    ).reshape(*scores.shape, 2)
    if conflict_temperature is not None:
        return votes - conflict_cost(centers, votes, conflict_radius, conflict_temperature)
    adjusted = votes.copy()
    for j in np.argsort(-votes.max(axis=1)):
        h = adjusted[j].argmax()
        distance = np.linalg.norm(centers - centers[j, h], axis=2)
        distance[j] = np.inf
        # Nearby but distinct stacks may overlap in projection.
        adjusted -= (
            0.2 * np.exp(-0.5 * (distance / conflict_radius) ** 4) * (adjusted < adjusted[j, h])
        )
    return adjusted
