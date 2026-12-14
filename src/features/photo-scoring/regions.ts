export interface Area {
    x: number;
    y: number;
    w: number;
    h: number;
}

/** Keep neighboring objects in the independent audit even if the locator chose
 * the supply or another player's area. Do not let a wide table crop pull in every region. */
export function auditAreas(regions: Area[], selected: Set<number>) {
    const primary = regions.filter((_, i) => i > 0 && selected.has(i));
    if (!primary.length || primary.length >= 6) return primary;
    const distance = (a: Area, b: Area) => Math.hypot(
        Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w),
        Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h),
    );
    const neighbors = new Map<Area, number>();
    for (const area of primary) {
        if (area.w * area.h > 0.16) continue;
        for (const candidate of regions) {
            if (primary.includes(candidate) || candidate.w * candidate.h > 0.12) continue;
            const gap = distance(area, candidate);
            if (gap <= 0.04) neighbors.set(candidate, Math.min(gap, neighbors.get(candidate) ?? Infinity));
        }
    }
    const nearby = [...neighbors.keys()].sort((a, b) => neighbors.get(a)! - neighbors.get(b)!);
    return [...primary, ...nearby.slice(0, 6 - primary.length)].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Join nearby high-contrast edges on a small thumbnail. Flat table space separates groups. */
export function findPhotoRegions({ data, width, height }: ImageData): Area[] {
    const edges = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const p = y * width + x;
            for (let channel = 0; channel < 3; channel++) {
                const i = p * 4 + channel;
                if (Math.abs(data[i - 4] - data[i + 4]) > 42 ||
                    Math.abs(data[i - width * 4] - data[i + width * 4]) > 42) {
                    edges[p] = 1;
                    break;
                }
            }
        }
    }
    // A patch of texture is more useful than the long thin outline of a table.
    const mask = new Uint8Array(width * height);
    for (let y = 2; y < height - 2; y++) {
        for (let x = 2; x < width - 2; x++) {
            let hits = 0;
            for (let r = y - 2; r <= y + 2; r++) {
                for (let c = x - 2; c <= x + 2; c++) hits += edges[r * width + c];
            }
            if (hits >= 13) mask[y * width + x] = 1;
        }
    }
    const regions: (Area & { size: number })[] = [];
    const queue = new Int32Array(mask.length);
    for (let start = 0; start < mask.length; start++) {
        if (!mask[start]) continue;
        mask[start] = 0;
        queue[0] = start;
        let head = 0, size = 1;
        let x = width, y = height, right = 0, bottom = 0;
        while (head < size) {
            const p = queue[head++];
            const col = p % width;
            const row = Math.floor(p / width);
            x = Math.min(x, col);
            y = Math.min(y, row);
            right = Math.max(right, col + 1);
            bottom = Math.max(bottom, row + 1);
            for (let r = Math.max(0, row - 3); r <= Math.min(height - 1, row + 3); r++) {
                for (let c = Math.max(0, col - 3); c <= Math.min(width - 1, col + 3); c++) {
                    const q = r * width + c;
                    if (!mask[q]) continue;
                    mask[q] = 0;
                    queue[size++] = q;
                }
            }
        }
        if (size >= 35 && right - x >= 6 && bottom - y >= 6 && right - x < width * 0.94) {
            regions.push({ x: x / width, y: y / height, w: (right - x) / width, h: (bottom - y) / height, size });
        }
    }
    return regions.sort((a, b) => b.size - a.size).slice(0, 20);
}
