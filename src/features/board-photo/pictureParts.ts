export type Point = [number, number];

export const WHITE = '#fff';
export const WARN = '#ff8a00';
/** Width of every result picture, and height of the sums below the photo. */
export const WIDTH = 1600;
export const PANEL = 440;
const FONT = "'Segoe UI','Noto Sans TC','Microsoft JhengHei',system-ui,sans-serif";

export const text = (x: number, y: number, value: string | number, size: number, fill: string, weight = 800) =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="middle" dominant-baseline="central">${value}</text>`;

export const svgOf = (height: number, content: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="${FONT}">${content}</svg>`;

/** The photo with the marks on it. `place`: where the photo goes, so that the part with the board fills the width. */
export async function layOver(photo: HTMLCanvasElement, svg: string, height: number, place: readonly [number, number, number, number]) {
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(photo, ...place);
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
