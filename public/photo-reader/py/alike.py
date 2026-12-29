"""Help for things whose colours are nearly level: piece or board (by outline and shape), red or brown (also by texture), green or grey, yellow or red.
It is asked only then and moves the score by one point at most. Weights (numbers only) come from alike.bin."""
import io

import numpy as np
import prints
import suspect
from harmonies_pair_score import PairScore

WEIGHTS = None
PAIRS = 'RN', 'GS', 'YR'


def load(buf):
    global WEIGHTS
    z = np.load(io.BytesIO(bytes(buf.to_py() if hasattr(buf, 'to_py') else buf)))
    suspect.WEIGHTS = z['top_side'].astype(float) if 'top_side' in z else None
    prints.MODEL = z['print_SN'].astype(float) if 'print_SN' in z else None
    WEIGHTS = dict(shape={k: z[k].astype(float) for k in ('wt', 'wf', 'ws', 'm', 'sd', 'u')}, hues={p: z[p].astype(float) for p in PAIRS}, textures={'RN': tuple(z['texture_RN'].astype(float))})


def fresh():
    """One for every reading: it remembers the tops of its photo."""
    return PairScore(WEIGHTS['shape'], 'BYRGSN', hues=WEIGHTS['hues'], textures=WEIGHTS['textures'])
