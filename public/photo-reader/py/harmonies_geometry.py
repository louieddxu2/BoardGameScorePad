"""Shared projection, hex boundary measurements and camera refinement."""

import numpy as np
import cv2 as cv


def project(H, x):
    p = np.asarray(x).reshape(-1, 2)
    a = np.c_[p, np.ones(len(p))] @ H.T
    return a[:, :2] / a[:, 2:]


def camera_basis(H, im):
    y, x = np.array(im.shape) / 2
    K = np.array([[1.0, 0, x], [0, 1, y], [0, 0, 1]])
    a, b = (np.linalg.inv(K) @ H).T[:2]
    constraints = np.array([2 * a[2] * b[2], a[2] ** 2 - b[2] ** 2])
    q = np.array([2 * a[:2] @ b[:2], a[:2] @ a[:2] - b[:2] @ b[:2]])
    denominator = constraints @ constraints
    f2 = -q @ constraints / denominator if denominator > 1e-18 else 0
    f = np.sqrt(f2) if f2 > 0 else 1600
    K[0, 0] = K[1, 1] = f
    A, B = (np.linalg.inv(K) @ H).T[:2]
    N = np.cross(A, B)
    return K, A, B, N, bool(f2 > 0)


def transforms(H, im):
    K, A, B, N, _ = camera_basis(H, im)
    v = -0.34 * K @ N / np.linalg.norm(N) * (np.linalg.norm(A) + np.linalg.norm(B)) / 2
    T = np.tile(H, (4, 1, 1))
    T[:, :, 2] += np.arange(4)[:, None] * v
    return T


def unit(n):
    v = np.arange(n) * 2 * np.pi / n
    return np.stack([np.cos(v), np.sin(v)], 1)


def proj(M, Q):
    t = M @ np.vstack((Q.T, np.ones(len(Q))))
    return (t[:, :2] / t[:, 2:]).transpose(0, 2, 1)


# Symmetric half-seam measurements from fr1_1 (harmonies_print_probe.blank).
# Radius along the side normal every 0.01 pitch from the side midpoint.
PRINT_RADII = np.array(
    [
        0.486,
        0.48625,
        0.486,
        0.486,
        0.48575,
        0.486,
        0.48575,
        0.485375,
        0.48525,
        0.485,
        0.484875,
        0.4845,
        0.48425,
        0.483875,
        0.48325,
        0.483,
        0.482125,
        0.48125,
        0.480875,
        0.479875,
        0.479125,
        0.478,
        0.4765,
        0.474125,
        0.471875,
        0.468875,
        0.465125,
    ]
)
PRINT_RADII.setflags(write=False)


def print_contour(centers, normals, t):
    """Sample the printed boundary in board units before camera projection."""
    radius = np.interp(np.abs(t), np.arange(len(PRINT_RADII)) * 0.01, PRINT_RADII)
    tangent = normals[:, ::-1] * [1, -1]
    return (
        centers[:, None]
        + normals[:, None] * radius[None, :, None]
        + tangent[:, None] * t[None, :, None]
    )


