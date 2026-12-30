/** Colours of everything that scores, the same on the photo and below it. A square stands for land, a circle for the rest. */
export const KINDS: Record<string, { fill: string; ink?: string; square?: boolean }> = {
    tree: { fill: '#4f9a2f' },
    mountain: { fill: '#66738a' },
    field: { fill: '#f2b01e', ink: '#3a2600' },
    building: { fill: '#d63b46' },
    river: { fill: '#1787bd' },
    island: { fill: '#1787bd' },
    card: { fill: '#7a3fc2' },
    spirit: { fill: '#e23a94' },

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
