"""The expansion Crescendo on top of the reader of the base game: boards C and D, sanctuaries (stacks that ordinary rules forbid) and whisper cubes.

The tiles the player took lead: they say which special stacks there can be. Everything else is read as before, and the reader's own answer stands wherever ordinary rules allow it."""
import json
import cv2
import numpy as np
import capture
import card_live
import core
import pair
import sidenames
import again
import tiles
import whispers

COL = sidenames.COL
STACKS = tiles.STACKS
BASE = ['S', 'SS', 'SSS', 'N', 'NN', 'G', 'GN', 'GNN', 'R', 'RN', 'RS', 'RR', 'B', 'Y']      # from the top down
BEGUN = {name: [stack[-n:] for n in (2, 3) if stack[-n:] not in BASE] for name, stack in STACKS.items()}      # unfinished, and already forbidden
SET = dict(bare=3.,             # lead at which a special stack is believed without its tile
           near=4., deep=2.,    # most that the second and the lower layers may count against a stack: they lie in shadow
           other=3.,            # against a stack that ends above a bright side of another colour
           begun=1., done=-3.5, # lead over the ordinary answer from which an unfinished or a finished one is believed with its tile
           under=.1,            # share of a card's frame on the board from which it is no real card
           wide=20)             # artwork matches at which the slow search has found the board
PARTS = dict(tiles=True, whispers=True)
live = capture.live
_walked = {}


def load(buf):
    core.load(buf)
    capture.find.__defaults__ = (tuple(core.DATA),)
    evidence = pair.evidence

    def kept(f, w):
        _walked['walk'] = w
        return evidence(f, w)
    pair.evidence = kept


def choose(parts):
    """Which modules are in play."""
    PARTS.update(json.loads(parts))


# ---- where the board lies

def final(rgba, w, h, keep, pose='', side=''):
    """side: the one that is said to be in play; only that one is worth a slow search"""
    out = live.final(rgba, w, h, keep, pose)
    if json.loads(out)['found']:
        return out
    place = _wider(rgba, w, h, [side] if side in core.DATA else core.DATA)
    return live.final(rgba, w, h, False, json.dumps(place)) if place else out


def _wider(rgba, w, h, sides):
    """Slow, for photos the quick search fails on: the artwork matches of all sizes and views together, the place grown outwards from what agrees."""
    if max(w, h) < 1000:
        return None
    color, g = capture._photo(rgba, w, h)
    best = None
    for side in sides:
        views, G = core.prepare(side), core.GRID[side]
        rows, places = [], []
        for f in (.5, .7, 1.):
            x, d = core.spots(g, f)
            if d is None:
                continue
            for y, q in views:
                S = (d @ q.T).T
                r = np.arange(len(S))
                i = S.argmax(1)
                first = S[r, i].copy()
                S[r, i] = -1
                own = np.flatnonzero(np.sqrt(np.maximum(2 - 2 * first, 0) / np.maximum(2 - 2 * S.max(1), 1e-9)) < .86)
                rows.append(np.c_[y[own], x[i[own]] / f])
            places += core.search(side, g, views, (f,))[:3]
        if not places:
            continue
        z = np.vstack(rows).astype('f8')
        for H in places:
            for gate in (14, 9, 6, 6):
                near = np.linalg.norm(core.m.project(H, z[:, :2]) - z[:, 2:], axis=1) < gate
                K = cv2.findHomography(z[near, :2], z[near, 2:], cv2.USAC_MAGSAC, 4, maxIters=5000)[0] if near.sum() >= 10 else None
                if K is None or not core.ok_pose(K, G, g.shape):
                    break
                H = K
            r = capture.report(color, g, H, side, capture.FULL)
            if r and r['count'] >= SET['wide'] and (best is None or r['count'] > best[0]):
                best = r['count'], [side, r['H'].tolist()]
    return best and best[1]


# ---- the stacks and the cubes on them

def _read(fresh):
    out = json.loads(live.stacks(fresh))
    return out, _walked.pop('walk')


def _shown(w):
    return dict(w.show), np.asarray(w.v.T0), np.asarray(w.v.G), w.v.image


def stacks(fresh=True):
    out, w = _read(fresh)
    read = live.reads[-1]
    if PARTS['whispers']:
        shown, *view = _shown(w)
        cubes, lost = whispers.find(shown, *view)
        for n in range(2):
            cells = sorted({c['cell'] for c in cubes if not n and c['two'] and out['doubt'][c['cell']]} | {c['cell'] for c in lost})
            if not cells:
                break
            reads = live.reads
            with again.Again(cells, [q for c in cubes for q in c['at']] + [c['at'] for c in lost]):
                more, w = _read(True)
            new, live.reads = live.reads[-1], reads
            _replace(out, read, more, new, cells)
            for c in cells:
                shown.pop(c, None)
                if c in w.show:
                    shown[c] = w.show[c]
            cubes, lost = whispers.find(shown, *view)
        read['whispers'] = [{k: c[k] for k in ('cell', 'two', 'ask', 'seen')} for c in cubes]
        for c in lost:      # a cube without a stack: this place was misread
            out['doubt'][c['cell']] = True
    return json.dumps(_with_proof(out, read['z'][3], read.get('sides'), read.get('whispers')))


