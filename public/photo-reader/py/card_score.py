"""Points of one player: the board as read, plus the cards. The rules of Harmonies live here and nowhere else."""
import json

import numpy as np

HEIGHT = [0, 1, 3, 7]       # tree, mountain: points by height
RIVER = [0, 0, 2, 5, 8, 11, 15]     # side A: points by length, 4 more for each further cell
# spirit cards: tint and layout of the plate -> colour, points by height, or (smallest group, points by size from there on)
SPIRIT = dict(
    grey2=('S', {2: 4, 3: 4}), grey3=('S', {1: 3, 2: 3, 3: 1}), green2=('G', {2: 4, 3: 4}), green3=('G', {1: 3, 2: 3, 3: 1}), blue1=('B', {1: 2}),
    blue2=('B', (2, [7])), red1=('R', (1, [4])), red2=('R', (2, [6])), yellow1=('Y', (1, [5])), yellow3=('Y', (1, [2, 2, 10])))


def near(G):
    G = np.asarray(G, float)
    D = np.linalg.norm(G[:, None] - G[None], axis=2)
    u = D[D > 0].min()
    return [[int(j) for j in np.nonzero((d > 0) & (d < 1.2 * u))[0]] for d in D]


def groups(cells, N):
    left, out = set(cells), []
    while left:
        todo, g = [min(left)], []
        left -= set(todo)
        while todo:
            x = todo.pop()
            g.append(x)
            b = [j for j in N[x] if j in left]
            left -= set(b)
            todo += b
        out.append(sorted(g))
    return out


def river(f, N):
    """The longest of the shortest ways between two water cells."""
    best = []
    for a in range(len(f)):
        if f[a] != 'B':
            continue
        back, line = {a: None}, [a]
        for x in line:
            for j in N[x]:
                if f[j] == 'B' and j not in back:
                    back[j] = x
                    line.append(j)
        way = [line[-1]]
        while back[way[-1]] is not None:
            way.append(back[way[-1]])
        if len(way) > len(best):
            best = way
    return best


def board(f, h, N, side):
    """[(kind, cells, points)] of everything on the board."""
    every, out = range(len(f)), []
    for i in every:
        if f[i] == 'G':
            out.append(('tree', [i], HEIGHT[min(h[i], 3)]))
        if f[i] == 'S':
            out.append(('mountain', [i], HEIGHT[min(h[i], 3)] if any(f[j] == 'S' for j in N[i]) else 0))
        if f[i] == 'R':
            out.append(('building', [i], 5 if h[i] == 2 and len({f[j] for j in N[i]} - {'.'}) >= 3 else 0))
    out += [('field', g, 5 if len(g) > 1 else 0) for g in groups([i for i in every if f[i] == 'Y'], N)]
    if side == 'B':
        return out + [('island', g, 5) for g in groups([i for i in every if f[i] != 'B'], N)]
    way = river(f, N)
    return out + ([('river', way, RIVER[len(way)] if len(way) < 7 else 15 + 4 * (len(way) - 6))] if way else [])


def spirit(name, f, h, N):
    """[(cells, points)] a spirit card adds (rulebook p. 10-11); a building is a red token on another one."""
    colour, rule = SPIRIT[name]
    own = [i for i in range(len(f)) if f[i] == colour and (colour != 'R' or h[i] == 2)]
    if isinstance(rule, dict):
        return [([i], rule[h[i]]) for i in own if h[i] in rule]
    least, points = rule
    return [(g, points[min(len(g) - least, len(points) - 1)]) for g in groups(own, N) if len(g) >= least]


def score(read, G, side, table):
    """read = what the board reader said, table = {'cards', 'spirits'} with places as shares of the photo -> JSON for the picture"""
    f = [x or '.' for x in read['faces']]
    h = [int(x) if str(x).isdigit() else 0 for x in read['heights']]
    f = ['.' if not y else x for x, y in zip(f, h)]
    N = near(G)
    items, cards = [dict(kind=k, cells=c, points=p) for k, c, p in board(f, h, N, side)], []
    for g in table['spirits']:
        add = spirit(g['name'], f, h, N) if g['placed'] else []
        items += [dict(kind='spirit', cells=c, points=p) for c, p in add]
        cards.append(dict(g, spirit=True, score=sum(p for _, p in add)))
    return json.dumps(dict(side=side, near=N, items=items, cards=cards + table['cards'], cells=[dict(f=a, h=b, doubt=bool(d)) for a, b, d in zip(f, h, read['doubt'])]))
