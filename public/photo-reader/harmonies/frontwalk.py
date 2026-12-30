"""Heights strictly from front to back: the nearest cell first; what is settled hides what lies behind it, what lies behind is never asked.

For every height of a cell all places are weighed, the best are traced along the photo's edges, and the traced outline is judged:
does it lie on an edge all round, is it as large and as round as this photo's discs, is one flat face inside it."""
import numpy as np
import cv2 as cv
import batch
import near
import ownshade
import shadowend
import shadowlen
import sideway
import prints
import sidenames
import suspect
import under
import veil
import wholeboard as W
from stand import Stand
from lit import Lit

SET = dict(drift=1., span=1.6, fit=.4, rnd=.07, dark=.2, bare=1., sight=3.5, sight_seen=.3, lose=.7, sure=9.5, off=.1, off_traced=.04, size=.5, disc=.15,
           lean_far=.3, lean_top=3, tries=4, apart=.1, starts=9, skip=1, keep=0, turns=4, reach=1.3, settle=.6, rim_on=.6, alike=.3, again=.22, grid=5, fine=10., near=1.5, stand=.8, stand_fit=9., stand_seen=12, stand_alike=8., block=1, block_mark=.45, block_again=1., relit=1, rim_soft=10., alike_fit=1, bare_out=.5, few=1, sight_on=.6, look=1, shady=.4)
NINE = np.array([[a, b] for a in (-1, 0, 1) for b in (-1, 0, 1)], float)
SPOTS = np.stack(np.meshgrid(*[np.linspace(-.4, .4, 25)] * 2), -1).reshape(-1, 2)
SPOTS = SPOTS[np.linalg.norm(SPOTS, axis=1) < .4]