def _replace(out, read, more, new, cells):
    faces, heights, sure, proof = read['z']
    faces, heights = list(faces), list(heights)
    for c in cells:
        faces[c], heights[c], sure[c], proof[c] = new['z'][0][c], new['z'][1][c], new['z'][2][c], new['z'][3][c]
        for key in ('doubt', 'sure', 'top', 'more', 'layers'):
            if key in out:
                out[key][c] = more[key][c]
        if 'sides' in read:
            read['sides'][c] = new['sides'][c]
    faces, heights = ''.join(faces), ''.join(heights)
    read['z'] = faces, heights, sure, proof
    out.update(faces=faces, heights=heights)


def both(on=0):
    """The last two photos read together."""
    out = json.loads(live.pair(on))
    if not out['same']:
        return json.dumps(out)
    a, b = live.reads
    if out['one'] is not None:
        a = b = live.reads[out['one']]
    photos = [a['z'][3]] if a is b else [a['z'][3], b['z'][3]]
    sides = a.get('sides') if a is b else sidenames.joined(*[[q if r['z'][1][i] == out['heights'][i] else {} for i, q in enumerate(r['sides'])] for r in (a, b)])
    cubes = {}
    for c in (a.get('whispers') or []) + (b.get('whispers') or []):     # the photo that is sure, or sees more of it
        old = cubes.get(c['cell'])
        if old is None or (c['ask'], -c['seen']) < (old['ask'], -old['seen']):
            cubes[c['cell']] = c
    return json.dumps(_with_proof(out, photos, sides, list(cubes.values()) if 'whispers' in a else None))


def _with_proof(out, photos, sides, cubes):
    """The answer with what speaks for every height, top colour and lower side, for `score`; it may be asked in another copy of this program."""
    photos = photos if isinstance(photos[0], list) else [photos]
    proof = []
    for i, cells in enumerate(zip(*photos)):
        high = pair.cell(*cells)[0] if len(cells) > 1 else pair._spread(cells[0], pair.SET)
        top = sum(np.asarray(c['tint'] if c['tint'] is not None else c['guess'], float)[:, :6] for c in cells)
        proof.append(dict(high=np.round(high, 3).tolist(), top=np.round(top, 3).tolist(), side={int(n): np.round(q, 3).tolist() for n, q in sides[i].items()} if sides else {}))
    out['proof'] = proof
    if cubes is not None:
        out['whispers'] = [dict(cell=c['cell'], two=c['two'], ask=c['ask']) for c in cubes]
    return out


# ---- which stacks are sanctuaries

def _fits(e, stack):
    """Height, colour of the top and the lower sides together."""
    if not stack:
        return e['high'][0]
    h = len(stack)
    top = e['top'][h - 1]
    v = e['high'][h] + max(top[COL.index(stack[0])] - max(top), -12)
    for n, q in e['side'].items():
        n, seen = int(n), int(np.argmax(q))
        if n <= h:
            v += max(q[COL.index(stack[n - 1])] - max(q), -SET['near' if n == 2 else 'deep'])
        elif n == h + 1 and COL[seen] in 'BYRG' and COL[seen] != stack[0] and np.exp(max(q)) > .9:     # not the top disc itself: there is more below it
            v -= SET['other']
    return float(v)


def _best(e, stacks):
    return max(((_fits(e, s), s) for s in stacks), key=lambda q: q[0])


def special(proof, own, done, begun):
    """own: the reader's answers, such as 'G3', or '.'; done, begun: names of the tiles the player took.
    -> cell -> (stack, whether to ask)"""
    code = lambda s: s[0] + str(len(s))
    plain = [_best(e, [''] if own[i] == '.' else [s for s in BASE if code(s) == own[i]] or [''] + BASE)[0] for i, e in enumerate(proof)]
    found, jobs, offers = {}, [(t, [STACKS[t]], True) for t in done] + [(t, BEGUN[t], False) for t in begun], []
    for j, (_, stacks, whole) in enumerate(jobs):
        for i, e in enumerate(proof):
            if own[i] == '.':
                continue
            if whole:       # stands where that top was seen at least three high
                can = stacks if own[i][0] == stacks[0][0] and own[i][1] in '34' else []
            else:           # one just begun: where exactly that was seen
                can = [s for s in stacks if code(s) == own[i]]
            if can:
                v, s = _best(e, can)
                offers.append((own[i][1] == '4', v - plain[i], i, j, s, whole))
    used = set()
    for _, lead, i, j, s, whole in sorted(offers, reverse=True):      # those seen four high come first: no other stack is
        if j not in used and i not in found and lead > SET['done' if whole else 'begun']:
            found[i] = s, False
            used.add(j)
    for i, e in enumerate(proof):       # its tile may be cut off or in glare: then to be asked
        if i in found:
            continue
        v, s = _best(e, list(STACKS.values()) + [s for t in BEGUN for s in BEGUN[t] if code(s) == own[i]])
        if v - plain[i] <= SET['bare']:
            four = [s for s in STACKS.values() if code(s) == own[i]]
            if not four:
                continue
            s = _best(e, four)[1]
        found[i] = s, True
    return found


