import type { LiveReading, Pose } from './photoReader';

/** Longest side, in pixels: the picture the board is read from, the one for the small numbers on the cards, the preview. */
const BOARD = 1600;
const CARDS = 2600;
const PREVIEW = 1280;

export interface Shot {
    board: HTMLCanvasElement;
    full: HTMLCanvasElement;
    /** Known from the preview: where the board lies in `board`, and how far from straight down it was taken. */
    pose?: Pose;
    tilt?: number;
}

export function fit(source: CanvasImageSource, width: number, height: number, longest: number) {
    const scale = Math.min(1, longest / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
}

export const grab = (video: HTMLVideoElement) => fit(video, video.videoWidth, video.videoHeight, CARDS);
export const preview = (full: HTMLCanvasElement) => fit(full, full.width, full.height, PREVIEW);

/** Where the preview says the board lies. Loose tiles come with their places; a board has only the two parts its reader expects. */
export const poseOf = ({ side, pose, tiles }: LiveReading): Pose | undefined =>
    pose && side ? (tiles ? [side, pose, tiles] : [side, pose]) : undefined;

/** The same place in a picture `scale` times as large. */
export const scalePose = ([side, matrix, ...tiles]: Pose, scale: number): Pose =>
    [side, matrix.map((row, i) => i < 2 ? row.map(v => v * scale) : row), ...tiles];

/** `live`: what the preview of this same picture said. */
export function toShot(full: HTMLCanvasElement, live?: { pose: Pose; tilt?: number; width: number }): Shot {
    const board = fit(full, full.width, full.height, BOARD);
    if (!live) return { board, full };
    return { board, full, tilt: live.tilt, pose: scalePose(live.pose, board.width / live.width) };
}

export async function openPhoto(file: Blob): Promise<Shot> {
    const url = URL.createObjectURL(file);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return toShot(fit(image, image.naturalWidth, image.naturalHeight, CARDS));
    } finally {
        URL.revokeObjectURL(url);
    }
}

export const toPhoto = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('photo')), 'image/jpeg', 0.92));