class Walk:
    def __init__(s, f, piece=(), **k):
        s.piece, s.odd = set(piece), {}       # cells known to hold something; cells called empty whose open floor is no board
        s.f, s.o, s.n = f, dict(SET, **k), f.n
        s.v = Lit.of(f.v, f.light) if s.o['relit'] else f.v
        s.first = [q and (q['h'], np.array(q['o'][:2], float)) for q in f.state]      # as first read: what lies farther is not settled yet, but may shade
        s.G, s.size, s.u = f.v.G, 1 + getattr(f, 'bias', W.OPT['size_bias']), W.ring(90)
        s.pairs, s.layers = s.o.get('pairs'), s.o.get('layers')
        s.pairs = s.pairs() if callable(s.pairs) else s.pairs
        s.cover = np.zeros(s.v.image.shape[:2], 'u1')
        s.free = np.ones(len(f.bg), 'f')
        s.log, s.at, s.out, s.show, s.score = {}, {}, [0] * f.n, {}, {}
        s.stood, s.traced, s.own, s.under, s.prints, s.unlike, s.below, s.covers, s.passed = [], {}, {}, {}, {}, set(), {}, {}, []
        s.stand, s.blocks = Stand(s.v, s.clear) if s.o['block'] else None, {}
        f.back, f.state = {}, [None] * f.n

    def clear(s, p):
        q = np.rint(p).astype(int)
        ok = (q >= 0).all(1) & (q[:, 0] < s.cover.shape[1]) & (q[:, 1] < s.cover.shape[0])
        ok[ok] = s.cover[q[ok, 1], q[ok, 0]] == 0
        return ok

    def expected(s, i):
        """Where a disc should lie in this part of the photo, told by the nearer ones."""
        if not s.at or not s.o['drift']:
            return np.zeros(2)
        d = np.array([np.linalg.norm(s.G[j] - s.G[i]) for j in s.at])
        u = np.exp(-(d / s.o['span']) ** 2)
        return s.o['drift'] * (u[:, None] * np.array(list(s.at.values()))).sum(0) / (u.sum() + 1.)

    def weigh(s, i, rows, p, top=False):
        """Colour, edges and place of every row, nothing farther used. -> score without size, size score, top places, leans"""
        f, keep = s.f, s.f.cand[i]
        f.cand[i] = c = f.pack(i, rows)
        c['A'] = np.take(f.LL[:12], c['ix'], axis=1)
        _, g = f.compare(i)
        f.cand[i], h, P = keep, c['h'], f.parts
        if s.pairs is not None:
            s.pair_tints.append(P['tint'])
        x = np.array([r[1][:2] for r in rows])
        lean = np.array([r[1][2:] if len(r[1]) == 4 else (0., 0.) for r in rows])
        aside = np.linalg.norm(lean, axis=1) > .1
        w = s.free[c['rimat']]
        own = ((c['rim'] - .35) * w).mean(1)
        foot = 2 * (c['foot'] * s.free[c['footat']]).mean(1)
        seen = s.free[c['farat']] * c['half']
        m = seen.sum(2)
        e = np.where(m > .6 * c['half'].sum(2), (c['far'] * seen).sum(2) / np.maximum(m, 1), 0)
        e = np.where(c['by'][None], e[:, None], 0).max(2)
        e = np.where(np.arange(1, 4)[:, None] < h[None], e, 0).max(0)
        below = 2 * np.maximum(e - .3, 0) * np.where(aside, s.o['lean_far'], 1.)      # a lower top may show where the stack is not straight
        if top:     # the rows share one top already settled: edges inside it are print or a block, no lower rim
            below = 0.
        off = (((x + lean - p) ** 2).sum(1) + (lean ** 2).sum(1)) / .0128
        low = g - P['colour'] - P['prior']
        base = P['colour'] + .5 * f.votes[i][h - 1] - .08 * (h - 1) - s.o['off'] * off + own + foot - below + low - s.o['disc']
        return base, f.fits[i][h], x, lean, h, g

    def places(s, i, p):
        """The places known so far and those a disc of this photo's size slides to from all sides."""
        rows = []
        for r in s.f.cand[i]['rows']:
            if not any(a[0] == r[0] and len(a[1]) == len(r[1]) and abs(a[1] - r[1]).max() < .015 for a in rows):
                rows.append(r)
        H = np.repeat([1, 2, 3, 4], s.o['starts'])
        keep, at, agree = batch.grown(s.v, i, H, np.tile(W.STARTS[:s.o['starts']] * s.o['reach'], (4, 1)), s.free, s.size, s.o['turns'])
        for h, x, a in zip(H[keep], at, agree):
            if a > .5 and np.linalg.norm(x) < .4 and not any(r[0] == h and len(r[1]) == 2 and abs(r[1] - x).max() < .02 for r in rows):
                rows.append((int(h), x))
        new = s.f.rows(i, [r for r in rows if len(r) == 2])
        rows = [r for r in rows if len(r) > 2] + new
        S = [np.asarray(q) for q in s.weigh(i, rows, p)]
        more = []
        for h in (2, 3, 4):     # a top may lie aside while the discs below it stay over the cell
            had = []
            for q in [q for q in np.argsort(-S[0]) if S[4][q] == h]:
                d = p - S[2][q]
                if any(np.linalg.norm(S[2][q] - y) < .05 for y in had):
                    continue
                had.append(S[2][q])
                if np.linalg.norm(d) >= .1:
                    more += [(h, np.r_[S[2][q], d * k]) for k in (1., .6)]
                if len(had) == s.o['lean_top']:
                    break
        if more:
            more = s.f.rows(i, more)
            ends = [rows[max(np.flatnonzero(S[4] == h), key=lambda q: S[5][q])] for h in (1, 2, 3, 4)]      # heights are weighed against each other
            S = [np.concatenate([a, b[:len(more)]]) for a, b in zip(S, s.weigh(i, more + ends, p))]
        return rows + more, S[:5]

    def judges(s, i, H, C, p):
        """`judge` for many outlines; one not found (None) counts as nothing"""
        k = [n for n, c in enumerate(C) if c]
        W_, out = s.v.worths(i, [H[n] for n in k], [C[n] for n in k], s.size, s.clear) if k else [], [(-99., 0.)] * len(C)
        for n, w in zip(k, W_):
            out[n] = s.judge(i, H[n], C[n], p, w)
        return out

    def judge(s, i, h, c, p, w=None):
        fit = (s.v.worth(i, h, c, s.size, s.clear) if w is None else w) + .5 * (c[0] @ c[0]) / .14 ** 2 - 12
        return fit, s.o['fit'] * np.clip((fit - 4) / 7, 0, 1) * c[2] - s.o['off_traced'] * ((c[0] - p) ** 2).sum() / .0128 - s.o['rnd'] * min(((c[1].mean() / W.RADIUS / s.size - 1) / .02) ** 2, 6) * c[2]

    def share(s, i, p, rows, x, lean, H, plain, g, found):
        """A rim belongs to no height: the best one found is offered to every other height near level with the leader, and weighed anew there"""
        b = max(found, key=lambda q: found[q][0])
        fit, c, _ = found[b]
        near = [h for h in (1, 2, 3, 4) if h != H[b] and plain[H == h].max() + s.o['fit'] >= g.max() - s.o['share']
                and max((found[q][0] for q in found if H[q] == h), default=-99.) < fit]
        if fit >= s.o['sight'] and near:
            ring = W.proj(s.v.T0[H[b]], s.G[i] + c[0] + s.u * c[1][:, None])
            C = batch.contours(s.v, i, near, np.array([under.same(s, i, ring, h)[0] for h in near]), s.size, s.clear)
            new = [(h, a, c) for h, c, a in zip(near, C, s.judges(i, near, C, p)) if c]
            return s.join(i, p, new, rows, x, lean, H, plain, g, found, over=False)
        return rows, x, lean, H, plain, g

    def cell(s, i):
        """The top of a cell; if a block stands on it, the top once more without what the block hides. Both hide what lies behind."""
        s.shadows(i)
        had = s.top(i)
        b = had and s.stand and s.block(i)
        if b:
            s.blocks[i] = b
            q = cv.convexHull(np.rint(b[2]).astype('i'))
            cv.fillConvexPoly(s.cover, q, 1)
            small = W.proj(s.v.T[0] @ np.linalg.inv(s.v.T0[0]), q[:, 0].astype(float))      # what is free is kept on the reduced photo
            s.free[s.v.fill([small])[0]] = 0
            if s.o['relit'] and s.v.lamp:
                s.v.cast_block(b, s.out[i])
            s.better(i)
        if had:
            h, at, rad = s.show[i]      # how well the top settled on fits, before the stack counts as hiding what lies there
            seen = float(s.clear(W.proj(s.v.T0[h], s.G[i] + at + s.u * rad[:, None])).mean())
            s.own[i] = float(s.judge(i, h, (at, rad, max(seen, .01), 1.), s.expected(i))[0]), seen
            if s.pairs is not None:
                s.pairs.remember(s, i)
            if s.o.get('print') and prints.MODEL is not None:
                s.prints[i] = prints.look(s, i)
            s.hide(i)

    def shadows(s, i):
        """All that may shade this cell: stacks and blocks settled, farther stacks as first read."""
        if not s.o['relit'] or not s.v.lamp:
            return
        s.v.shade[:] = 0
        for j in range(s.n):
            if j != i and j in s.show:
                h, at, rad = s.show[j]
                s.v.cast(s.G[j] + at + s.u * rad[:, None], 0, h)
                if j in s.blocks:
                    s.v.cast_block(s.blocks[j], h)
            elif s.f.rank[j] < s.f.rank[i] and s.first[j]:
                h, at = s.first[j]
                s.v.cast(s.G[j] + at + s.u * W.RADIUS * s.size, 0, h)

    def block(s, i):
        """A block on the top just found, about as large as those already seen in this photo."""
        h, at, rad = s.show[i]
        if s.clear(W.proj(s.v.T0[h], s.G[i] + at + s.u * rad[:, None])).mean() < .2:
            return None
        g = np.array([b[1][3:] for b in s.blocks.values() if b[0] > .6 and b[3] > .7])
        b = s.stand.find(i, h, at, rad, *(np.median(g, 0) if len(g) > 2 else ()))
        return b if b and b[0] >= s.o['block_mark'] else None

    def better(s, i):
        """The block no longer counts: another outline takes the place of the one found only if it fits clearly better."""
        h, at, rad = s.show[i]
        p, again = s.expected(i), s.o['again']
        P = np.stack(np.meshgrid(*[np.linspace(-1, 1, int(s.o['grid']))] * 2), -1).reshape(-1, 2) * again + at
        q = s.clear(W.proj(s.v.T0[h], s.G[i] + at + s.u * rad[:, None]))
        if not s.o['block_again'] or q.mean() < .15:
            return
        on = s.v.profile(h, s.G[i] + at, rad, .03, 25)[1][:, 8:17].max(1) > 8
        old = at, rad, float(q.mean()), float(on[q].mean())
        if s.clean(i, h, old, p):
            return
        mark = lambda c: s.judge(i, h, c, p)[0] - .5 * ((c[0] - p) ** 2).sum() / .14 ** 2 * s.o['near']
        C = [c for c in batch.contours(s.v, i, [h] * len(P), P, s.size, s.clear) if c and c[2] >= .15 and np.linalg.norm(c[0] - p) < .45 and s.front(i, h, c) >= s.o['rim_on']]
        c = max(C, key=mark, default=None)
        if c and mark(c) > mark(old) + s.o['block_again']:
            q = s.f.state[i]
            s.at[i], s.show[i], q['o'] = c[0], (h, c[0], c[1]), np.r_[c[0], q['o'][2:]]
            q['f'] = s.v.masks(i, h, q['o'])

    def clean(s, i, h, c, p):
        """On an edge nearly all round and a good fit besides: seeking on would change nothing, and no disc can stand on it"""
        return s.o['few'] and c[2] >= .3 and c[3] >= .95 and s.judge(i, h, c, p)[0] >= s.o['fine']

    def hide(s, i):
        if SET.get('near'):
            near.look(s, i)
            if i in s.under:
                s.covers[i] = s.cover.copy()
        s.passed.append(i)
        h, at, rad = s.show[i]
        for z in s.f.state[i]['f']:
            s.free[z] = 0
        cv.fillConvexPoly(s.cover, cv.convexHull(np.rint(np.vstack([W.proj(s.v.T0[l], s.G[i] + at + s.u * rad[:, None]) for l in (0, h)])).astype('i')), 1)

    def top(s, i):
        o, f, v = s.o, s.f, s.v
        p = s.expected(i)
        q = np.rint(W.proj(v.T[0], s.G[i] + p + SPOTS)).astype(int)
        q = q[(q >= 0).all(1) & (q[:, 0] < v.w) & (q[:, 1] < v.h)]
        q = q[:, 1] * v.w + q[:, 0]
        q = q[s.free[q] > 0]
        floor = len(q) > .15 * len(SPOTS)
        bare = float(np.clip(f.LL[:12, q].max(0) - f.bg[q], -2, 2).mean()) if floor else 0.
        if o['bare_out'] and floor and bare < -o['bare_out']:      # the open floor, and it looks like the floor: nothing to seek
            s.score[i] = [float(f.empty[i])] + [-99.] * 4
            s.log[i] = (float(f.empty[i]), floor, bare, [])
            return False
        if s.pairs is not None:
            s.pair_tints = []
        rows, (base, size, x, lean, H) = s.places(i, p)
        g, found, plain = np.full(len(rows), -99.), {}, base + o['size'] * size
        zero = f.empty[i] - (0 if floor else o['dark'])
        todo = []
        for h in (1, 2, 3, 4):
            pick = []
            for q in [q for q in np.argsort(-(base + size)) if H[q] == h]:
                if all(np.linalg.norm(x[q] - x[r]) > o['apart'] for r in pick):
                    pick.append(q)
                if len(pick) == o['tries']:
                    break
            todo += pick
        lead = -99.     # best answer in sight
        todo = sorted(todo, key=lambda q: -plain[q])
        for n in range(0, len(todo), 4):
            part = [q for q in todo[n:n + 4] if not o['skip'] or plain[q] + o['fit'] >= lead]
            if not part:
                break       # even a perfect outline could not win any more
            C = batch.contours(v, i, H[part], x[part], s.size, s.clear)
            for q, c, (fit, extra) in zip(part, C, s.judges(i, H[part], C, p)):
                g[q] = plain[q] + extra
                if c:
                    found[q] = (fit, c, extra)
                    if c[2] >= .3 and g[q] > zero and fit >= o['sight']:
                        lead = max(lead, g[q])
        if o.get('share') and found:
            rows, x, lean, H, plain, g = s.share(i, p, rows, x, lean, H, plain, g, found)
        once = len(rows)
        if i in s.piece:
            rows, x, lean, H, plain, g = s.look(i, p, rows, x, lean, H, plain, g, found)
        s.log[i] = (float(f.empty[i]), floor, bare, [(int(H[q]), float(plain[q]), a, c[2], float(((c[0] - p) ** 2).sum()), float(c[1].mean() / W.RADIUS / s.size - 1), s.mixed(i, H[q], c) if o['keep'] else 0.) for q, (a, c, _) in found.items()])
        s.traced[i] = [(int(H[q]), a) + tuple(c[:4]) for q, (a, c, _) in found.items()]
        if any(a >= o['sight'] and c[2] >= o['sight_seen'] and c[3] >= o['sight_on'] and g[q] > -o['lose'] and q < once for q, (a, c, _) in found.items()):
            # what nobody can see is no answer while a top is in sight, nor is 'empty' over a floor that is no board
            for q in range(len(g)):
                if q not in found or found[q][1][2] < o.get('hidden', .15):
                    g[q] = -99.
            if not floor or bare > o['bare']:
                zero = -99.
        if any(a >= o['sure'] and c[2] >= .5 and g[q] > -.5 for q, (a, c, _) in found.items()):
            zero = -99.     # a clean outline all round is a disc, whatever the floor looks like
        if len(rows) > once:        # no shadow, no board, and a top in sight
            zero = -99.
        j = int(g.argmax())
        s.score[i] = [float(zero)] + [float(max(g[H == h], default=-99.)) for h in (1, 2, 3, 4)]
        if s.pairs is not None:
            zero = s.pairs.floor(s, i, j, g[j], zero, W.RADIUS)
            if g[j] > zero and s.pairs.heights:
                j = s.pairs.height(s, i, g, H, j, W.RADIUS * s.size)
        if o.get('suspect') and suspect.WEIGHTS is not None and j in found and g[j] > zero:
            rows, x, lean, H, plain, g, new = suspect.settle(s, i, p, j, rows, x, lean, H, plain, g, found)
            if new:         # what looks like a top with its side is a disc: the cell is not empty
                j, zero = int(g.argmax()), -99.
                s.score[i] = [zero] + [float(max(g[H == h], default=-99.)) for h in (1, 2, 3, 4)]
        if g[j] <= zero:
            if o['look'] and floor and bare > o['bare']:
                q = W.proj(v.T0[0], s.G[i] + p + SPOTS)
                s.odd[i] = np.rint(q[s.clear(q)]).astype(int)
            return False
        s.out[i] = h = int(H[j])
        c = s.place(i, h, x[j], found.get(j), p)
        at, d = (c[0], lean[j]) if c else (x[j], lean[j])
        rad = c[1] if c else np.full(90, W.RADIUS * s.size)
        while c and o['stand'] and h < 4:       # an outline found is a disc's top, but another disc may stand on it
            up = s.upon(i, h, c, p)
            if not up:
                break
            d = c[0] - up[0]
            h, c, at, rad = h + 1, up, up[0], up[1]
            s.out[i] = h
        if s.layers and c:      # the top is settled; how many discs lie under it, asked one by one
            n, at, rad = s.layers.height(s, i, h, at, rad)
            if n != h:
                s.out[i], h, d = n, n, np.zeros(2)
        s.at[i], s.show[i] = at, (h, at, rad)
        s.f.state[i] = q = dict(h=h, o=np.r_[at, d] if h > 1 and d.any() else at)
        q['f'] = v.masks(i, h, q['o'])
        return True

    def look(s, i, p, rows, x, lean, H, plain, g, found):
        """A second look from all sides: for every height the best outline that is a top in sight takes the place of what was found there."""
        o, new = s.o, []
        P = np.stack(np.meshgrid(*[np.linspace(-1, 1, 3)] * 2), -1).reshape(-1, 2) * o['again'] + p
        for h in (1, 2, 3, 4):
            C = [c for c in batch.contours(s.v, i, [h] * len(P), P, s.size, s.clear) if c and np.linalg.norm(c[0] - p) < .45]
            C = list(zip(s.judges(i, [h] * len(C), C, p), C))
            C = [(a, c) for a, c in C if a[0] >= o['sight'] and c[2] >= o['sight_seen'] and c[3] >= o['settle']]
            if C:
                new.append((h,) + max(C, key=lambda c: c[0][0]))
        return s.join(i, p, new, rows, x, lean, H, plain, g, found)

    def join(s, i, p, new, rows, x, lean, H, plain, g, found, over=True):
        """Traced outlines (height, judged, outline) are weighed like all others. over: each takes the place of what its height had."""
        o, n = s.o, len(rows)
        if not new:
            return rows, x, lean, H, plain, g
        ends = [rows[max(np.flatnonzero(H == h), key=lambda q: plain[q])] for h in (1, 2, 3, 4)]
        more = [s.f.row(i, h, c[0]) for h, _, c in new]
        if s.pairs is not None:
            s.pair_tints = [np.concatenate(s.pair_tints, 1)[:, :n]]
        base, size, X, L, K = [np.asarray(q)[:len(more)] for q in s.weigh(i, more + ends, p)[:5]]
        extra = base + o['size'] * size
        for k, (h, a, c) in enumerate(new):
            found[n + k] = a[0], c, a[1]
        return rows + more, np.concatenate([x, X]), np.concatenate([lean, L]), np.concatenate([H, K]), np.concatenate([plain, extra]), np.concatenate([g, [max(e + a[1], g[H == h].max() + 1e-6 if over else -99.) for e, (h, a, _) in zip(extra, new)]])

    def mixed(s, i, h, c):
        """How much of the face in sight is not of its main colour: board, a side or another piece got inside."""
        g = SPOTS / .4 * .92
        r = np.interp(np.arctan2(g[:, 1], g[:, 0]) % (2 * np.pi), np.arange(91) * np.pi / 45, np.r_[c[1], c[1][0]])
        q = W.proj(s.v.T0[h], s.G[i] + c[0] + g * r[:, None])
        q = q[s.clear(q)]
        if len(q) < 25:
            return 0.
        z = batch.ask(s.v, q[None, None], [h], True)[0, 0]
        return float((np.linalg.norm(z - np.median(z, 0), axis=1) > 18).mean())

    def place(s, i, h, x, found, p):
        """The height is known: the outline is sought once more from all sides, and the best one is where the stack stands."""
        o = s.o
        C = [found[1]] if found else []
        good = found and found[1][3] >= .95 and found[0] >= o['fine']
        if o['again'] and not good:
            P = np.stack(np.meshgrid(*[np.linspace(-1, 1, int(o['grid']))] * 2), -1).reshape(-1, 2) * o['again'] + (x + p) / 2
            C += [c for c in batch.contours(s.v, i, [h] * len(P), P, s.size, s.clear) if c and np.linalg.norm(c[0] - p) < .45]
        C = [c for c in C if c[2] >= .3]
        if not C:
            return None
        if not o['rim_soft']:
            C = [c for c in C if s.front(i, h, c) >= o['rim_on']] or C
        fit = [j[0] - o['rim_soft'] * max(0, o['rim_on'] - s.front(i, h, c)) for c, j in zip(C, s.judges(i, [h] * len(C), C, p))]       # the less of the front rim is an edge, the less it is a top
        m = [a - .5 * ((c[0] - p) ** 2).sum() / .14 ** 2 * o['near'] for a, c in zip(fit, C)]
        least = fit[int(np.argmax(m))] - o['alike'] if o['alike_fit'] else -np.inf      # near the expected place is no reason to call a worse outline equally good
        # of those about equally good the lowest in the photo: what is passed over now, no later cell will ask for
        c = min([c for c, q, a in zip(C, m, fit) if q >= max(m) - o['alike'] and a >= least], key=lambda c: (c[0] - p) @ s.up(i, h))
        if o.get('suspect') and found and c is not found[1] and suspect.worse(s, i, h, c, found[1]):
            c = found[1]
        return c if c[3] > o['settle'] else None

    def up(s, i, h):
        """The direction on the board that leads straight up in the photo."""
        a, b, c = W.proj(s.v.T0[h], s.G[i] + np.array([[0, 0], [.1, 0], [0, .1]]))
        d = np.linalg.solve(np.c_[b - a, c - a], [0., -1.])
        return d / np.linalg.norm(d)

    def front(s, i, h, c):
        """Of the front rim in sight, the share that lies on an edge; 1 when nearer discs hide it. A front rim in the open that is no edge is no top."""
        a = W.proj(s.v.T0[h], s.G[i] + c[0] + s.u * c[1][:, None])
        low = a[:, 1] > a[:, 1].mean() + .35 * (a[:, 1].max() - a[:, 1].mean())
        see = low & s.clear(a)
        if see.sum() < .25 * low.sum():
            return 1.
        return float((s.v.profile(h, s.G[i] + c[0], c[1], .03, 25)[1][:, 8:17].max(1) > 8)[see].mean())

    def alike(s, i, h, c):
        """How far the colour of a top is from its own side, light left out (distance in a, b)."""
        lab = lambda q, h: batch.ask(s.v, q[None, None], [h], True)[0, 0, :, 1:]
        q = s.G[i] + c[0] + s.u * c[1][:, None]
        a, b = W.proj(s.v.T0[h], q), W.proj(s.v.T0[h - 1], q)
        front = a[:, 1] > a[:, 1].mean() + .3 * (a[:, 1].max() - a[:, 1].mean())
        side = np.vstack([a[front] * (1 - t) + b[front] * t for t in (.3, .5, .7)])
        top = np.vstack([W.proj(s.v.T0[h], s.G[i] + c[0] + s.u * c[1][:, None] * t) for t in (.5, .65, .8)])
        side, top = side[s.clear(side)], top[s.clear(top)]
        return float(np.linalg.norm(np.median(lab(side, h - 1), 0) - np.median(lab(top, h), 0))) if len(side) > 10 and len(top) > 10 else 99.

    def upon(s, i, h, c, p):
        """The disc standing on the top found: one clean outline a level higher, whose foot shows as an edge across this very top.
        A disc of a farther cell can look as high, but its foot is hidden by this stack and never crosses its top."""
        o, best = s.o, None
        if s.clean(i, h, c, p):
            return None
        for z in batch.contours(s.v, i, [h + 1] * len(NINE), c[0] + NINE * .2, s.size, s.clear):
            if not z or z[2] < .5 or np.linalg.norm(z[0] - c[0]) > .35 or np.linalg.norm(z[0]) > .45:
                continue
            fit = s.judge(i, h + 1, z, p)[0]
            if fit < o['stand_fit'] or best and fit <= best[0]:
                continue
            q = z[0] + s.u * z[1][:, None]
            d, foot = q - c[0], W.proj(s.v.T0[h], s.G[i] + q)
            inside = np.linalg.norm(d, axis=1) < np.interp(np.arctan2(d[:, 1], d[:, 0]) % (2 * np.pi), np.arange(91) * np.pi / 45, np.r_[c[1], c[1][0]]) - .03
            k = inside & (foot[:, 1] > foot[:, 1].mean()) & s.clear(foot)
            on = s.v.profile(h, s.G[i] + z[0], z[1], .03, 25)[1][:, 8:17].max(1) > 8
            alike = s.alike(i, h + 1, z)
            s.stood.append((i, h, fit, z[2], int(k.sum()), float(on[k].mean()) if k.any() else 0., alike))
            if k.sum() >= o['stand_seen'] and on[k].mean() >= o['stand'] and alike < o['stand_alike']:
                best = fit, z
        return best and best[1]

    def run(s):
        for i in np.argsort(-s.f.rank):
            s.cell(int(i))
        return s

    def unshaded(s):
        """Of the cells in `odd` those that no shadow explains. The lamp is sought only now, with every height settled."""
        f = s.f
        lamp = f.light or W.find_light(f.v.image, f.v.T0, s.G, f)
        if not lamp['ok']:
            return []
        v, out = Lit.of(f.v, lamp), []
        for i, q in s.odd.items():
            v.shade[:] = 0
            for j, (h, at, rad) in s.show.items():
                v.cast(s.G[j] + at + s.u * rad[:, None], 0, h)
                if j in s.blocks:
                    v.cast_block(s.blocks[j], h)
            if len(q) and v.shade[0][q[:, 1], q[:, 0]].mean() < s.o['shady']:
                out.append(i)
        return out


