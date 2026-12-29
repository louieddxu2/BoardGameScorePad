"""The short way to read a photo, for when two photos are taken: the same steps as before, with the finest searching left out.
`on(name)` switches it on, `on('full')` puts everything back. The full flow itself is not changed. Measured in fastlab.py."""
import alike
import capture as C
import core
import frontwalk as F
import numpy as np
import under
import wholeboard as W

TRACE = ((.06, 0, 3), (.035, 0, 9), (.035, 1, 9))       # an outline is drawn to the edge in three rounds instead of six
SHORT = dict(grid=3, starts=3, turns=2)                 # fewer places to start a search from
FEWER = dict(grid=3, starts=1, tries=1, turns=2, block=0)       # one start per height, blocks not looked for
WAYS = dict(full=None, A=dict(set=SHORT, light=True, first=True), B=dict(set=FEWER, light=True, first=True), C=dict(set=FEWER, light=False, first=True),
            D=dict(set=FEWER, light=True, first=False), E=dict(set=FEWER, light=False, first=False),
            first=dict(set=FEWER, light=False, first=False, recast=True), second=dict(set=FEWER, light=False, first=False, recast=True, thin=True, under=True, alike=True, shadow=True))
THIN = np.array(sorted([(x, y) for x in (-.24, -.12, 0, .12, .24) for y in (-.24, -.12, 0, .12, .24) if x * x + y * y <= .0901], key=lambda o: o[0] ** 2 + o[1] ** 2))
KEPT = dict(opt=dict(trace=W.OPT['trace'], light=W.OPT['light']), set=dict(F.SET), prep=core.prep, predict=core.two.predict, ties=core.two.wp.break_ties, rough=W.rough, offsets=W.OFFSETS, rounds=dict(C.ROUNDS), build=W.build, fit=W.fit, tops=W.tops, edge=W.edge)


def fit(f, stacks):
    """Colours of this photo learned once, from the first places."""
    W.place(f, stacks)
    f.settle(range(f.n), 1)
    f.adapt()
    return f


def build(image, T, G, floor, M, votes, light, places, lean=True):
    return KEPT['build'](image, T, G, floor, M, votes, light, places, False)


def rough(image, T, G, floor, M, votes, first, known, *a):
    """Without a first reading the colour of the light is told from the discs just found."""
    _, stacks, places, light = KEPT['rough'](image, T, G, floor, M, votes, first, known, *a)
    f, h = ''.join(q and W.COL[q['c'][0] % 6] or '.' for q in stacks), ''.join(q and str(q['h']) or '.' for q in stacks)
    return W.cast_colour(image, T, G, W.floor_colour(image, T[0], G, f, floor), M, (f, h), .06 if known else .25, known), stacks, places, light


def none_yet(*a, **k):
    """No first reading: the board is taken as empty, no height is preferred."""
    n = len(none_yet.grid)
    return dict(faces='.' * n, heights='.' * n, votes=[[.3] * 4] * n)


def _prep(raw, color, gray, T, G, diam3):
    if on.way['first']:
        return KEPT['prep'](raw, color, gray, T, G, True)       # three disc sizes tried instead of five
    none_yet.grid = G
    return (), []


def on(name):
    way = on.way = WAYS[name]
    W.OPT.update(KEPT['opt'])
    F.SET.clear()
    F.SET.update(KEPT['set'])
    core.prep, core.two.predict, core.two.wp.break_ties = KEPT['prep'], KEPT['predict'], KEPT['ties']
    W.build, W.fit, W.tops, W.edge = KEPT['build'], KEPT['fit'], KEPT['tops'], KEPT['edge']
    W.rough, W.OFFSETS = KEPT['rough'], KEPT['offsets']
    C.ROUNDS.update(KEPT['rounds'])
    if way and way.get('recast'):
        W.rough = rough
    if way and way.get('thin'):     # a photo taken from the preview: the grid is good already, places are tried in wider steps
        W.OFFSETS = THIN
        C.ROUNDS.update(short=True, edges=((.07, .03), (.04, .02)))
    if way:
        W.OPT.update(trace=TRACE, light=way['light'])
        F.SET.update(way['set'])
        if way.get('under') and under.WEIGHTS and not F.SET.get('layers'):
            F.SET.update(layers=under.Layers(under.WEIGHTS))
        if way.get('alike') and alike.WEIGHTS and not F.SET.get('pairs'):
            F.SET.update(pairs=alike.fresh)
        if way.get('shadow'):
            F.SET.update(shadow=True, near=True, sideway=True, end=True, shade=True, one_rim=True, suspect=True, hidden=.3, one_colour=True, print=True, veil=True, share=1.)
        core.prep = _prep
        if way['first']:
            core.two.wp.break_ties = lambda *a, **k: a[6].argmax(1) + 1
        else:
            core.two.predict = none_yet
        W.build, W.fit, W.edge = build, fit, lambda f: f
        W.tops = lambda f, *a: f
        W.tops.__name__, W.edge.__name__ = 'tops', 'edge'


on.way = None
