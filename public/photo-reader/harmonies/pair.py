"""Two photos of one board, taken from two sides. What each photo says about every cell is gathered by `evidence`; `merge` reads the board from both.

A top found in a photo is one spot in that photo. Taken as 1, 2, 3 or 4 high, it is a different spot of the board; at the true height both photos name the same one."""
import numpy as np
import wholeboard as W


def evidence(f, w):
    """Per cell: how well each height fits, the tops found and where they lie on the board at every height, the colours that fit at every height."""
    v, out = w.v, []
    back = [np.linalg.inv(v.T0[h]) for h in range(5)]
    for i in range(f.n):
        found, guess = [], None
        own = w.show.get(i)
        for h, fit, at, rad, seen, on in ([(own[0], w.own[i][0], own[1], own[2], w.own[i][1], None)] if own else []) + w.traced.get(i, []):
            spot = W.proj(v.T0[h], (v.G[i] + at)[None])
            found.append(dict(h=int(h), fit=float(fit), seen=float(seen), size=float(np.mean(rad) / W.RADIUS / w.size), at=np.array([W.proj(back[l], spot)[0] - v.G[i] for l in range(1, 5)])))
        tint = None
        if found:
            keep = f.cand[i]
            f.cand[i] = c = f.pack(i, [f.row(i, l, found[0]['at'][l - 1]) for l in (1, 2, 3, 4)])
            c['A'] = np.take(f.LL[:12], c['ix'], axis=1)
            f.compare(i)
            f.cand[i], tint = keep, f.parts['tint'].T.copy()
            tint[:, 5] += getattr(w, 'printed', {}).get(i, 0.)      # grey or brown by the print, as for this photo alone
            if i in getattr(w, 'veiled', {}):        # and under window light
                tint[:, w.veiled[i][0]] += w.veiled[i][1]
        else:       # nothing found there: the colours a stack in the middle would have, for `ranked` alone
            keep = f.cand[i]
            f.cand[i] = f.pack(i, [f.row(i, l, np.zeros(2)) for l in (1, 2, 3, 4)])
            f.table(i)
            f.cand[i], guess = keep, f.parts['tint'].T.copy()
        score = np.array(w.score[i], float)
        if own and i in w.under:        # what lies under the rim counts for the heights the marks leave open, as it did for this photo alone
            e, near = w.under[i]
            score[1:][near] += (e - e[own[0] - 1])[near]
        out.append(dict(score=score, read=own[0] if own else 0, tops=found, tint=tint, guess=guess))
    return out


SET = dict(sigma=.025, cap=7., low=6., far=.45, own=1., rim=.12, tell=.12, trust=.4)


def _spread(a, k):
    """What one photo says about 'empty, 1..4 high': its best answer 0, the others below it, none below -low (a photo alone never rules a height out)."""
    s = np.maximum(a['score'], -99.)
    return np.maximum(s - s.max(), -k['low'])


def cell(a, b, k=SET):
    """-> score of 'empty, 1..4 high' from both photos, and for every height the two tops that agree best: (distance on the board, top of a, top of b)"""
    s, meet, place = _spread(a, k) + _spread(b, k), [None] * 5, np.zeros(5)
    A, B = [[t for t in q['tops'] if t['seen'] >= .25 and t['fit'] >= 3] for q in (a, b)]
    if A and B:
        for h in (1, 2, 3, 4):
            best = None
            for m, x in enumerate(A):
                for n, y in enumerate(B):
                    p, q = x['at'][h - 1], y['at'][h - 1]
                    d = float(np.linalg.norm(p - q))
                    g = -min(d ** 2 / (2 * k['sigma'] ** 2), k['cap']) + k['rim'] * (min(x['fit'], 12) + min(y['fit'], 12) - 24) - k['own'] * ((m > 0) + (n > 0)) * .5 \
                        - 20 * max(np.linalg.norm((p + q) / 2) - k['far'], 0)
                    if best is None or g > best[0]:
                        best = g, d, x, y
            place[h], meet[h] = max(best[0], -k['cap'] - 1), best[1:]
        s[1:] += place[1:] - place[1:].max()        # the place tells which height, not whether anything stands there
    return s, meet


def agree(E, F, near=.08):
    """Of the tops both photos show well, the share that can lie on one spot of the board at some height, and how many there are."""
    d = [np.linalg.norm(p['tops'][0]['at'] - q['tops'][0]['at'], axis=1).min() for p, q in zip(E, F)
         if p['read'] and q['read'] and p['tops'][0]['fit'] >= 6 and q['tops'][0]['fit'] >= 6]
    return (float(np.mean(np.array(d) < near)) if d else 0.), len(d)


def ranked(faces, heights, *photos, names=W.COL, most=8):
    """For every cell the stacks it might be, the likeliest first ('.' = empty, 'G3' = green on top, three high), by the evidence of one or two photos. The answer given leads."""
    out = []
    for i, cells in enumerate(zip(*photos)):
        s = cell(*cells)[0] if len(cells) > 1 else _spread(cells[0], SET)
        t = sum(np.asarray(q['tint'] if q['tint'] is not None else q['guess'], float)[:, :6] for q in cells)
        v = {'.': s[0], **{names[c] + str(h): s[h] + t[h - 1][c] - t[h - 1].max() for h in (1, 2, 3, 4) for c in range(6)}}
        own = '.' if heights[i] == '.' else faces[i] + str(heights[i])
        out.append([own] + [k for k in sorted(v, key=v.get, reverse=True) if k != own][:most - 1])
    return out


def merge(x, y, k=SET, names=W.COL):
    """x, y: (faces, heights, sureness, evidence) of the two photos -> faces, heights, sureness, how far apart the two tops are at the height given (None: only one photo shows it),
    and which photo to trust alone (0 or 1; None: both were used). When most tops fit no common spot, one photo was misread as a whole and would only spoil the other."""
    E, F = x[3], y[3]
    share, n = agree(E, F)
    if share < k['trust'] and min(sum(q['read'] > 0 for q in z) for z in (E, F)) > 2:
        good = [np.mean([min(q['tops'][0]['fit'], 12) for q in z if q['read'] and q['tops']] or [0]) for z in (E, F)]      # a photo misread as a whole has tops that lie on no edge
        j = int(good[1] > good[0])
        return (*(x, y)[j][:3], [None] * len(E), j)
    faces, heights, sure, apart = '', '', [], []
    for a, b in zip(E, F):
        s, meet = cell(a, b, k)
        h = int(s.argmax())
        gap = float(min(np.sort(s)[-1] - np.sort(s)[-2], 9))
        d = meet[h] and meet[h][0]
        t = [q['tint'][h - 1] for q in (a, b) if h and q['tint'] is not None]
        if h and t:
            t = sum(t)
            faces += names[int(t.argmax())]
            heights += str(h)
            gap = min(gap, float(np.sort(t)[-1] - np.sort(t)[-2]))
        else:
            faces, heights, d = faces + '.', heights + '.', None
        if a['read'] == b['read'] != h:     # both photos alone say the same height, together another one: to be checked
            gap = min(gap, .2)
        sure.append(gap)
        apart.append(d)
    return faces, heights, np.array(sure), apart, None
