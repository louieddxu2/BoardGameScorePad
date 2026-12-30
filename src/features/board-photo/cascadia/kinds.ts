import type { Kind } from '../photoGame';

/** Animals in a circle, land in a square. */
export const KINDS: Record<string, Kind> = {
    b: { fill: '#5b3a29' },
    e: { fill: '#a07a35' },
    s: { fill: '#d8336f' },
    h: { fill: '#2f8fd6' },
    x: { fill: '#e8701a' },
    m: { fill: '#6d7789', square: true },
    f: { fill: '#22672a', square: true },
    p: { fill: '#d9a400', square: true },
    w: { fill: '#6f9a1c', square: true },
    r: { fill: '#1558b0', square: true },
};