def walk(f, **k):
    W.OPT['front'] = .5
    return twice(f, **k)


def twice(f, **k):
    """One walk; a second one only if a cell called empty turned out to hold something, for that hides what lies behind it."""
    first = f.state
    w = Walk(f, **k).run()
    piece = w.unshaded() if w.odd else []
    if piece:
        f.state = first
        if w.pairs is not None:
            w.pairs.rings.clear()
            w.pairs.changed.clear()
            w.pairs.moved.clear()
        w = Walk(f, piece, **k).run()
    return w


def ahead(f):
    """In place of `decide`: heights and places by the walk, then the colours that fit there best. Same answer as `decide`, outlines added."""
    w = f.walked = twice(f)
    if SET.get('shadow'):       # the length of the shadows, for heights that were nearly level
        shadowlen.settle(w)
        if SET.get('end'):          # soft shadows: where the dark turns light
            shadowend.settle(w)
        if SET.get('shade'):        # whether a shadow was taken for a disc
            ownshade.settle(w, shadowlen.take)
        if SET.get('near'):         # and what the other stacks of this photo look like
            near.settle(w)
    if SET.get('sideway') and sideway.WAY is None:      # do the sides run the way that was reckoned?
        r = sideway.ask(w)
        if r is not None:
            raise sideway.Turned(r)
    sure, marks = [], {}
    for i, q in enumerate(f.state):
        a = np.sort(w.score[i])[::-1]
        gap = float(min(a[0] - a[1], 9))
        if q:
            old = f.cand[i]     # one place for each height, the settled one for its own
            f.cand[i] = f.pack(i, [f.row(i, h, q['o'] if h == q['h'] else np.zeros(2)) for h in (1, 2, 3, 4)])
            f.state[i] = f.table(i)[q['h']][1]
            if w.pairs is not None and w.pairs.hues:
                colors = f.state[i]['c']
                colors[0] = w.pairs.top_color(w, i, f.parts['tint'][:, q['h']-1], colors[0])
                colors[1] = colors[0] + 6
            marks[i] = f.parts['tint'][:, q['h'] - 1].copy()
            if w.pairs is not None and i in w.pairs.moved:
                marks[i][w.pairs.moved[i][0]] += w.pairs.moved[i][1]
            f.cand[i] = old
            gap = min(gap, f.state[i]['m'])
        gap = w.pairs.confidence(i, gap) if w.pairs is not None else gap
        sure.append(min(gap, 0.) if q and (i in w.unlike or SET.get('suspect') and i in w.own and w.own[i][0] < SET['sight']) else gap)      # what stands on no edge is to be checked
    if SET.get('one_colour') and sidenames.MODEL:
        sidenames.settle(w, marks, sure)
    if SET.get('print') and prints.MODEL is not None:
        prints.settle(w, marks, sure)
    if SET.get('veil') and sidenames.MODEL:
        veil.settle(w, marks, sure)
    return f.text() + (np.array(sure), [q and q['o'] for q in f.state], [q and q['g'] for q in f.state], [w.show.get(i) for i in range(f.n)])
