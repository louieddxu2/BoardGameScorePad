import { findPhotoRegions, type Area } from './regions.ts';

function canvasFor(width: number, height: number) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('photo');
    ctx.imageSmoothingQuality = 'high';
    return ctx;
}

export const fullPhoto = { x: 0, y: 0, w: 1, h: 1 };

function expand(area: Area) {
    const dx = Math.max(0.015, area.w * 0.17);
    const dy = Math.max(0.02, area.h * 0.17);
    const x = Math.max(0, area.x - dx);
    const y = Math.max(0, area.y - dy);
    return { x, y, w: Math.min(1, area.x + area.w + dx) - x, h: Math.min(1, area.y + area.h + dy) - y };
}

/** Location labels go on a separate copy so a label never hides evidence in the close-ups. */
export function drawMap(image: HTMLImageElement) {
    const { naturalWidth: w, naturalHeight: h } = image;
    const scale = 480 / Math.max(w, h);
    const small = canvasFor(w * scale, h * scale);
    small.drawImage(image, 0, 0, small.canvas.width, small.canvas.height);
    const areas = findPhotoRegions(small.getImageData(0, 0, small.canvas.width, small.canvas.height));
    const map = canvasFor(w * scale * 3, h * scale * 3);
    const { width, height } = map.canvas;
    map.drawImage(image, 0, 0, width, height);
    map.font = 'bold 20px sans-serif';
    map.textAlign = 'center';
    map.lineWidth = 2;
    map.strokeStyle = '#00ffff';
    for (const [index, area] of areas.entries()) {
        const x = area.x * width;
        const y = area.y * height;
        map.strokeRect(x, y, area.w * width, area.h * height);
        map.fillStyle = '#00ffff';
        map.fillRect(x, y, 30, 24);
        map.fillStyle = 'black';
        map.fillText(String(index + 1), x + 15, y + 20);
    }
    return { map: map.canvas, regions: [fullPhoto, ...areas.map(expand)] };
}

export function drawDetail(image: HTMLImageElement, area: Area, turns = 0, edge = 960) {
    const x = area.x * image.naturalWidth;
    const y = area.y * image.naturalHeight;
    const w = area.w * image.naturalWidth;
    const h = area.h * image.naturalHeight;
    const scale = edge / Math.max(w, h);
    const ctx = canvasFor((turns % 2 ? h : w) * scale, (turns % 2 ? w : h) * scale);
    ctx.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
    ctx.rotate(turns * Math.PI / 2);
    ctx.drawImage(image, x, y, w, h, -w * scale / 2, -h * scale / 2, w * scale, h * scale);
    return ctx.canvas;
}

/** Keep the audit independent of the proposed owner and input for each crop.
 * Use the available resolution for the relevant areas instead of unrelated thumbnails. */
export function drawIndex(image: HTMLImageElement, regions: Area[], audit = false) {
    const cols = audit ? Math.ceil(Math.sqrt(regions.length)) : Math.min(4, regions.length);
    const wCell = audit ? Math.min(800, Math.floor(1800 / cols)) : 340;
    const hCell = audit ? Math.round(wCell * 0.84) : 256;
    const margin = audit ? 6 : 40;
    const ctx = canvasFor(wCell * cols, hCell * Math.ceil(regions.length / cols));
    ctx.fillStyle = '#172136';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.font = 'bold 24px sans-serif';
    ctx.fillStyle = '#00ffff';
    regions.forEach((area, i) => {
        const x = (i % cols) * wCell;
        const y = Math.floor(i / cols) * hCell;
        const w = area.w * image.naturalWidth;
        const h = area.h * image.naturalHeight;
        const scale = Math.min((wCell - margin - 12) / w, (hCell - 14) / h);
        if (!audit) ctx.fillText(String(i + 1), x + 2, y + 30);
        ctx.drawImage(image, area.x * image.naturalWidth, area.y * image.naturalHeight, w, h,
            x + margin, y + 6, w * scale, h * scale);
    });
    return ctx.canvas;
}

/** Divide a close-up by hue so that an edge-on piece is visible beside a piece of another color. */
export function colorLayers(detail: HTMLCanvasElement) {
    const { width, height } = detail;
    const w = Math.round(width * 0.58), h = Math.round(height * 0.58);
    const sample = canvasFor(w, h);
    sample.drawImage(detail, 0, 0, w, h);
    const pixels = sample.getImageData(0, 0, w, h);
    const ctx = canvasFor(w * 2 + 4, h * 2 + 4);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    const layers = Array.from({ length: 4 }, () => ctx.createImageData(w, h));
    for (let i = 0; i < pixels.data.length; i += 4) {
        const r = pixels.data[i], g = pixels.data[i + 1], b = pixels.data[i + 2];
        const max = Math.max(r, g, b);
        const range = max - Math.min(r, g, b);
        if (range < 28 || max < 138) continue;
        const hue = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
        const layer = hue < 0.23 || hue >= 4.7 ? 0 : hue < 1.25 ? 1 : hue < 3.1 ? 2 : 3;
        const data = layers[layer].data;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
    }
    layers.forEach((layer, i) => {
        sample.putImageData(layer, 0, 0);
        const x = (i % 2) * (w + 4), y = Math.floor(i / 2) * (h + 4);
        ctx.fillStyle = '#171719';
        ctx.fillRect(x, y, w, h);
        ctx.drawImage(sample.canvas, x, y);
    });
    return ctx.canvas;
}

/** A letter ruler for reading two printed anchors and a marker on the same straight run. */
export function withRuler(detail: HTMLCanvasElement) {
    const { width, height } = detail;
    const ctx = canvasFor(width, height + 56);
    ctx.fillStyle = '#141525';
    ctx.fillRect(0, 0, width, height + 56);
    ctx.drawImage(detail, 0, 28);
    ctx.textAlign = 'center';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = 'white';
    for (let i = 0; i <= 100; i += 5) {
        const x = width * i / 100;
        ctx.fillText(String.fromCharCode(65 + i / 5), Math.min(width - 17, Math.max(8, x)), 20);
        ctx.fillText(String.fromCharCode(65 + i / 5), Math.min(width - 17, Math.max(8, x)), height + 49);
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.fillRect(x, 28, 1, height);
        ctx.fillStyle = 'white';
    }
    return ctx.canvas;
}
