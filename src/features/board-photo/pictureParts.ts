export type Point = [number, number];
export interface Size { width: number; height: number }

/** A place on a picture that can be corrected, in pixels of the picture. */
export interface Spot {
    key: string;
    outline: Point[];
    doubt?: boolean;
    /** Nothing was read here. */
    empty?: boolean;
}

/** A part of the picture that shows a part of the photo. */
export interface Panel {
    y: number;
    height: number;
    /** Where the whole photo would go in the picture, so that the shown part fills the panel. */
    place: readonly [number, number, number, number];
}

/** The marks for one photo. */
export interface Drawing {
    svg: string;
    height: number;
    /** The photo, once or in several parts below each other. */
    panels: Panel[];
    /** Places marked with a question. */
    doubts: number;
    /** Those behind come first. */
    spots: Spot[];
}

export const WHITE = '#fff';
/** Behind a white outline, so that it shows on light photos too. */
export const DARK = '#000';
export const WARN = '#ff8a00';
/** Width of every result picture. */
export const WIDTH = 1600;
const FONT = "'Segoe UI','Noto Sans TC','Microsoft JhengHei',system-ui,sans-serif";

export const text = (x: number, y: number, value: string | number, size: number, fill: string, weight = 800) =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="middle" dominant-baseline="central">${value}</text>`;

export const svgOf = (height: number, content: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="${FONT}">${content}</svg>`;

/** The photo with the marks on it. */
export async function layOver(photo: CanvasImageSource, { svg, height, panels }: Drawing) {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    for (const { y, height, place } of panels) {
        context.save();
        context.beginPath();
        context.rect(0, y, WIDTH, height);
        context.clip();
        context.drawImage(photo, ...place);
        context.restore();
    }
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
        const marks = new Image();
        marks.src = url;
        await marks.decode();
        context.drawImage(marks, 0, 0, WIDTH, height);
    } finally {
        URL.revokeObjectURL(url);
    }
    return canvas;
}

export function hull(points: Point[]): Point[] {
    const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (list: Point[]) => {
        const out: Point[] = [];
        for (const c of list) {
            while (out.length > 1) {
                const [a, b] = out.slice(-2);
                if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break;
                out.pop();
            }
            out.push(c);
        }
        return out.slice(0, -1);
    };
    return [...half(sorted), ...half(sorted.reverse())];
}