# ---- cards, tiles and the board together

def cards(rgba, w, h, pose):
    out = json.loads(card_live.cards(rgba, w, h, pose))
    a = np.asarray(rgba.to_py() if hasattr(rgba, 'to_py') else rgba, 'u1').reshape(h, w, 4)
    side, H, (pw, ph) = json.loads(pose)
    image, H = cv2.cvtColor(a, cv2.COLOR_RGBA2BGR), np.diag([w / pw, h / ph, 1.]) @ np.array(H)
    if PARTS['whispers']:
        out['cards'] = [c for c in out['cards'] if c['sure'] or not _hands_out_whispers(image, H, side, c['quad'])]
    if not PARTS['tiles']:
        return json.dumps(out)
    found = tiles.find(image, H)
    sure = [t for t in found if t['like'] >= tiles.LIKE]
    away = lambda c, t: cv2.pointPolygonTest(np.array(c['quad'], 'f4'), tuple(map(float, t['at'])), True) < -.3
    for kind in ('cards', 'spirits'):       # what was taken for a card on a tile is none
        out[kind] = [c for c in out[kind] if all(away(c, t) for t in sure)]
    out['tiles'] = sure + [t for t in found if t not in sure and all(away(c, t) for kind in ('cards', 'spirits') for c in out[kind])]
    return json.dumps(out)


def _hands_out_whispers(image, H, side, quad):
    """Whether this is the card that hands out whispers. It has no points, so its frame was made up: it reaches under the board, and purple cubes lie there.
    Purple alone would not do, as some animal cards are printed with it."""
    G, quad = np.asarray(core.GRID[side], float), np.array(quad, 'f4')
    low, high = G.min(0) - .5, G.max(0) + .5
    middle, half = (low + high) / 2, (high - low) / 2 * [1.42, 1.3]
    board = np.array([middle + half * v for v in ((-1, -1), (1, -1), (1, 1), (-1, 1))], 'f4')
    if cv2.intersectConvexConvex(board, cv2.convexHull(quad))[0] < SET['under'] * cv2.contourArea(quad):
        return False
    z, pad = 30, 20         # pixels per cell; the frame may lie a little off
    size = np.array([75, 115])
    P = cv2.getPerspectiveTransform(np.array([[size[0], 0], [0, 0], [0, size[1]], list(size)], 'f4') + pad, quad)
    seen = whispers.purple(cv2.warpPerspective(image, H @ P, tuple(map(int, size + 2 * pad)), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)).astype('u1')
    areas = cv2.connectedComponentsWithStats(cv2.morphologyEx(seen, cv2.MORPH_OPEN, np.ones((3, 3), 'u1')))[2][1:, 4]
    return bool((areas > .1 * z * z).any())


def points(read, tables, poses):
    out, answer = json.loads(card_live.points(read, tables, poses)), json.loads(read)
    if PARTS['tiles']:
        best, faint = {}, {}
        for n, table in enumerate(json.loads(tables)):
            for t in table.get('tiles', []):
                kind = best if t['like'] >= tiles.LIKE else faint
                if t['name'] not in kind or t['like'] > kind[t['name']]['like']:
                    kind[t['name']] = dict(t, on=n)
        used = list(best.values())
        own = ['.' if f == '.' else f + str(h) for f, h in zip(answer['faces'], answer['heights'])]
        for i, (stack, ask) in special(answer['proof'], own, [t for t in best if best[t]['done']], [t for t in best if not best[t]['done']]).items():
            tile = ask and faint.get(next((t for t in STACKS if STACKS[t] == stack), None))
            if tile and tile['done']:       # seen on the board and faintly beside it
                used.append(tile)
                ask = False
            out['cells'][i].update(f=stack[0], h=len(stack), stack=stack, doubt=ask)
        _, H, wh = json.loads(poses)[0]
        out['tiles'] = [dict(stack=STACKS[t['name']], quad=(card_live.units(np.array(H), t['quad']) / wh).round(5).tolist()) for t in used if not t['on']]
    for c in answer.get('whispers') or []:
        cell = out['cells'][c['cell']]
        cell.update(whisper=2 if c['two'] else 1, whisperDoubt=c['ask'] or 'stack' in cell)       # none may lie on a sanctuary
    return json.dumps(out)