def print_edges(color, H, grid, *, mode="all", curved=True):
    # Sample only outward-facing sides. Interior dark seams and tokens are ambiguous.
    normals = unit(6)[:, ::-1]
    j, k = np.where(
        np.linalg.norm(
            grid[:, None, None] + normals[None, :, None] - grid[None, None], axis=-1
        ).min(2)
        > 0.1
    )
    n = normals[k]
    if mode not in ("vertical", "all", "front", "flanks"):
        raise ValueError("Unknown edge selection")
    # Grid y increases toward the player. Use the nearest cell in each column.
    same_column = np.isclose(grid[j, None, 0], grid[None, :, 0])
    nearest = grid[j, 1] == np.where(same_column, grid[None, :, 1], -np.inf).max(1)
    front = nearest & (n[:, 1] > 0)
    flank = (np.isclose(grid[j, 0], grid[:, 0].min()) & (n[:, 0] < -0.8)) | (
        np.isclose(grid[j, 0], grid[:, 0].max()) & (n[:, 0] > 0.8)
    )
    keep = (
        np.ones(len(j), bool)
        if mode in ("all", "vertical")
        else (front | ((mode == "flanks") & flank))
    )
    j, n, front = j[keep], n[keep], front[keep]
    if curved:
        points = print_contour(grid[j], n, np.linspace(-0.25, 0.25, 33))
        mid = points[:, points.shape[1] // 2]
    else:
        mid = grid[j] + 0.475 * n
        points = mid[:, None] + np.linspace(-0.19, 0.19, 25)[None, :, None] * n[
            :, None, ::-1
        ] * [1, -1]
    samples = points.shape[1]
    dist = np.arange(-24, 25) * 0.01
    q = points[:, None] + dist[None, :, None, None] * n[:, None, None]
    uv = project(H, q.reshape(-1, 2)).reshape(-1, samples, 2)
    a = (
        cv.remap(
            color, uv.astype("f"), None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE
        )
        .reshape(len(j), len(dist), samples, 3)
        .astype(float)
    )
    inner = a[:, :-4]
    contrast = inner.mean(3) - a[:, 4:].mean(3)
    # Blend colour and brightness on every side; shadowed edges still vote.
    white = (
        1
        / (1 + np.exp((110 - inner.min(3)) / 16))
        / (1 + np.exp((np.ptp(inner, axis=3) - 38) / 10))
    )
    diff = inner - a[:, 4:]
    amp = np.linalg.norm(diff, axis=3)
    coherence = np.linalg.norm((diff / (amp[..., None] + 35)).mean(2), axis=2)
    bright = (white * np.tanh(np.maximum(contrast, 0) / 60)).mean(2)
    offsets = dist[2:-2]
    response = (0.65 * coherence + bright) * np.exp(-0.5 * (offsets / 0.18) ** 2)
    # A smooth peak estimate keeps sub-sample displacements. Disagreeing
    # peaks and flat profiles carry less weight, without discarding an edge.
    mass = response**8
    total = mass.sum(1)
    d = (mass @ offsets) / (total + 1e-24)
    spread = (mass * (offsets - d[:, None]) ** 2).sum(1) / (total + 1e-24)
    w = np.tanh(response.max(1)) ** 2 / (1 + spread / 0.055**2)
    if mode == "flanks":
        w[~front] *= 0.5
    return j, mid, n, d, w


def edge_residuals(Hs, obs):
    """Signed displacement per observed edge, in pitches. Positive is outward."""
    mid, n, uv, _ = obs
    q = proj(np.linalg.inv(Hs), uv)
    return ((q - mid) * n).sum(2)


def edge_fit(Hs, obs):
    w = obs[-1]
    err = edge_residuals(Hs, obs)
    return (w / (1 + (err / 0.055) ** 2)).sum(1) / (2 + w.sum())


def observe(color, H, grid, *, mode="all", curved=True):
    _, mid, n, d, w = print_edges(color, H, grid, mode=mode, curved=curved)
    return mid, n, project(H, mid + n * d[:, None]), w


def pose_weights(im, grid, H, obs, outline=None):
    """Always refine. Average local pose parameters, never projected pixels."""
    center = len(H) // 2
    motion = proj(np.linalg.inv(H[center]) @ H, grid) - grid
    prior = 2.5 * np.mean(np.linalg.norm(motion, axis=2), axis=1)
    votes = edge_fit(H, obs) - prior
    # Keep the input pose in the local set of printed-edge candidates.
    order = np.argsort(-votes)
    idx = np.r_[center, order[order != center][:30]]
    score = votes[idx]
    if outline is not None:
        score += outline(idx)
    weights = np.exp((score - score.max()) / 0.012)
    weights /= weights.sum()
    # Weak support continuously shrinks the update toward the input.
    support = obs[-1].sum()
    weights *= support / (support + 0.25)
    weights[0] += 0.25 / (support + 0.25)
    return idx, weights


def vertical_weights(H, grid, uv):
    """Use the entire projected grid for the range even when some sides are hidden."""
    vertices = grid[:, None] + unit(6) / np.sqrt(3)
    y = project(H, vertices)[:, 1]
    span = np.ptp(y)
    if span < 1e-8:
        return np.ones(len(uv))
    depth = (uv[:, 1] - y.min()) / span
    return np.interp(depth, [0, 0.25, 0.5, 0.75, 1], [0.1, 0.25, 0.5, 0.75, 1])


def score_edges(H, grid, obs, mode):
    # Preserve raw local evidence separately from its influence on global pose.
    if mode != "vertical":
        return obs
    mid, n, uv, w = obs
    return mid, n, uv, w * vertical_weights(H, grid, uv)


def refine_grid(im, color, H, grid, *, mode="vertical", curved=True):
    """For artwork-based poses, preserve the anchored far row and vary depth."""
    obs = observe(color, H, grid, mode=mode, curved=curved)
    obs = score_edges(H, grid, obs, mode)
    delta = (
        np.array(
            np.meshgrid(
                np.arange(-3, 4) * 0.004,
                np.arange(-4, 5) * 0.006,
                np.arange(-4, 5) * 0.002,
            )
        )
        .reshape(3, -1)
        .T
    )
    warp = np.tile(np.eye(3), (len(delta), 1, 1))
    warp[:, :, 1] += delta
    poses = H @ warp
    idx, weights = pose_weights(im, grid, poses, obs)
    best = np.eye(3)
    best[:, 1] += weights @ delta[idx]
    return H @ best


def refine_visible_hexes(color, H, grid):
    """Experimental all-side fit for pale hexes. H maps pitches to pixels."""
    base = grid.mean(0)

    def jacobian(points):
        # First-order motion under a homography centered on the board.
        x, y = (points - base).T
        z = np.zeros_like(x)
        return np.stack([
            np.c_[z + 1, z, x, y, z, z, -x*x, -x*y],
            np.c_[z, z + 1, z, z, x, y, -x*y, -y*y],
        ], axis=1)

    def pale(a):
        brightness = 1 / (1 + np.exp((105 - a.min(-1)) / 16))
        return brightness / (1 + np.exp((np.ptp(a, axis=-1) - 52) / 10))

    normals = np.tile(unit(6)[:, ::-1], (len(grid), 1))
    centers = np.repeat(grid, 6, axis=0)
    edge = print_contour(centers, normals, np.linspace(-.23, .23, 19))
    offsets = np.linspace(-.32, .32, 65)
    samples = edge[:, None] + offsets[None, :, None, None] * normals[:, None, None]
    J = (jacobian(edge[:, 9]) * normals[:, :, None]).sum(1)
    R = jacobian(grid).reshape(-1, 8)
    prior = .002 * R.T @ R
    M = np.eye(3)
    C = np.eye(3)
    C[:2, 2] = base
    inv = np.linalg.inv(C)

    def sample(points):
        uv = project(H @ M, points).astype("f").reshape(-1, 19, 2)
        pixels = cv.remap(color, uv, None, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
        return pixels.astype(float).reshape(*points.shape[:-1], 3)

    for radius in [.24, .18, .13, .09, .065, .05, .04, .035]:
        # Give exposed cell interiors more influence than likely token edges.
        visible = pale(sample(grid[:, None] + .31 * unit(19))).mean(1)
        pixels = sample(samples)
        inside = pixels[:, :-4]
        drop = (inside - pixels[:, 4:]).mean(-1)
        signal = (pale(inside) * np.tanh(np.maximum(drop, 0) / 40)).mean(-1)
        t = offsets[2:-2]
        signal *= np.exp(-.5 * (t / radius)**2)
        weights = signal**6
        delta = weights @ t / (weights.sum(1) + 1e-12)
        w = np.repeat(visible, 6)**2 * signal.max(1)**2
        # Regularize cumulative displacement, including poorly observed corners.
        current = (inv @ M @ C - np.eye(3)).flat[[2, 5, 0, 1, 3, 4, 6, 7]]
        a, b, c, d, e, f, g, h = np.linalg.solve(
            J.T @ (w[:, None] * J) + prior,
            J.T @ (w * delta) - prior @ current,
        )
        step = np.array([[1 + c, d, a], [e, 1 + f, b], [g, h, 1]])
        M = M @ C @ step @ inv
        M /= M[2, 2]
    P = H @ M
    return P / P[2, 2]


def edge_visibility(H, grid, edges, normals):
    """Estimate visibility before heights are known, with camera toward image +y."""
    points = edges.reshape(-1, 2)
    uv = project(H, points)
    ray = project(np.linalg.inv(H), uv + [0, 1]) - points
    ray /= np.maximum(np.linalg.norm(ray, axis=1, keepdims=True), 1e-9)
    facing = (ray * np.repeat(normals, edges.shape[1], axis=0)).sum(1)
    # A potential foreground stack blocks more of the view when its footprint
    # intersects the ray near the sample. Self-occlusion is handled by facing.
    delta = grid[None] - points[:, None]
    along = (delta * ray[:, None]).sum(2)
    lateral = np.abs(delta[:, :, 0] * ray[:, None, 1] - delta[:, :, 1] * ray[:, None, 0])
    risk = np.clip((.5 - lateral) / .15, 0, 1) * np.clip(1 - along / 1.5, 0, 1)
    risk[along <= 0] = 0
    owner = np.repeat(np.arange(len(grid)), len(points) // len(grid))
    risk[np.arange(len(points)), owner] = 0
    return ((1 + facing.clip(-1, 1)) / 2 * (1 - risk.max(1))).reshape(edges.shape[:2])


def grid_edge_pairs(grid, normals):
    """Return exposed edge indices and one pair per shared edge (cell-major)."""
    owner = np.repeat(np.arange(len(grid)), 6)
    target = grid[owner] + normals
    distances = np.linalg.norm(target[:, None] - grid[None], axis=2)
    neighbor = distances.argmin(axis=1)
    shared = distances.min(axis=1) < 1e-6
    first = np.flatnonzero(shared & (owner < neighbor))
    second = 6 * neighbor[first] + (first % 6 + 3) % 6
    return np.flatnonzero(~shared), first, second


def seam_contrast(left, middle, right):
    """Both printed interiors should be brighter than the shared seam."""
    return np.maximum(np.minimum(left, right) - middle, 0)


def register_translation(color, planes, grid):
    """Fit a single image translation to printed edges, keeping perspective fixed."""
    H = planes[0]
    center = project(H, grid.mean(0))[0]
    target = refine_joint_grid(color, H, grid, translation_only=True)
    if target is None:
        return planes.copy()
    shift = np.eye(3)
    shift[:2, 2] = target - center
    # Remove roundoff from composing translations before discrete pixel sampling.
    return (shift @ planes).round(9)


def refine_joint_grid(color, H, grid, *, fine=False, translation_only=False):
    """Score complete projected grids, with continuous camera-front weighting."""
    centers = np.repeat(grid, 6, axis=0)
    normals = np.tile(unit(6)[:, ::-1], (len(grid), 1))
    edges = print_contour(centers, normals, np.linspace(-.22, .22, 11))
    visibility = edge_visibility(H, grid, edges, normals)

    def pale(p):
        light = 1 / (1 + np.exp((105 - p.min(-1)) / 16))
        return light / (1 + np.exp((np.ptp(p, axis=-1) - 52) / 10))

    def sample(uv):
        return cv.remap(color, uv.astype("f"), None, cv.INTER_LINEAR,
                        borderMode=cv.BORDER_REPLICATE).astype("f")

    x0, y0 = grid.min(0)
    x1, y1 = grid.max(0)
    corners = np.float32([[x0, y0], [x1, y0], [x1, y1], [x0, y1]])
    # Propose both coherent motions and individual corner displacements.
    modes = np.vstack([np.eye(8), np.tile(np.eye(2), (1, 4)),
                       np.kron([[1, -1, -1, 1], [1, 1, -1, -1]], np.eye(2))])
    steps = np.vstack([np.zeros(8), modes, -modes]).reshape(-1, 4, 2)
    outer, first, second = grid_edge_pairs(grid, normals)
    # Opposite sides traverse the same seam in reverse order.
    middle = (edges[first] + edges[second, ::-1]) / 2
    shared_visibility = np.minimum(visibility[first], visibility[second, ::-1])
    cuts = np.cumsum([len(outer), len(outer), len(first), len(first)])

    def score(poses, width=.02, *, directional=False):
        inside = edges - width * normals[:, None]
        outside = edges + width * normals[:, None]
        if directional:
            # Alternative proposals only. Never compare these scores to seam scores.
            points = np.concatenate([inside, outside])
        else:
            points = np.concatenate([
                inside[outer], outside[outer], inside[first], middle, inside[second, ::-1]
            ])
        uv = proj(poses, points.reshape(-1, 2))
        pixels = sample(uv).reshape(len(poses), len(points), edges.shape[1], 3)
        if directional:
            inner, background = np.split(pixels, 2, axis=1)
            drop = np.maximum((inner - background).mean(-1), 0)
            return (pale(inner) * drop * visibility).sum(axis=(1, 2))
        inner, background, left, seam, right = np.split(pixels, cuts, axis=1)
        drop = np.maximum((inner - background).mean(-1), 0)
        exterior = pale(inner) * drop
        shared = seam_contrast(left.mean(-1), seam.mean(-1), right.mean(-1))
        shared *= np.minimum(pale(left), pale(right))
        result = (exterior * visibility[outer]).sum(axis=(1, 2))
        return result + (shared * shared_visibility).sum(axis=(1, 2))

    if translation_only:
        # Search absolute image coordinates so a slight error in the initial
        # projection does not change the phase of the candidate lattice.
        center = project(H, grid.mean(0))[0]
        centered = H.copy().astype(float)
        centered[:2] -= center[:, None] * H[2]
        origin = np.rint(center)
        for step, radius in ((1., 4), (.25, 4), (.0625, 3)):
            axis = np.arange(-radius, radius + 1) * step
            offsets = np.stack(np.meshgrid(axis, axis, indexing="ij"), -1).reshape(-1, 2)
            positions = origin + offsets
            trials = np.repeat(np.eye(3)[None], len(positions), axis=0)
            trials[:, :2, 2] = positions
            support = score(trials @ centered, .01)
            if np.ptp(support) < 1e-6:
                return None
            origin = positions[support.argmax()]
        return origin

    def search(widths, *, directional=False, stepsizes=(.12, .06, .03, .015, .0075)):
        offset = np.zeros((4, 2))
        for step, width in zip(stepsizes, widths):
            for _ in range(6):
                trials = offset + step * steps
                warps = np.array([
                    cv.getPerspectiveTransform(corners, np.float32(corners + d))
                    for d in trials
                ])
                poses = H @ warps
                best = score(poses, width, directional=directional).argmax()
                offset = trials[best]
                if best == 0:
                    break
        return poses[best] / poses[best, 2, 2]

    # Evaluate complete alternatives against the same narrow printed seams.
    # Keeping the initial pose first preserves it on a tie (e.g. no visible lines).
    candidates = np.stack([
        H, search([.02] * 5), search([.02] * 4, directional=True),
        search([.065, .04, .026, .02]),
    ])
    selected = candidates[score(candidates).argmax()]
    if not fine:
        return selected

    # Restrict narrow contrast sampling to the final local search. Recompute
    # visibility once for the selected grid and keep it fixed across trials.
    H = selected
    visibility = edge_visibility(H, grid, edges, normals)
    shared_visibility = np.minimum(visibility[first], visibility[second, ::-1])
    return search([.01, .01], stepsizes=(.00375, .001875))
