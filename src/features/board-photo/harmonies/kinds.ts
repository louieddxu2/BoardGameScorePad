import type { Kind } from '../photoGame';
import type { Colour } from './rules';

/** The tokens themselves; the marks below have the colours of the scores. */
export const TOKENS: Record<Colour, string> = { B: '#2f8fd0', Y: '#e9bd2c', S: '#8f969e', N: '#7a4a2b', G: '#5f9e3a', R: '#c8373f' };

export const KINDS: Record<string, Kind> = {
    tree: { fill: '#4f9a2f' },
    mountain: { fill: '#66738a' },
    field: { fill: '#f2b01e', ink: '#3a2600' },
    building: { fill: '#d63b46' },
    river: { fill: '#1787bd' },
    island: { fill: '#1787bd' },
    sanctuary: { fill: '#8a5a2b' },
    whisper: { fill: '#c9a4f0', ink: '#2c1150' },
    card: { fill: '#7a3fc2' },
    spirit: { fill: '#e23a94' },
};
